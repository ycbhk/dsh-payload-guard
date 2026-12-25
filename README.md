# dsh-payload-guard（报文守卫）

DSH（DeepSeek Harness）插件 **Payload Guard / 报文守卫**：监控并压缩每条模型请求的报文体积。它包含历史图片窗口、全路径请求体计量、工具结果自动裁剪和三档字节守卫，避免文本压缩后历史图片或工具输出仍把报文撑大。

## 功能

- 在 `agent/pre-step` 阶段（排在文本压缩之前）检查当前会话的模型可见消息。
- 只处理 `user/message` 与 `tool/result` 里的图片，保留最新 `keepImages` 张（默认 2，可设 1–8）。
- 超出的最老图片出现位置追加内置 `image/offload` 事件，复用 DSH 自带的投影与占位文本逻辑。
- 新用户消息里的图片在首次请求时全部可见，即使超过窗口也如此；从下一步开始按窗口保留最新 N 张。
- 对当前 profile 的所有会话生效，包括旧会话恢复后产生的新请求。
- 每个 `agent/pre-step` 输出一行 `payload-guard payload: {...}` 日志（category 字节估算，不含正文）：工具 schema、系统、assistant、历史用户文本、工具输出、当前消息、历史/当前图片 base64 估算，以及内联 data URL / 长 base64 检测，用于定位大报文来源。
- 同时监听共享的 `llm/stream` 瀑布，对**每一次最终模型调用**（包括摘要、标题、提示词改写、侧聊等不经过 `agent/pre-step` 的直接调用）输出 `payload-guard request: {...}` 估算日志，带 `purpose`、`sid`、provider/model；只观察，不修改请求。超过 6 MiB 同样记录 `PAYLOAD_OVER_BUDGET`。
- 请求前字节守卫（阈值按估算值）：
  - 超过 **2.5 MiB**：本次请求把图片窗口临时收紧到最新 1 张。
  - 超过 **4 MiB**：主动调用 preset 内置的 `toolResultPruner.pruneSession()` 裁剪历史工具结果（dry-run 不执行）。
  - 超过 **6 MiB**：写一条 `PAYLOAD_OVER_BUDGET:` 警告日志，包含 sessionId、turn/step、provider/model，但默认不阻断请求。
- 提供可视化设置面板：**设置 → 报文守卫**（英文环境为 **Payload guard**）。

## 设置面板

- **保留最近图片数**：1–8，默认 2。
- **演练模式（dryRun）**：开启后只向 DSH 日志写入将卸载多少张图片，以及目标位置（消息序号 `seq` 与图片序号 `imageIndexes`），不追加 `image/offload` 事件。建议先开启观察，再关闭并保存正式生效。
- 设置通过 DSH 的 `settings` 服务保存到 profile 配置，热更新，无需重启。

卸载是持久决定：保存更小的保留数只影响之后的请求，之后调大保留数或关闭、卸载插件都不会把已卸载的图片恢复成可视图。占位文本保留附件标识和本地只读路径，模型需要时可用 `read_image` 重新读取；重新读取会作为新的最新图片出现。

## 提供方兜底上限

配合 `llm-pi-ai` 提供方图片预算使用（`reallyai`、`reallyai-gpt`、`maas`）：

```yaml
maxRequestImages: 3
maxRequestImageBytes: 2097152
imageOffloadCountQuantum: 1
requestImageBudgetCount: 3
requestImagePixelBudget: 1048576
```

- 单次请求最多 3 张图、2 MiB base64 聚合图片载荷，超出时由内置 `dsh-compaction-image-offload` 卸载最旧图片。
- 单张图原始字节上限约 0.5 MiB（`2 MiB / 3` 均分），像素预算约 1024×1024。
- 该预算也保护文本压缩时发出的摘要请求。

## 文本与工具输出预算

与 `standard` preset 的覆盖配置配合使用：

```yaml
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

- 约 12 万 token 触发文本压缩，逐字保留尾部约 1.6 万 token。
- 压缩时先把超过 6000 字符的历史工具结果裁成 3000 字符头 + 标记 + 500 字符尾。
- 该覆盖会复制安装版 `standard` preset 的完整插件列表；升级 DSH 后需要重新同步。

## 配置项

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `keepImages` | 整数 1–8 | `2` | 每条请求保留的最新图片出现次数 |
| `dryRun` | 布尔 | `false` | 只记录日志，不写入 `image/offload` |

## 安装

在 DSH 中通过 **插件 → 添加插件** 选择本目录，或用 `plugin_manager` 的 `install_bundle` 指向本目录。包名为 `dsh-payload-guard`，中文名 **报文守卫**，兼容 DSH `^0.3.0-rc.3`。

## 开发与测试

```powershell
node --check index.js
node --check policy.js
node --check measure.js
node --check client.js
npm test
```

## 限制

- 只卸载历史中的图片；单条新用户消息一次性附带的多张图片在首次请求时仍会全部发送，除非被方案 A 的适配器预算拦截并自动重试。
- 被卸载图片之前的提供方前缀缓存会失效一次。
- 图片占位符只保留路径和元数据，模型无法直接看到旧图的像素；需要细节时必须重新读取，会增加一次工具调用。
