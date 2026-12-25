# dsh-image-window

DSH（DeepSeek Harness）插件：给模型请求加一个“历史图片窗口”。每条请求只保留最新的 N 张历史图片（单条新消息首次携带的图片仍全部发送），更早的历史图片用内置的持久化 `image/offload` 事件替换为带本地路径的占位文本，避免文本压缩后历史图片仍把报文撑大。

## 功能

- 在 `agent/pre-step` 阶段（排在文本压缩之前）检查当前会话的模型可见消息。
- 只处理 `user/message` 与 `tool/result` 里的图片，保留最新 `keepImages` 张（默认 3，可设 1–8）。
- 超出的最老图片出现位置追加内置 `image/offload` 事件，复用 DSH 自带的投影与占位文本逻辑。
- 新用户消息里的图片在首次请求时全部可见，即使超过窗口也如此；从下一步开始按窗口保留最新 N 张。
- 对当前 profile 的所有会话生效，包括旧会话恢复后产生的新请求。
- 提供可视化设置面板：**设置 → 图片窗口**。

## 设置面板

- **保留最近图片数**：1–8，默认 3。
- **演练模式（dryRun）**：开启后只向 DSH 日志写入将卸载多少张图片，以及目标位置（消息序号 `seq` 与图片序号 `imageIndexes`），不追加 `image/offload` 事件。建议先开启观察，再关闭并保存正式生效。
- 设置通过 DSH 的 `settings` 服务保存到 profile 配置，热更新，无需重启。

卸载是持久决定：保存更小的保留数只影响之后的请求，之后调大保留数或关闭、卸载插件都不会把已卸载的图片恢复成可视图。占位文本保留附件标识和本地只读路径，模型需要时可用 `read_image` 重新读取；重新读取会作为新的最新图片出现。

## 方案 A 兜底

配合 `llm-pi-ai` 提供方图片预算使用（`reallyai`、`reallyai-gpt`、`maas`）：

```yaml
maxRequestImages: 4
maxRequestImageBytes: 4194304
imageOffloadCountQuantum: 1
requestImageBudgetCount: 4
```

- 单次请求最多 4 张图、4 MiB base64 聚合图片载荷，超出时由内置 `dsh-compaction-image-offload` 卸载最旧图片。
- 单张图原始字节上限约 0.75 MiB（`4 MiB / 4` 均分）。
- 该预算也保护文本压缩时发出的摘要请求。

## 配置项

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `keepImages` | 整数 1–8 | `3` | 每条请求保留的最新图片出现次数 |
| `dryRun` | 布尔 | `false` | 只记录日志，不写入 `image/offload` |

## 安装

在 DSH 中通过 **插件 → 添加插件** 选择本目录，或用 `plugin_manager` 的 `install_bundle` 指向本目录。包名为 `dsh-image-window`，兼容 DSH `^0.3.0-rc.3`。

## 开发与测试

```powershell
node --check index.js
node --check policy.js
node --check client.js
node --test tests/policy.test.mjs
```

## 限制

- 只卸载历史中的图片；单条新用户消息一次性附带的多张图片在首次请求时仍会全部发送，除非被方案 A 的适配器预算拦截并自动重试。
- 被卸载图片之前的提供方前缀缓存会失效一次。
- 图片占位符只保留路径和元数据，模型无法直接看到旧图的像素；需要细节时必须重新读取，会增加一次工具调用。
