# dsh-payload-guard（报文守卫）

> DeepSeek Harness（DSH）插件：监控并压缩每条模型请求的报文体积，让长会话、历史图片和超大工具输出不再拖慢首字节时间。

[![DSH](https://img.shields.io/badge/DSH-%5E0.3.0--rc.3-blue)](https://github.com/deepseek-ai)
[![Node](https://img.shields.io/badge/Node-%3E%3D22-green)](https://nodejs.org/)
[![License](https://img.shields.io/badge/License-MIT-yellow)](LICENSE)

中文 | [English](README.en.md)

## 解决什么问题

长会话里，模型请求体（出站报文）会不断膨胀：

- 文本压缩只压历史文字，**更早的图片**仍可能跟着每次请求反复发送；
- 工具输出（文件内容、检索结果、日志、JSON）原样留在历史里，每轮重新上传；
- 摘要、标题、提示词改写等直接 LLM 调用绕过会话预处理，体积不可见；
- 上游首字节等待时间随输入暴涨，常见现象是 `出站 Content-Length` 达到数 MiB 甚至 10 MiB，而响应只有几十 KB。

`dsh-payload-guard` 在请求发出前做三件事：**看清组成、裁掉历史图片、按字节预算分级处理**。

## 功能特性

| 能力 | 行为 |
| --- | --- |
| 历史图片窗口 | 只保留最新 `keepImages` 张历史图片（默认 2，可设 1–8），更早的图片通过内置 `image/offload` 替换成带本地只读路径的文本占位符 |
| 全路径请求计量 | 监听 `agent/pre-step` 与 `llm/stream`，覆盖会话、摘要、标题、提示词改写、侧聊等所有最终模型调用 |
| 无正文分类日志 | 记录工具 schema、系统提示、assistant、历史用户文本、工具输出、历史/当前图片估算、内联 data URL 与长 base64 的字节分布 |
| 2.5 MiB 软阈值 | 本次请求的图片窗口自动收紧到最新 1 张 |
| 4 MiB 裁剪阈值 | 非 dry-run 时主动调用 preset 内置 `toolResultPruner.pruneSession()` 裁剪历史工具结果 |
| 6 MiB 硬告警 | 输出 `PAYLOAD_OVER_BUDGET` 警告（含 `sid`、turn/step、provider/model、估算体积），默认不阻断请求 |
| 可视化设置 | **设置 → 报文守卫**（英文 **Settings → Payload guard**）调整保留数量、切换演练模式 |
| 演练模式 | 只记录“将卸载多少张、哪些位置”，不写入 `image/offload`，适合先观察 |

## 工作流程

```text
agent/pre-step
  ├─ 采集当前模型可见 surface（system / developer / user / assistant / tool result）
  ├─ measureRequestPayload() 估算分类字节数
  ├─ > 2.5 MiB ? 有效图片窗口 = 1 : keepImages
  ├─ planImageWindow() 选出超出窗口的最老图片，追加 image/offload
  ├─ > 4 MiB ? 调用内置 toolResultPruner 裁剪历史工具结果（dry-run 跳过）
  ├─ 输出 payload-guard payload: {...}
  └─ > 6 MiB ? 输出 PAYLOAD_OVER_BUDGET 警告

llm/stream（每个最终模型请求）
  ├─ 对 provider 实际看到的 messages/system/tools 再次分类估算
  ├─ 输出 payload-guard request: {...}（含 purpose / sid）
  └─ > 6 MiB ? 输出 PAYLOAD_OVER_BUDGET 警告
```

图片卸载复用 DSH 内置的持久化 `image/offload` 事件与投影，不引入插件私有会话事件：

- 卸载是**持久决定**：调大保留数或关闭插件都不会恢复已卸载的旧图；
- 占位文本保留附件标识和本地只读路径，模型需要时可用 `read_image` 重新读取；
- 重新读取的图片会作为新的最新图片再次进入窗口。

## 安装

要求：DSH `^0.3.0-rc.3`，Node.js `>= 22`。

```powershell
git clone https://github.com/ycbhk/dsh-payload-guard.git
cd dsh-payload-guard
npm install
```

然后在 DSH 中通过 **插件 → 添加插件** 选择本目录，或用 `plugin_manager` 安装：

```json
{
  "action": "install_bundle",
  "target": "D:\\path\\to\\dsh-payload-guard"
}
```

安装后：

- 插件页显示名称为 **报文守卫**（中文）/ **Payload guard**（English）；
- 设置页出现 **报文守卫**，可调保留数量和演练模式；
- 所有新老会话的下一次 `agent/pre-step` 与 `llm/stream` 都会开始计量。

## 配置项

### 插件配置

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `keepImages` | 整数 1–8 | `2` | 每条请求保留的最新历史图片出现次数 |
| `dryRun` | 布尔 | `false` | 只写日志，不追加 `image/offload`，也不执行主动工具结果裁剪 |

可在 **设置 → 报文守卫** 中修改并保存，通过 DSH `settings` 服务热更新，无需重启。

修改 `keepImages` 影响之后产生的新请求；已经被卸载的图片不会因为调大数值而恢复。

### 配合的 Profile 预算（可选但推荐）

插件本身只负责窗口、计量和守卫；如果希望连单条新消息携带的图片、文本历史也一起压住，可在 profile 配置中配合以下设置：

```yaml
# llm-pi-ai providers: reallyai / reallyai-gpt / maas
maxRequestImages: 3
maxRequestImageBytes: 2097152      # 2 MiB base64 聚合
imageOffloadCountQuantum: 1
requestImageBudgetCount: 3         # 单张原始字节约 0.5 MiB
requestImagePixelBudget: 1048576   # 约 1024×1024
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

注意：覆盖 `standard` preset 会复制其完整 `plugins` 列表，DSH 升级后需要重新同步。该部分不属于插件仓库代码，安装插件不会自动修改 profile。

## 日志参考

### `payload-guard payload:`

每个 `agent/pre-step` 一行，估算进入模型的请求组成（不含正文）：

```json
{
  "sessionId": "****",
  "sid": "4c43bd01",
  "provider": "reallyai",
  "model": "deepseek-v4.1-flash",
  "turn": 9,
  "step": 11,
  "effectiveKeepImages": 2,
  "softLimitHit": false,
  "proactivePrunedResults": 0,
  "overHardLimit": false,
  "toolsCount": 56,
  "toolsKB": 68.8,
  "systemKB": 23.5,
  "assistantKB": 795.4,
  "historyUserKB": 16.2,
  "toolOutputKB": 946.9,
  "otherKB": 0,
  "incomingUserKB": 0,
  "historyImages": 1,
  "historyImageBase64KB": 92.2,
  "offloadedImages": 0,
  "incomingImages": 0,
  "incomingImageBase64KB": 0,
  "inlineDataUriCount": 0,
  "inlineDataUriKB": 0,
  "base64LikeCount": 0,
  "base64LikeKB": 0,
  "estimatedTotalKB": 1943,
  "estimatedTotalMiB": 1.9
}
```

### `payload-guard request:`

每个最终 `llm/stream` 调用一行，覆盖不经过 `agent/pre-step` 的直接调用：

```json
{
  "scope": "llm/stream",
  "sid": "4c43bd01",
  "purpose": "conversation",
  "provider": "reallyai",
  "model": "deepseek-v4.1-flash",
  "messageCount": 519,
  "toolsCount": 56,
  "estimatedTotalKB": 1947.4,
  "estimatedTotalMiB": 1.9
}
```

字段说明：

- **KB/MiB 为估算值**：图片按附件原始 `bytes` 换算 base64，不包含实际重编码/缩放后的误差；assistant 块包含 reasoning 与 tool-call 文本，因此可视为上界估算。
- `sid` 是会话 id 后 8 位，`sessionId` 会被 DSH 日志脱敏为 `****`。
- `inlineDataUri*` / `base64Like*` 是包含在文本块字节内的诊断子集，不会重复计入 `estimatedTotal*`。
- `assistantKB` 包含 reasoning、text、tool-call 内容，是当前 DSH 日志中最大的单项来源之一；如果它持续增长，可检查模型返回的 reasoning 体积或缩短会话。

## 限制与注意事项

- 单条新用户消息首次携带的多张图片仍会全部发送；只有随后的步骤进入窗口。可依靠上面的 Provider 图片预算兜底。
- 6 MiB 硬阈值默认只告警、不阻断请求，避免中断正在进行的任务。
- 4 MiB 主动裁剪依赖 preset 提供 `toolResultPruner` 服务；不可用时只记录 warning。
- 卸载图片会改变请求前缀，可能让该位置之后的提供方前缀缓存失效一次。
- 主动裁剪/卸载会写入持久会话日志；`dryRun` 下不会修改会话。
- 日志中不包含提示词正文或图片数据，但包含大小统计与会话短 id。

## 开发

```powershell
npm install
npm run check
npm test
```

测试覆盖：

- `tests/policy.test.mjs`：窗口选择、已卸载跳过、同消息多图索引、新消息占位；
- `tests/measure.test.mjs`：分类字节统计、内联 data URL / 长 base64 检测、边界输入；
- `tests/host.test.mjs`：`agent/pre-step` 卸载、2.5 / 4 / 6 MiB 三档守卫、`llm/stream` 覆盖、设置路由校验与持久化。

项目结构：

```text
index.js        Host 插件：pre-step 守卫、llm/stream 计量、设置路由
policy.js       纯函数：图片窗口规划与配置归一化
measure.js      纯函数：请求体分类字节估算
client.js       Client 设置面板（React.createElement，无打包步骤）
cordis.patch.yml DSH bundle 插件行
locale/         en / zh 显示名称与描述
tests/          Node 内置测试
docs/           架构说明
```

更多实现细节见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)，版本变更见 [`CHANGELOG.md`](CHANGELOG.md)。

## License

[MIT](LICENSE) © 2026 丶逆
