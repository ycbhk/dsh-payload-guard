/**
 * Pure image-window policy for dsh-payload-guard (报文守卫).
 *
 * No DSH imports live here so the selection logic can be tested with plain Node.
 */

export const DEFAULT_KEEP_IMAGES = 2
export const MIN_KEEP_IMAGES = 1
export const MAX_KEEP_IMAGES = 8
export const DEFAULT_DRY_RUN = false
export const DEFAULT_SETTINGS = Object.freeze({
  keepImages: DEFAULT_KEEP_IMAGES,
  dryRun: DEFAULT_DRY_RUN,
})

/**
 * Clamp one stored keepImages value to a supported integer, or fall back to the default.
 * @param value - untrusted stored value.
 * @returns a supported integer in [MIN_KEEP_IMAGES, MAX_KEEP_IMAGES].
 */
export function normalizeKeepImages(value) {
  return Number.isInteger(value) && value >= MIN_KEEP_IMAGES && value <= MAX_KEEP_IMAGES
    ? value
    : DEFAULT_KEEP_IMAGES
}

/**
 * Normalize the plugin row's raw configuration into plain values.
 * @param raw - untrusted configuration object.
 * @returns normalized settings.
 */
export function normalizeSettings(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  return {
    keepImages: normalizeKeepImages(source.keepImages),
    dryRun: source.dryRun === true,
  }
}

/**
 * Count retained image blocks carried by the user messages entering this step.
 * @param messages - messages claimed for the upcoming step.
 * @returns number of retained image blocks.
 */
export function countIncomingImages(messages) {
  let count = 0
  if (!Array.isArray(messages)) return count
  for (const message of messages) {
    const content = message?.content
    if (!Array.isArray(content)) continue
    for (const block of content) {
      if (block !== null && typeof block === 'object' && block.type === 'image' && block.offloaded !== true) {
        count += 1
      }
    }
  }
  return count
}

/**
 * Plan which surface image occurrences to offload before the next model request.
 *
 * Surface rows must be in model-request order and contain only offloadable
 * user/tool result messages. Within each message, `index` counts every image
 * block (including already offloaded ones), matching the durable `image/offload`
 * projection contract. Incoming images are newest and reserve slots first but
 * cannot be offloaded before they are committed to the session.
 *
 * @param surfaceRows - [{ seq, images: [{ index, offloaded }] }] in request order.
 * @param incomingImageCount - retained images in the upcoming user message batch.
 * @param keepImages - number of newest retained occurrences to keep in total.
 * @returns planned targets, grouped by message in request order.
 */
export function planImageWindow(surfaceRows, incomingImageCount, keepImages) {
  const keep = normalizeKeepImages(keepImages)
  const incoming = Number.isInteger(incomingImageCount) && incomingImageCount > 0 ? incomingImageCount : 0
  const rows = Array.isArray(surfaceRows) ? surfaceRows : []

  const retained = []
  for (const row of rows) {
    const images = Array.isArray(row?.images) ? row.images : []
    for (const image of images) {
      if (!image || image.offloaded === true) continue
      if (!Number.isInteger(image.index) || image.index < 0) continue
      retained.push({ seq: row.seq, index: image.index })
    }
  }

  const retainedBefore = retained.length + incoming
  const excess = Math.max(0, retainedBefore - keep)
  const offloadCount = Math.min(excess, retained.length)
  const retainedAfter = retainedBefore - offloadCount
  if (offloadCount === 0) {
    return {
      targets: [],
      offloadCount: 0,
      surfaceRetained: retained.length,
      incomingImageCount: incoming,
      retainedBefore,
      retainedAfter,
    }
  }

  const selected = retained.slice(0, offloadCount)
  const bySeq = new Map()
  for (const item of selected) {
    const indexes = bySeq.get(item.seq)
    if (indexes === undefined) bySeq.set(item.seq, [item.index])
    else indexes.push(item.index)
  }
  const targets = []
  for (const row of rows) {
    const indexes = bySeq.get(row?.seq)
    if (indexes === undefined) continue
    bySeq.delete(row.seq)
    targets.push({ seq: row.seq, imageIndexes: indexes })
  }
  // Defensive fallback for rows whose seq was duplicated; never drop a planned occurrence.
  for (const [seq, indexes] of bySeq) targets.push({ seq, imageIndexes: indexes })

  return {
    targets,
    offloadCount,
    surfaceRetained: retained.length,
    incomingImageCount: incoming,
    retainedBefore,
    retainedAfter,
  }
}
