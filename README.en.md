# dsh-payload-guard

> A DeepSeek Harness (DSH) plugin that measures and reduces every model request payload, keeping long sessions with historical images and oversized tool output fast.

[中文](README.md) | English

## Why

Long conversations accumulate more than useful text:

- text compaction does not remove historical **images**, which can stay attached to later requests;
- tool outputs (files, logs, JSON, search results) are replayed in full on every step;
- direct LLM calls such as summaries, titles and prompt rewriting bypass the agent loop and stay invisible;
- upload sizes of several MiB, or even 10 MiB, lead to long time-to-first-byte while the response itself is tiny.

`dsh-payload-guard` makes the request visible, keeps only the newest images, and applies staged byte budgets.

## Features

| Capability | Behaviour |
| --- | --- |
| Historical image window | Keeps only the newest `keepImages` historical images (default 2, range 1–8). Older images are durably replaced through DSH's built-in `image/offload` with a text placeholder containing the local read-only path. |
| Full-path metering | Observes `agent/pre-step` and the shared `llm/stream` waterfall, covering conversations, compaction summaries, titles, prompt rewriting and side chats. |
| Content-free breakdown | Logs estimated bytes for tool schemas, system prompt, assistant content, user text, tool output, images, inline data URLs and long base64-like runs. No prompt or image content is logged. |
| 2.5 MiB soft budget | For that request only, shrinks the image window to the newest single image. |
| 4 MiB prune budget | Outside dry-run, calls the preset's built-in `toolResultPruner.pruneSession()` to trim historical tool results. |
| 6 MiB hard warning | Emits `PAYLOAD_OVER_BUDGET` with session suffix, turn/step, provider/model and estimate. It does not block the request by default. |
| Visual settings | **Settings → Payload guard** (报文守卫 in Chinese) for image window size and dry-run. |
| Dry-run | Logs what would be offloaded without writing `image/offload` or pruning tool results. |

## How it works

```text
agent/pre-step
  ├─ derive the current model-visible surface
  ├─ estimate request composition with measureRequestPayload()
  ├─ above 2.5 MiB: effective image window = 1, otherwise keepImages
  ├─ plan oldest excess image occurrences and append image/offload
  ├─ above 4 MiB: invoke built-in toolResultPruner (skipped in dry-run)
  ├─ log `payload-guard payload: {...}`
  └─ above 6 MiB: log PAYLOAD_OVER_BUDGET

llm/stream (every final model call)
  ├─ estimate messages/system/tools exactly as the provider receives them
  ├─ log `payload-guard request: {...}` with purpose and session suffix
  └─ above 6 MiB: log PAYLOAD_OVER_BUDGET
```

Offloading is durable: raising `keepImages` or disabling the plugin later does not restore already-offloaded images. Placeholders carry the attachment identity and local path, so the model can reopen an image with `read_image`; that read counts as a new occurrence.

## Install

Requirements: DSH `^0.3.0-rc.3`, Node.js `>= 22`.

```powershell
git clone https://github.com/ycbhk/dsh-payload-guard.git
cd dsh-payload-guard
npm install
```

Then add the directory from **Plugins → Add plugin**, or install it with `plugin_manager`:

```json
{
  "action": "install_bundle",
  "target": "D:\\path\\to\\dsh-payload-guard"
}
```

The plugin appears as **报文守卫** in Chinese and **Payload guard** in English. Its settings page exposes the image window and dry-run controls.

## Configuration

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `keepImages` | integer 1–8 | `2` | Number of newest historical image occurrences kept per request |
| `dryRun` | boolean | `false` | Log planned offloads only; do not write `image/offload` or prune tool results |

Changes saved from the settings page are persisted through DSH's `settings` service and take effect without restart. Raising `keepImages` does not restore already-offloaded images.

### Recommended companion budgets (optional)

The plugin does not edit your profile automatically. To also bound images in newly sent message batches and historical text/tool output, pair it with:

```yaml
# llm-pi-ai providers: reallyai / reallyai-gpt / maas
maxRequestImages: 3
maxRequestImageBytes: 2097152      # 2 MiB aggregate base64
imageOffloadCountQuantum: 1
requestImageBudgetCount: 3         # ~0.5 MiB raw per image
requestImagePixelBudget: 1048576   # ~1024x1024
```

```yaml
# standard preset: compaction-basic / tool-result-pruner
compaction-basic:
  modelPolicies:
    - provider: reallyai
      model: deepseek-v4.1-flash
      thresholdRatio: 0.12
      retainTokens: 16000
    - provider: maas
      model: deepseek-v4.1-flash-1214
      thresholdRatio: 0.12
      retainTokens: 16000
tool-result-pruner:
  thresholdChars: 6000
  headChars: 3000
  tailChars: 500
```

Overriding the `standard` preset copies its complete plugin list; re-sync it after DSH upgrades.

## Log reference

### `payload-guard payload:`

One line per `agent/pre-step`, after image offloading and before compaction; see the Chinese README for a full sample. Key fields:

- `sid`: last 8 characters of the session id; `sessionId` itself is masked by DSH logs;
- `provider`, `model`, `turn`, `step`;
- `effectiveKeepImages`, `softLimitHit`, `proactivePrunedResults`, `overHardLimit`;
- `toolsKB`, `systemKB`, `assistantKB`, `historyUserKB`, `toolOutputKB`, `incomingUserKB`;
- `historyImages`, `historyImageBase64KB`, `offloadedImages`, `incomingImages`, `incomingImageBase64KB`;
- `inlineDataUriCount/KB`, `base64LikeCount/KB`;
- `estimatedTotalKB`, `estimatedTotalMiB`.

### `payload-guard request:`

One line per final `llm/stream` call, including direct calls that never pass `agent/pre-step`. It adds `scope: "llm/stream"`, `purpose` (`conversation`, `compaction`, etc.) and `messageCount`.

Estimates are upper bounds: image bytes are derived from attachment metadata before adapter resize/re-encode, and assistant bytes include reasoning and tool-call text. Inline/base64 counters are diagnostic subsets of text bytes and are not added twice to the total.

## Limitations

- Images in a single newly sent user message are delivered in full on that first request; only subsequent steps enter the window. Provider image budgets are the backstop.
- The 6 MiB threshold logs a warning but does not block requests by default.
- The 4 MiB prune step requires the preset's `toolResultPruner` service; if absent, only a warning is logged.
- Offloading or pruning changes the request prefix and may invalidate provider prefix caching from that point onward.
- Logs contain sizes and short session suffixes, not prompt text or image bytes.

## Development

```powershell
npm install
npm run check
npm test
```

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and [`CHANGELOG.md`](CHANGELOG.md).

## License

[MIT](LICENSE) © 2026 丶逆
