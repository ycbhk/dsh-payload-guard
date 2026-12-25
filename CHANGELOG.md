# Changelog

## [0.2.0] - 2026-12-25

### Added

- Full-path request metering through both `agent/pre-step` and `llm/stream`, including direct calls such as compaction summaries, titles, prompt rewriting and side chats.
- Content-free byte breakdown: tool schemas, system, assistant, user text, tool output, incoming message, historical/incoming images, inline data URLs and long base64-like runs.
- Staged payload guard:
  - above 2.5 MiB, shrink the image window to the newest single image for that request;
  - above 4 MiB, proactively invoke the preset's built-in `toolResultPruner.pruneSession()`;
  - above 6 MiB, emit a `PAYLOAD_OVER_BUDGET` warning.
- Visual settings page under **Settings → Payload guard / 报文守卫** with keep-count control, dry-run switch, save/restore and status feedback.
- Chinese display name **报文守卫** and original icon.
- Unit and host integration tests (21 tests).

### Changed

- Renamed the package and plugin from `dsh-image-window` to `dsh-payload-guard`.
- Default `keepImages` lowered from 3 to 2.
- Log prefixes and settings route moved to `payload-guard` / `/api/payload-guard/settings`.
- Settings API and slots use `dsh-payload-guard` / `payload-guard`.

## [0.1.0] - 2026-12-25

### Added

- Initial historical image window using DSH's built-in durable `image/offload` events.
- `agent/pre-step` listener prepended before text compaction.
- `keepImages` (1–8) and `dryRun` settings with a Host settings route and Client settings section.

[0.2.0]: https://github.com/ycbhk/dsh-payload-guard/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/ycbhk/dsh-payload-guard/releases/tag/v0.1.0
