import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, Config, createLlmStreamMeter } from '../index.js'

function makeHarness(initialConfig = { keepImages: 3, dryRun: false }) {
  const entry = { options: { id: 'dsh-payload-guard', config: { ...initialConfig } } }
  const routes = []
  const logs = []
  const updates = []
  let preStep = null
  let llmStream = null
  const settings = {
    async update(ns, patch) {
      assert.equal(ns, 'dsh-payload-guard')
      updates.push({ ns, patch })
      Object.assign(entry.options.config, patch)
    },
  }
  const connection = {
    fetch: {
      register(def) {
        routes.push(def)
        return () => {
          const index = routes.indexOf(def)
          if (index >= 0) routes.splice(index, 1)
        }
      },
    },
  }
  const ctx = {
    fiber: { entry },
    effect(callback) {
      return callback()
    },
    on(name, listener, options) {
      if (name === 'agent/pre-step') {
        preStep = { listener, options }
        return () => { preStep = null }
      }
      if (name === 'llm/stream') {
        llmStream = { listener }
        return () => { llmStream = null }
      }
      throw new Error(`unexpected event ${name}`)
    },
    inject(names, callback) {
      assert.deepEqual(names, ['connection', 'settings'])
      callback({
        effect(callback2) { return callback2() },
        connection,
        settings,
      })
    },
    get() { return undefined },
    logger: {
      info(message) { logs.push({ level: 'info', message }) },
      warn(message) { logs.push({ level: 'warn', message }) },
    },
  }
  apply(ctx, {})
  return { entry, routes, logs, updates, getPreStep: () => preStep, getLlmStream: () => llmStream }
}

function makeSession(imageCounts, bytesPerImage = 300) {
  const events = new Map()
  const messages = new Map()
  let seq = 10
  for (const count of imageCounts) {
    const content = []
    for (let i = 0; i < count; i += 1) {
      content.push({ type: 'image', offloaded: false, attachment: { bytes: bytesPerImage } })
    }
    events.set(seq, { type: 'user/message', data: {} })
    messages.set(seq, { role: 'user', content })
    seq += 1
  }
  const appends = []
  return {
    id: 'test-session',
    appends,
    surface: { nodes: [...events.keys()] },
    eventAt(s) { return events.get(s) },
    deriveEventMessage(event) {
      for (const [s, e] of events) if (e === event) return messages.get(s)
      throw new Error('missing event')
    },
    append(type, data) {
      assert.equal(type, 'image/offload')
      appends.push(data)
      for (const target of data.targets) {
        const content = messages.get(target.seq).content
        for (const index of target.imageIndexes) content[index].offloaded = true
      }
    },
  }
}

function makeTextSession(text, type = 'tool/result') {
  const event = { type, data: {} }
  const role = type === 'tool/result' ? 'tool' : 'user'
  const message = { role, content: [{ type: 'text', text }] }
  return {
    id: 'text-session',
    surface: { nodes: [10] },
    eventAt(seq) { return seq === 10 ? event : undefined },
    deriveEventMessage(candidate) {
      if (candidate === event) return message
      throw new Error('missing event')
    },
    append() { throw new Error('unexpected append') },
  }
}

async function runPreStep(harness, session, incoming = [], agentExtras = {}) {
  const { listener } = harness.getPreStep()
  let nextCalls = 0
  const decision = await listener(
    { agent: { session, ...agentExtras }, messages: incoming, signal: new AbortController().signal },
    async () => { nextCalls += 1; return { kind: 'enter', messages: incoming } },
  )
  return { decision, nextCalls }
}

test('apply exports Config and registers a prepended pre-step listener', () => {
  const harness = makeHarness()
  assert.equal(typeof Config, 'function')
  assert.equal(harness.getPreStep().options.prepend, true)
  assert.equal(harness.routes.length, 1)
  assert.equal(harness.routes[0].path, '/api/payload-guard/settings')
  assert.deepEqual(harness.routes[0].methods, ['GET', 'POST'])
  assert.ok(harness.getLlmStream())
})

test('pre-step offloads only the oldest images beyond keepImages and is idempotent', async () => {
  const harness = makeHarness({ keepImages: 3, dryRun: false })
  const session = makeSession([1, 1, 1, 1, 1])
  let result = await runPreStep(harness, session)
  assert.equal(result.nextCalls, 1)
  assert.equal(result.decision.kind, 'enter')
  assert.deepEqual(session.appends, [{ targets: [
    { seq: 10, imageIndexes: [0] },
    { seq: 11, imageIndexes: [0] },
  ] }])
  // Next step: already offloaded occurrences are skipped and no further event is written.
  result = await runPreStep(harness, session)
  assert.equal(result.nextCalls, 1)
  assert.equal(session.appends.length, 1)
  assert.match(harness.logs[0].message, /offloaded 2 oldest image occurrence/)
  const payloadLog = harness.logs.find((entry) => entry.message.startsWith('payload-guard payload: '))
  assert.ok(payloadLog)
  const payload = JSON.parse(payloadLog.message.slice('payload-guard payload: '.length))
  assert.equal(payload.offloadedImages, 2)
  assert.equal(payload.historyImages, 3)
  assert.equal(payload.estimatedTotalKB > 0, true)
})

test('requests above 2.5 MiB shrink the image window to the newest image', async () => {
  const harness = makeHarness({ keepImages: 3, dryRun: false })
  const session = makeSession([1, 1, 1, 1, 1], 1_500_000)
  const result = await runPreStep(harness, session)
  assert.equal(result.nextCalls, 1)
  assert.equal(session.appends.length, 1)
  assert.equal(session.appends[0].targets.length, 4)
  assert.deepEqual(session.appends[0].targets.map((target) => target.seq), [10, 11, 12, 13])
  const payloadLog = harness.logs.find((entry) => entry.message.startsWith('payload-guard payload: '))
  const payload = JSON.parse(payloadLog.message.slice('payload-guard payload: '.length))
  assert.equal(payload.effectiveKeepImages, 1)
  assert.equal(payload.softLimitHit, true)
  assert.equal(payload.historyImages, 1)
})

test('requests above 4 MiB proactively call the built-in tool-result pruner', async () => {
  const harness = makeHarness({ keepImages: 1, dryRun: false })
  const session = makeTextSession('lorem ipsum '.repeat(400_000))
  let pruneCalls = 0
  const result = await runPreStep(harness, session, [], {
    ctx: {
      get(name) {
        assert.equal(name, 'toolResultPruner')
        return {
          pruneSession() {
            pruneCalls += 1
            return { pruned: [{}, {}], charsRemoved: 12345 }
          },
        }
      },
    },
  })
  assert.equal(result.nextCalls, 1)
  assert.equal(pruneCalls, 1)
  assert.match(harness.logs.find((entry) => entry.message.includes('proactive tool-result prune')).message, /replaced 2 result/)
  const payloadLog = harness.logs.find((entry) => entry.message.startsWith('payload-guard payload: '))
  assert.equal(JSON.parse(payloadLog.message.slice('payload-guard payload: '.length)).proactivePrunedResults, 2)
})

test('requests above 6 MiB emit PAYLOAD_OVER_BUDGET without blocking the step', async () => {
  const harness = makeHarness({ keepImages: 1, dryRun: false })
  const session = makeTextSession('lorem ipsum '.repeat(560_000))
  const result = await runPreStep(harness, session)
  assert.equal(result.nextCalls, 1)
  assert.equal(result.decision.kind, 'enter')
  const warning = harness.logs.find((entry) => entry.level === 'warn' && entry.message.startsWith('PAYLOAD_OVER_BUDGET:'))
  assert.ok(warning)
  assert.match(warning.message, /sessionId=text-session/)
})

test('llm/stream meter observes direct calls, covers system option, and passes the stream through unchanged', () => {
  const logs = []
  const meter = createLlmStreamMeter({
    logger: {
      info(message) { logs.push({ level: 'info', message }) },
      warn(message) { logs.push({ level: 'warn', message }) },
    },
  })
  const sentinel = { stream: true }
  let nextCalls = 0
  const returned = meter({
    provider: 'reallyai',
    model: 'deepseek-v4.1-flash',
    purpose: 'compaction',
    sessionId: 'session-abcdef123456',
    system: 'one-shot system prompt '.repeat(20),
    messages: [
      { role: 'system', content: [{ type: 'text', text: 'loop system prompt '.repeat(20) }] },
      { role: 'user', content: [{ type: 'text', text: 'hello '.repeat(40) }, { type: 'image', attachment: { bytes: 300 } }] },
      { role: 'assistant', content: [{ type: 'text', text: 'reply '.repeat(40) }] },
      { role: 'tool', content: [{ type: 'text', text: 'tool output '.repeat(40) }] },
    ],
    tools: [{ name: 'demo', description: 'schema' }],
  }, () => {
    nextCalls += 1
    return sentinel
  })
  assert.equal(returned, sentinel)
  assert.equal(nextCalls, 1)
  const line = logs.find((entry) => entry.message.startsWith('payload-guard request: '))
  assert.ok(line)
  const payload = JSON.parse(line.message.slice('payload-guard request: '.length))
  assert.equal(payload.scope, 'llm/stream')
  assert.equal(payload.purpose, 'compaction')
  assert.equal(payload.sid, 'ef123456')
  assert.equal(payload.provider, 'reallyai')
  assert.equal(payload.toolsCount, 1)
  assert.equal(payload.historyImages, 1)
  assert.ok(payload.systemKB > 0)
  assert.ok(payload.assistantKB > 0)
  assert.ok(payload.toolOutputKB > 0)
})

test('llm/stream meter warns for direct requests above 6 MiB without throwing', () => {
  const logs = []
  const meter = createLlmStreamMeter({
    logger: {
      info(message) { logs.push({ level: 'info', message }) },
      warn(message) { logs.push({ level: 'warn', message }) },
    },
  })
  let nextCalls = 0
  meter({
    provider: 'reallyai',
    model: 'deepseek-v4.1-flash',
    purpose: 'title',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'lorem ipsum '.repeat(560_000) }] }],
  }, () => {
    nextCalls += 1
    return []
  })
  assert.equal(nextCalls, 1)
  assert.ok(logs.some((entry) => entry.level === 'warn' && entry.message.startsWith('PAYLOAD_OVER_BUDGET: llm/stream')))
})

test('incoming images count against the window and dry-run only logs', async () => {
  const harness = makeHarness({ keepImages: 2, dryRun: true })
  const session = makeSession([1, 1, 1])
  const incoming = [{ role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image', offloaded: false }] }]
  const result = await runPreStep(harness, session, incoming)
  assert.equal(result.nextCalls, 1)
  assert.equal(session.appends.length, 0)
  assert.match(harness.logs[0].message, /dry-run.*would offload 2 oldest image occurrence/)
  assert.match(harness.logs[0].message, /targets=\[\{"seq":10,"imageIndexes":\[0\]\},\{"seq":11,"imageIndexes":\[0\]\}\]/)
})

test('a broken surface never blocks the step', async () => {
  const harness = makeHarness()
  const session = {
    surface: { nodes: [1] },
    eventAt() { return { type: 'user/message' } },
    deriveEventMessage() { throw new Error('corrupt history') },
  }
  const result = await runPreStep(harness, session)
  assert.equal(result.nextCalls, 1)
  assert.equal(session.append, undefined)
})

test('settings route reads, validates, and persists values through the settings service', async () => {
  const harness = makeHarness({ keepImages: 4, dryRun: false })
  const route = harness.routes[0]

  let response = await route.fetch(new Request('http://localhost/api/payload-guard/settings'))
  assert.equal(response.status, 200)
  let body = await response.json()
  assert.deepEqual(body.values, { keepImages: 4, dryRun: false })
  assert.deepEqual(body.defaults, { keepImages: 2, dryRun: false })
  assert.deepEqual(body.limits, { keepImages: { min: 1, max: 8 } })

  response = await route.fetch(new Request('http://localhost/api/payload-guard/settings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ keepImages: 2, dryRun: true }),
  }))
  assert.equal(response.status, 200)
  body = await response.json()
  assert.deepEqual(body.values, { keepImages: 2, dryRun: true })
  assert.deepEqual(harness.updates, [{ ns: 'dsh-payload-guard', patch: { keepImages: 2, dryRun: true } }])

  for (const invalid of [{ keepImages: 0 }, { keepImages: 9 }, { keepImages: 2.5 }, { dryRun: 'yes' }]) {
    response = await route.fetch(new Request('http://localhost/api/payload-guard/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(invalid),
    }))
    assert.equal(response.status, 400)
    assert.equal((await response.json()).ok, false)
  }
  response = await route.fetch(new Request('http://localhost/api/payload-guard/settings', { method: 'POST', body: '{bad' }))
  assert.equal(response.status, 400)
  assert.equal((await response.json()).code, 'INVALID_BODY')
})
