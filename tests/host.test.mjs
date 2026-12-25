import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, Config } from '../index.js'

function makeHarness(initialConfig = { keepImages: 3, dryRun: false }) {
  const entry = { options: { id: 'dsh-image-window', config: { ...initialConfig } } }
  const routes = []
  const logs = []
  const updates = []
  let preStep = null
  const settings = {
    async update(ns, patch) {
      assert.equal(ns, 'dsh-image-window')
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
      assert.equal(name, 'agent/pre-step')
      preStep = { listener, options }
      return () => { preStep = null }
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
  return { entry, routes, logs, updates, getPreStep: () => preStep }
}

function makeSession(imageCounts) {
  const events = new Map()
  const messages = new Map()
  let seq = 10
  for (const count of imageCounts) {
    const content = []
    for (let i = 0; i < count; i += 1) content.push({ type: 'image', offloaded: false })
    events.set(seq, { type: 'user/message', data: {} })
    messages.set(seq, { role: 'user', content })
    seq += 1
  }
  const appends = []
  return {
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

async function runPreStep(harness, session, incoming = []) {
  const { listener } = harness.getPreStep()
  let nextCalls = 0
  const decision = await listener(
    { agent: { session }, messages: incoming, signal: new AbortController().signal },
    async () => { nextCalls += 1; return { kind: 'enter', messages: incoming } },
  )
  return { decision, nextCalls }
}

test('apply exports Config and registers a prepended pre-step listener', () => {
  const harness = makeHarness()
  assert.equal(typeof Config, 'function')
  assert.equal(harness.getPreStep().options.prepend, true)
  assert.equal(harness.routes.length, 1)
  assert.equal(harness.routes[0].path, '/api/image-window/settings')
  assert.deepEqual(harness.routes[0].methods, ['GET', 'POST'])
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
  const payloadLog = harness.logs.find((entry) => entry.message.startsWith('image-window payload: '))
  assert.ok(payloadLog)
  const payload = JSON.parse(payloadLog.message.slice('image-window payload: '.length))
  assert.equal(payload.offloadedImages, 2)
  assert.equal(payload.historyImages, 3)
  assert.equal(payload.estimatedTotalKB > 0, true)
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

  let response = await route.fetch(new Request('http://localhost/api/image-window/settings'))
  assert.equal(response.status, 200)
  let body = await response.json()
  assert.deepEqual(body.values, { keepImages: 4, dryRun: false })
  assert.deepEqual(body.defaults, { keepImages: 2, dryRun: false })
  assert.deepEqual(body.limits, { keepImages: { min: 1, max: 8 } })

  response = await route.fetch(new Request('http://localhost/api/image-window/settings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ keepImages: 2, dryRun: true }),
  }))
  assert.equal(response.status, 200)
  body = await response.json()
  assert.deepEqual(body.values, { keepImages: 2, dryRun: true })
  assert.deepEqual(harness.updates, [{ ns: 'dsh-image-window', patch: { keepImages: 2, dryRun: true } }])

  for (const invalid of [{ keepImages: 0 }, { keepImages: 9 }, { keepImages: 2.5 }, { dryRun: 'yes' }]) {
    response = await route.fetch(new Request('http://localhost/api/image-window/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(invalid),
    }))
    assert.equal(response.status, 400)
    assert.equal((await response.json()).ok, false)
  }
  response = await route.fetch(new Request('http://localhost/api/image-window/settings', { method: 'POST', body: '{bad' }))
  assert.equal(response.status, 400)
  assert.equal((await response.json()).code, 'INVALID_BODY')
})
