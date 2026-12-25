/**
 * dsh-payload-guard（报文守卫）— Host half.
 *
 * Before each model step, keeps only the newest N retained images on the
 * session surface by appending the built-in durable `image/offload` event for
 * older occurrences. Also serves the GET/POST settings route used by the
 * visual Settings section.
 */

import z from '@deepseek-ai/schemastery'
import {
  DEFAULT_SETTINGS,
  MAX_KEEP_IMAGES,
  MIN_KEEP_IMAGES,
  countIncomingImages,
  normalizeSettings,
  planImageWindow,
} from './policy.js'
import { measureRequestPayload } from './measure.js'

export const name = 'dsh-payload-guard'

export const Config = z.object({
  keepImages: z.number().step(1).min(MIN_KEEP_IMAGES).max(MAX_KEEP_IMAGES).default(DEFAULT_SETTINGS.keepImages).volatile(),
  dryRun: z.boolean().default(DEFAULT_SETTINGS.dryRun).volatile(),
})

const SETTINGS_PATH = '/api/payload-guard/settings'
const SOFT_BUDGET_KB = 2.5 * 1024
const PRUNE_BUDGET_KB = 4 * 1024
const HARD_BUDGET_KB = 6 * 1024

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

/** Read the live row config, which the settings service updates in place. */
function liveConfig(ctx, fallback) {
  const live = ctx.fiber?.entry?.options?.config
  const source = live !== null && typeof live === 'object' ? { ...fallback, ...live } : fallback
  return normalizeSettings(source)
}

/** Locate the short Loader row id expected by the settings service. */
function settingsNamespace(ctx) {
  const entry = ctx.fiber?.entry
  const shortId = entry?.options?.id
  if (typeof shortId === 'string' && shortId.length > 0) return shortId
  const reported = ctx.get('profileContext')?.entryId
  if (typeof reported === 'string' && reported.length > 0) {
    const parts = reported.split(':')
    return parts[parts.length - 1]
  }
  return undefined
}

const SURFACE_EVENT_TYPES = new Set([
  'system/message',
  'developer/message',
  'user/message',
  'assistant/message',
  'tool/result',
])

/**
 * Derive the current model-visible surface once for both planning and metering.
 * Image indexes count every image block in the derived message, including offloaded ones.
 */
function collectSurfaceSnapshot(session) {
  const rows = []
  const messages = []
  const nodes = session?.surface?.nodes
  if (!Array.isArray(nodes)) return { rows, messages }
  for (const seq of nodes) {
    const event = session.eventAt(seq)
    if (event === undefined || event === null) continue
    if (!SURFACE_EVENT_TYPES.has(event.type)) continue
    let message
    try {
      message = session.deriveEventMessage(event)
    } catch {
      continue
    }
    const content = message?.content
    if (!Array.isArray(content)) continue
    messages.push({ type: event.type, message })
    if (event.type !== 'user/message' && event.type !== 'tool/result') continue
    const images = []
    let imageIndex = 0
    for (const block of content) {
      if (block === null || typeof block !== 'object' || block.type !== 'image') continue
      images.push({ index: imageIndex, offloaded: block.offloaded === true })
      imageIndex += 1
    }
    if (images.length > 0) rows.push({ seq, images })
  }
  return { rows, messages }
}

/** Build the prepended `agent/pre-step` waterfall listener. */
export function createPayloadGuardListener(ctx, fallback) {
  return async (payload, next) => {
    const { agent, messages, signal } = payload ?? {}
    if (signal?.aborted !== true) {
      try {
        const config = liveConfig(ctx, fallback)
        const session = agent?.session
        if (session !== undefined && session !== null) {
          const header = typeof session.requestHeader === 'function' ? session.requestHeader() : undefined
          const tools = header?.tools
          let snapshot = collectSurfaceSnapshot(session)
          const incoming = countIncomingImages(messages)
          let breakdown = measureRequestPayload(snapshot.messages, messages, tools)

          // P2 soft budget: above 2.5 MiB, shrink the image window to the newest image first.
          const softLimitHit = breakdown.estimatedTotalKB > SOFT_BUDGET_KB
          const effectiveKeep = softLimitHit ? 1 : config.keepImages
          const plan = planImageWindow(snapshot.rows, incoming, effectiveKeep)
          if (plan.targets.length > 0) {
            if (config.dryRun) {
              ctx.logger?.info?.(
                `payload-guard (dry-run): would offload ${plan.offloadCount} oldest image occurrence(s); `
                + `keep=${effectiveKeep} before=${plan.retainedBefore} incoming=${incoming} `
                + `targets=${JSON.stringify(plan.targets)}`,
              )
            } else {
              session.append('image/offload', { targets: plan.targets })
              ctx.logger?.info?.(
                `payload-guard: offloaded ${plan.offloadCount} oldest image occurrence(s); `
                + `keep=${effectiveKeep} before=${plan.retainedBefore} after=${plan.retainedAfter} incoming=${incoming}`,
              )
              snapshot = collectSurfaceSnapshot(session)
              breakdown = measureRequestPayload(snapshot.messages, messages, tools)
            }
          }

          // P2 aggressive budget: above 4 MiB, proactively invoke the preset's built-in
          // deterministic tool-result pruner once. Dry-run never mutates the session.
          let proactivePrunedResults = 0
          if (!config.dryRun && breakdown.estimatedTotalKB > PRUNE_BUDGET_KB) {
            try {
              const pruner = typeof agent?.ctx?.get === 'function' ? agent.ctx.get('toolResultPruner') : undefined
              if (pruner !== undefined && pruner !== null && typeof pruner.pruneSession === 'function') {
                const pruneResult = pruner.pruneSession(session)
                proactivePrunedResults = Array.isArray(pruneResult?.pruned) ? pruneResult.pruned.length : 0
                if (proactivePrunedResults > 0) {
                  ctx.logger?.info?.(
                    `payload-guard: proactive tool-result prune replaced ${proactivePrunedResults} result(s), `
                    + `charsRemoved=${pruneResult?.charsRemoved ?? 0}`,
                  )
                  snapshot = collectSurfaceSnapshot(session)
                  breakdown = measureRequestPayload(snapshot.messages, messages, tools)
                }
              } else {
                ctx.logger?.warn?.('payload-guard: payload above 4 MiB but toolResultPruner is unavailable')
              }
            } catch (pruneError) {
              ctx.logger?.warn?.(`payload-guard: proactive tool-result prune failed: ${pruneError?.message ?? String(pruneError)}`)
            }
          }

          const softLimitAfter = softLimitHit || breakdown.estimatedTotalKB > SOFT_BUDGET_KB
          const overHardLimit = breakdown.estimatedTotalKB > HARD_BUDGET_KB
          const evolution = header?.config ?? payload?.modelSelection ?? {}
          const sid = typeof session.id === 'string' ? session.id.slice(-8) : undefined
          try {
            ctx.logger?.info?.((`payload-guard payload: ${JSON.stringify({
              sessionId: session.id,
              sid,
              provider: evolution.provider,
              model: evolution.model,
              turn: payload?.turn,
              step: payload?.step,
              effectiveKeepImages: effectiveKeep,
              softLimitHit: softLimitAfter,
              proactivePrunedResults,
              overHardLimit,
              ...breakdown,
            })}`))
          } catch (measureError) {
            ctx.logger?.warn?.(`payload-guard: payload measurement failed: ${measureError?.message ?? String(measureError)}`)
          }
          if (overHardLimit) {
            ctx.logger?.warn?.(
              `PAYLOAD_OVER_BUDGET: estimated ${breakdown.estimatedTotalMiB} MiB exceeds hard budget `
              + `${HARD_BUDGET_KB / 1024} MiB; dryRun=${config.dryRun} sessionId=${session.id} sid=${sid} `
              + `turn=${payload?.turn} step=${payload?.step} provider=${evolution.provider} model=${evolution.model}`,
            )
          }
        }
      } catch (error) {
        // Never break a turn because optional image pruning failed.
        ctx.logger?.warn?.(`payload-guard: skipped offload: ${error?.message ?? String(error)}`)
      }
    }
    return next()
  }
}

function roleEventType(role) {
  switch (role) {
    case 'system': return 'system/message'
    case 'developer': return 'developer/message'
    case 'assistant': return 'assistant/message'
    case 'tool': return 'tool/result'
    default: return 'user/message'
  }
}

/**
 * Measure every final LLM call at the shared `llm/stream` waterfall.
 * This covers direct calls (compaction summaries, titles, prompt rewriting,
 * side chats) that never pass through `agent/pre-step`. Observation only:
 * the request is passed to `next()` unchanged.
 */
export function createLlmStreamMeter(ctx) {
  return function llmStreamMeter(options, next) {
    try {
      const rows = []
      if (typeof options?.system === 'string' && options.system.length > 0) {
        rows.push({
          type: 'system/message',
          message: { role: 'system', content: [{ type: 'text', text: options.system }] },
        })
      }
      if (Array.isArray(options?.messages)) {
        for (const message of options.messages) {
          rows.push({ type: roleEventType(message?.role), message })
        }
      }
      const breakdown = measureRequestPayload(rows, [], options?.tools)
      const rawSid = options?.sessionId
      const sid = typeof rawSid === 'string' ? rawSid.slice(-8) : undefined
      const summary = {
        scope: 'llm/stream',
        sessionId: rawSid,
        sid,
        purpose: options?.purpose ?? 'conversation',
        provider: options?.provider,
        model: options?.model,
        messageCount: Array.isArray(options?.messages) ? options.messages.length : 0,
        ...breakdown,
      }
      ctx.logger?.info?.(`payload-guard request: ${JSON.stringify(summary)}`)
      if (breakdown.estimatedTotalKB > HARD_BUDGET_KB) {
        ctx.logger?.warn?.(
          `PAYLOAD_OVER_BUDGET: llm/stream estimated ${breakdown.estimatedTotalMiB} MiB exceeds hard budget `
          + `${HARD_BUDGET_KB / 1024} MiB; purpose=${summary.purpose} sid=${sid} `
          + `provider=${summary.provider} model=${summary.model}`,
        )
      }
    } catch (error) {
      ctx.logger?.warn?.(`payload-guard: request measurement failed: ${error?.message ?? String(error)}`)
    }
    return next()
  }
}

async function handleSettings(scope, pluginCtx, fallback, request) {
  if (request.method === 'GET') {
    return json(200, {
      ok: true,
      values: liveConfig(pluginCtx, fallback),
      defaults: DEFAULT_SETTINGS,
      limits: { keepImages: { min: MIN_KEEP_IMAGES, max: MAX_KEEP_IMAGES } },
    })
  }
  if (request.method !== 'POST') return json(405, { ok: false, code: 'METHOD_NOT_ALLOWED' })

  let body
  try {
    body = await request.json()
  } catch {
    return json(400, { ok: false, code: 'INVALID_BODY' })
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return json(400, { ok: false, code: 'INVALID_BODY' })
  }

  const patch = {}
  if (Object.prototype.hasOwnProperty.call(body, 'keepImages')) {
    if (!Number.isInteger(body.keepImages) || body.keepImages < MIN_KEEP_IMAGES || body.keepImages > MAX_KEEP_IMAGES) {
      return json(400, { ok: false, code: 'INVALID_KEEP_IMAGES' })
    }
    patch.keepImages = body.keepImages
  }
  if (Object.prototype.hasOwnProperty.call(body, 'dryRun')) {
    if (typeof body.dryRun !== 'boolean') return json(400, { ok: false, code: 'INVALID_DRY_RUN' })
    patch.dryRun = body.dryRun
  }
  if (Object.keys(patch).length === 0) return json(400, { ok: false, code: 'NO_CHANGES' })

  const ns = settingsNamespace(pluginCtx)
  if (ns === undefined) return json(500, { ok: false, code: 'NO_NAMESPACE' })
  try {
    await scope.settings.update(ns, patch)
  } catch (error) {
    return json(500, {
      ok: false,
      code: 'SAVE_FAILED',
      message: error instanceof Error ? error.message : String(error),
    })
  }
  return json(200, {
    ok: true,
    values: liveConfig(pluginCtx, fallback),
    defaults: DEFAULT_SETTINGS,
    limits: { keepImages: { min: MIN_KEEP_IMAGES, max: MAX_KEEP_IMAGES } },
  })
}

export function apply(ctx, config) {
  const rawEntryConfig = ctx.fiber?.entry?.options?.config
  const fallback = normalizeSettings(rawEntryConfig !== null && typeof rawEntryConfig === 'object' ? rawEntryConfig : config)
  ctx.effect(
    () => ctx.on('agent/pre-step', createPayloadGuardListener(ctx, fallback), { prepend: true }),
    'dsh-payload-guard: pre-step payload guard',
  )
  ctx.effect(
    () => ctx.on('llm/stream', createLlmStreamMeter(ctx)),
    'dsh-payload-guard: llm stream meter',
  )
  ctx.inject(['connection', 'settings'], (scope) => {
    scope.effect(
      () => scope.connection.fetch.register({
        path: SETTINGS_PATH,
        methods: ['GET', 'POST'],
        requestBody: 'buffered',
        fetch: (request) => handleSettings(scope, ctx, fallback, request),
      }),
      'dsh-payload-guard: settings route',
    )
  })
}
