# Architecture

`dsh-payload-guard` is a single DSH bundle with a Host half (`index.js`) and a browser Client half (`client.js`). It has no build step.

## Modules

| File | Role |
| --- | --- |
| `index.js` | Host plugin: registers the `agent/pre-step` guard, the `llm/stream` observer, the settings route and exposes `Config` |
| `policy.js` | Pure functions: settings normalization and `planImageWindow()` image-window selection |
| `measure.js` | Pure function: `measureRequestPayload()` content-free byte and count breakdown |
| `client.js` | Browser module registered through `window.__ModuleLoader__`; React settings page in `settings.section` |
| `cordis.patch.yml` | Bundle patch inserting the `dsh-payload-guard` row |

## Data flow

### 1. `agent/pre-step` guard

The listener is registered with `{ prepend: true }` so it runs before the built-in text compaction listeners.

1. `collectSurfaceSnapshot(session)` derives every model-visible surface message (`system/message`, `developer/message`, `user/message`, `assistant/message`, `tool/result`).
2. `measureRequestPayload(snapshot.messages, incomingMessages, header.tools)` estimates the initial request composition.
3. If the estimate exceeds **2.5 MiB**, `effectiveKeep = 1`; otherwise it uses `config.keepImages`.
4. `planImageWindow(rows, incomingImageCount, effectiveKeep)` selects the oldest retained occurrences beyond the window. `incomingImageCount` ensures newly arriving images reserve the newest slots.
5. Outside dry-run, selected occurrences are written with the built-in durable event `session.append('image/offload', { targets })`. This reuses the base `dsh-compaction-image-offload` projection and placeholder logic.
6. If the estimate is still above **4 MiB**, the listener resolves `agent.ctx.get('toolResultPruner')` and calls `pruneSession(session)` once. The built-in pruner appends `tool/result` replacements with shadow-price events and is idempotent for results already under threshold.
7. A `payload-guard payload:` info line is emitted with the plan/guard fields and the final estimate.
8. Above **6 MiB**, `PAYLOAD_OVER_BUDGET` is logged at warn level. The step is never rejected by this version.

Errors inside the guard are logged as warnings and swallowed so a payload optimization failure cannot break a turn.

### 2. `llm/stream` observer

`createLlmStreamMeter(ctx)` wraps the shared `llm/stream` waterfall:

- reads `options.provider`, `options.model`, `options.purpose`, `options.sessionId`, `options.system`, `options.messages` and `options.tools`;
- builds synthetic surface rows by role and calls `measureRequestPayload`;
- logs `payload-guard request:` and the >6 MiB warning;
- returns `next()` untouched. It never mutates or replays the provider stream.

This covers direct calls that never enter an agent loop, such as compaction summaries, title generation, prompt rewriting and side chats.

### 3. Settings

`Config` is a `@deepseek-ai/schemastery` schema with two volatile fields:

```js
keepImages: number 1..8, default 2
dryRun: boolean, default false
```

The Host registers `GET/POST /api/payload-guard/settings` on `connection.fetch`. POST validates the patch and calls `settings.update('dsh-payload-guard', patch)`, which persists the profile override and updates the volatile fields in place. The response returns normalized values, defaults and limits.

The Client registers the `payload-guard` entry in `settings.section` (`order: 55`). It uses only `require('react')` and own CSS classes; all colors come from `--dsw-alias-*` / `--dsw-radius-*` theme tokens. Controls are accessible buttons (pressed state/group labels), a `role="switch"` toggle with `aria-checked`, described-by hints, and a polite status region.

## Image-window semantics

- Only `user/message` and `tool/result` nodes are eligible for image offloading.
- Image indexes count every image block in depth-first order within a message, including already offloaded ones. Selected indexes within a target are strictly increasing.
- Total retained count = retained surface occurrences + images in `payload.messages` (the upcoming user message batch). Incoming images cannot be offloaded before commit, so if the incoming batch alone exceeds the window it is delivered in full once; older surface images are offloaded first.
- Already-offloaded occurrences are never selected again.
- Offloading is durable. Raising `keepImages` later only prevents new offloads; it cannot restore old images.

## Meter accuracy and privacy

`measureRequestPayload()` counts UTF-8 JSON bytes of non-image blocks, estimated base64 length `ceil(bytes / 3) * 4` from `block.attachment.bytes`, and a fixed ~180-byte placeholder allowance for each offloaded image. It never logs block text, prompts, paths or image bytes.

Inline data URIs and long base64-like runs (>= 4096 chars) are detected inside text blocks for diagnosis. They are already included in the text block's byte count, so they are not added again to `estimatedTotal*`.

Assumptions and bounds:

- assistant content includes `reasoning`, `text` and `tool-call` blocks, so `assistantKB` can exceed what a provider finally serialises;
- images are estimated before adapter resize/re-encode;
- JSON envelope and provider-specific framing are not included.

## Guard thresholds

| Threshold | Action | Dry-run |
| --- | --- | --- |
| `> 2.5 MiB` (2560 KB) | Effective image window becomes 1 for this request | Plan/log only; no durable offload |
| `> 4 MiB` (4096 KB) | Call built-in `toolResultPruner.pruneSession()` once | Skipped |
| `> 6 MiB` (6144 KB) | Log `PAYLOAD_OVER_BUDGET` warning (payload + request paths) | Still warns (with `dryRun=true`) |

## Testing

- `tests/policy.test.mjs` — pure image-window planning and configuration normalization.
- `tests/measure.test.mjs` — byte categories, inline base64 detection, malformed inputs.
- `tests/host.test.mjs` — fake Cordis context, session and settings service: pre-step offload, idempotence, 2.5/4/6 MiB guard branches, `llm/stream` meter, settings route validation and persistence.

Run with `npm test`. There are 21 tests and no external model calls.

## Compatibility

- DSH `^0.3.0-rc.3`
- Node.js `>= 22`
- Runtime dependency: `@deepseek-ai/schemastery ^3.20.1`
