import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_KEEP_IMAGES,
  MAX_KEEP_IMAGES,
  MIN_KEEP_IMAGES,
  countIncomingImages,
  normalizeKeepImages,
  normalizeSettings,
  planImageWindow,
} from '../policy.js'

function rowsOf(count, startSeq = 10) {
  return Array.from({ length: count }, (_, offset) => ({
    seq: startSeq + offset,
    images: [{ index: 0, offloaded: false }],
  }))
}

test('defaults and normalization stay inside 1..8', () => {
  assert.equal(DEFAULT_KEEP_IMAGES, 3)
  assert.equal(MIN_KEEP_IMAGES, 1)
  assert.equal(MAX_KEEP_IMAGES, 8)
  assert.deepEqual(normalizeSettings(undefined), { keepImages: 3, dryRun: false })
  assert.deepEqual(normalizeSettings({ keepImages: 5, dryRun: true }), { keepImages: 5, dryRun: true })
  assert.equal(normalizeKeepImages(0), 3)
  assert.equal(normalizeKeepImages(9), 3)
  assert.equal(normalizeKeepImages(2.5), 3)
  assert.equal(normalizeKeepImages('4'), 3)
  assert.equal(normalizeKeepImages(8), 8)
  assert.equal(normalizeKeepImages(1), 1)
})

test('five historical images with keep=3 offload only the oldest two', () => {
  const rows = rowsOf(5)
  const plan = planImageWindow(rows, 0, 3)
  assert.equal(plan.offloadCount, 2)
  assert.equal(plan.retainedBefore, 5)
  assert.equal(plan.retainedAfter, 3)
  assert.deepEqual(plan.targets, [
    { seq: 10, imageIndexes: [0] },
    { seq: 11, imageIndexes: [0] },
  ])
})

test('already offloaded occurrences are skipped and keep original indexes', () => {
  const rows = [
    { seq: 20, images: [{ index: 0, offloaded: true }, { index: 1, offloaded: false }] },
    { seq: 21, images: [{ index: 0, offloaded: false }, { index: 1, offloaded: true }] },
    { seq: 22, images: [{ index: 0, offloaded: false }] },
    { seq: 23, images: [{ index: 0, offloaded: false }] },
  ]
  const plan = planImageWindow(rows, 0, 3)
  assert.equal(plan.offloadCount, 1)
  assert.equal(plan.surfaceRetained, 4)
  assert.deepEqual(plan.targets, [{ seq: 20, imageIndexes: [1] }])
})

test('multiple selected images in one message are grouped in increasing index order', () => {
  const rows = [{
    seq: 30,
    images: [
      { index: 0, offloaded: false },
      { index: 1, offloaded: true },
      { index: 2, offloaded: false },
      { index: 3, offloaded: false },
      { index: 4, offloaded: false },
      { index: 5, offloaded: false },
    ],
  }]
  const plan = planImageWindow(rows, 0, 3)
  assert.equal(plan.offloadCount, 2)
  assert.deepEqual(plan.targets, [{ seq: 30, imageIndexes: [0, 2] }])
})

test('incoming images reserve the newest slots and push older surface images out', () => {
  const rows = rowsOf(4)
  const plan = planImageWindow(rows, 2, 3)
  assert.equal(plan.offloadCount, 3)
  assert.equal(plan.retainedBefore, 6)
  assert.equal(plan.retainedAfter, 3)
  assert.deepEqual(plan.targets, [
    { seq: 10, imageIndexes: [0] },
    { seq: 11, imageIndexes: [0] },
    { seq: 12, imageIndexes: [0] },
  ])
})

test('an incoming batch larger than the window offloads all surface images but keeps the batch', () => {
  const rows = rowsOf(2)
  const plan = planImageWindow(rows, 5, 3)
  assert.equal(plan.offloadCount, 2)
  assert.equal(plan.retainedBefore, 7)
  assert.equal(plan.retainedAfter, 5)
  assert.deepEqual(plan.targets, [
    { seq: 10, imageIndexes: [0] },
    { seq: 11, imageIndexes: [0] },
  ])
})

test('no excess produces no event and does not mutate the input rows', () => {
  const rows = rowsOf(3)
  const frozen = JSON.stringify(rows)
  const plan = planImageWindow(rows, 0, 3)
  assert.equal(plan.offloadCount, 0)
  assert.deepEqual(plan.targets, [])
  assert.equal(JSON.stringify(rows), frozen)
})

test('empty history and empty messages are safe', () => {
  assert.deepEqual(planImageWindow([], 0, 3).targets, [])
  assert.deepEqual(planImageWindow(undefined, undefined, 3).targets, [])
  assert.equal(countIncomingImages(undefined), 0)
  assert.equal(countIncomingImages([{}, { content: 'x' }]), 0)
  assert.equal(countIncomingImages([
    { content: [{ type: 'text', text: 'hi' }, { type: 'image' }, { type: 'image', offloaded: true }] },
    { content: [{ type: 'image' }, { type: 'image', offloaded: true }] },
  ]), 2)
})
