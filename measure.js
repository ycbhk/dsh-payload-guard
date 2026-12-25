/**
 * Estimate the composition of one model request from its derived messages.
 *
 * The estimate is intentionally side-effect free and content-free: it returns
 * only byte totals and counts so the Host can log where a large request comes
 * from without writing prompts or images to logs.
 */

const PLACEHOLDER_BYTES_PER_OFFLOADED_IMAGE = 180

function roundKb(bytes) {
  return Math.round((bytes / 1024) * 10) / 10
}

function blockJsonBytes(block) {
  try {
    return Buffer.byteLength(JSON.stringify(block ?? ''))
  } catch {
    return 0
  }
}

function estimatedImageBase64Bytes(block) {
  const raw = Number(block?.attachment?.bytes)
  return Number.isFinite(raw) && raw > 0 ? Math.ceil(raw / 3) * 4 : 0
}

/**
 * Measure inline data URLs and long base64-like runs inside text blocks.
 * @param text - one text block.
 * @param totals - mutable accumulator.
 */
function scanInlineBinary(text, totals) {
  if (typeof text !== 'string' || text.length < 512) return
  const dataUriPattern = /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g
  let match
  while ((match = dataUriPattern.exec(text)) !== null) {
    totals.inlineDataUriCount += 1
    totals.inlineDataUriBytes += Buffer.byteLength(match[0])
  }
  const base64Pattern = /[A-Za-z0-9+/]{4096,}={0,2}/g
  while ((match = base64Pattern.exec(text)) !== null) {
    totals.base64LikeCount += 1
    totals.base64LikeBytes += Buffer.byteLength(match[0])
  }
}

/**
 * @param surfaceMessages - [{ type, message }] in model-request order.
 * @param incomingMessages - user messages claimed for the upcoming step.
 * @param tools - tool definitions from the latest request header, if any.
 * @returns content-free byte/count breakdown.
 */
export function measureRequestPayload(surfaceMessages, incomingMessages, tools) {
  const totals = {
    systemBytes: 0,
    assistantBytes: 0,
    historyUserBytes: 0,
    toolOutputBytes: 0,
    otherBytes: 0,
    incomingUserBytes: 0,
    historyImages: 0,
    historyImageBase64Bytes: 0,
    offloadedImages: 0,
    incomingImages: 0,
    incomingImageBase64Bytes: 0,
    inlineDataUriCount: 0,
    inlineDataUriBytes: 0,
    base64LikeCount: 0,
    base64LikeBytes: 0,
  }

  const addMessage = (type, message, incoming) => {
    const role = typeof message?.role === 'string' ? message.role : ''
    const content = Array.isArray(message?.content) ? message.content : []
    for (const block of content) {
      if (block !== null && typeof block === 'object' && block.type === 'image') {
        if (block.offloaded === true) {
          totals.offloadedImages += 1
          totals.otherBytes += PLACEHOLDER_BYTES_PER_OFFLOADED_IMAGE
        } else {
          const bytes = estimatedImageBase64Bytes(block)
          if (incoming) {
            totals.incomingImages += 1
            totals.incomingImageBase64Bytes += bytes
          } else {
            totals.historyImages += 1
            totals.historyImageBase64Bytes += bytes
          }
        }
        continue
      }
      const bytes = blockJsonBytes(block)
      if (type === 'system/message' || type === 'developer/message' || role === 'system' || role === 'developer') {
        totals.systemBytes += bytes
      } else if (type === 'assistant/message' || role === 'assistant') {
        totals.assistantBytes += bytes
      } else if (type === 'tool/result' || role === 'tool') {
        totals.toolOutputBytes += bytes
      } else if (incoming) {
        totals.incomingUserBytes += bytes
      } else if (type === 'user/message' || role === 'user') {
        totals.historyUserBytes += bytes
      } else {
        totals.otherBytes += bytes
      }
      if (block !== null && typeof block === 'object' && typeof block.text === 'string') {
        scanInlineBinary(block.text, totals)
      }
    }
  }

  if (Array.isArray(surfaceMessages)) {
    for (const entry of surfaceMessages) addMessage(entry?.type, entry?.message, false)
  }
  if (Array.isArray(incomingMessages)) {
    for (const message of incomingMessages) addMessage('user/message', message, true)
  }

  let toolsBytes = 0
  let toolsCount = 0
  if (Array.isArray(tools)) {
    toolsCount = tools.length
    try {
      toolsBytes = Buffer.byteLength(JSON.stringify(tools))
    } catch {
      toolsBytes = 0
    }
  }

  const totalBytes = toolsBytes
    + totals.systemBytes
    + totals.assistantBytes
    + totals.historyUserBytes
    + totals.toolOutputBytes
    + totals.otherBytes
    + totals.incomingUserBytes
    + totals.historyImageBase64Bytes
    + totals.incomingImageBase64Bytes

  return {
    toolsCount,
    toolsKB: roundKb(toolsBytes),
    systemKB: roundKb(totals.systemBytes),
    assistantKB: roundKb(totals.assistantBytes),
    historyUserKB: roundKb(totals.historyUserBytes),
    toolOutputKB: roundKb(totals.toolOutputBytes),
    otherKB: roundKb(totals.otherBytes),
    incomingUserKB: roundKb(totals.incomingUserBytes),
    historyImages: totals.historyImages,
    historyImageBase64KB: roundKb(totals.historyImageBase64Bytes),
    offloadedImages: totals.offloadedImages,
    incomingImages: totals.incomingImages,
    incomingImageBase64KB: roundKb(totals.incomingImageBase64Bytes),
    inlineDataUriCount: totals.inlineDataUriCount,
    inlineDataUriKB: roundKb(totals.inlineDataUriBytes),
    base64LikeCount: totals.base64LikeCount,
    base64LikeKB: roundKb(totals.base64LikeBytes),
    estimatedTotalKB: roundKb(totalBytes),
    estimatedTotalMiB: Math.round((totalBytes / 1048576) * 100) / 100,
  }
}
