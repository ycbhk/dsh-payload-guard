import test from 'node:test'
import assert from 'node:assert/strict'
import { measureRequestPayload } from '../measure.js'

test('breaks request bytes into content-free categories', () => {
  const surface = [
    { type: 'system/message', message: { role: 'system', content: [{ type: 'text', text: 's'.repeat(100) }] } },
    { type: 'assistant/message', message: { role: 'assistant', content: [{ type: 'text', text: 'a'.repeat(200) }] } },
    { type: 'user/message', message: { role: 'user', content: [{ type: 'text', text: 'u'.repeat(300) }] } },
    { type: 'tool/result', message: { role: 'tool', content: [{ type: 'text', text: 't'.repeat(400) }] } },
    { type: 'user/message', message: { role: 'user', content: [{ type: 'image', attachment: { bytes: 300 } }] } },
    { type: 'tool/result', message: { role: 'tool', content: [{ type: 'image', attachment: { bytes: 600 }, offloaded: true }] } },
  ]
  const incoming = [
    { role: 'user', content: [{ type: 'text', text: 'i'.repeat(500) }, { type: 'image', attachment: { bytes: 900 } }] },
  ]
  const tools = [{ name: 'x', description: 'y'.repeat(100) }]
  const m = measureRequestPayload(surface, incoming, tools)
  assert.equal(m.toolsCount, 1)
  assert.ok(m.toolsKB > 0)
  assert.equal(m.historyImages, 1)
  assert.equal(m.historyImageBase64KB, 0.4) // ceil(300/3)*4 = 400 bytes
  assert.equal(m.offloadedImages, 1)
  assert.equal(m.incomingImages, 1)
  assert.equal(m.incomingImageBase64KB, 1.2) // ceil(900/3)*4 = 1200 bytes
  assert.ok(m.systemKB > 0 && m.assistantKB > 0 && m.historyUserKB > 0 && m.toolOutputKB > 0 && m.incomingUserKB > 0)
  assert.ok(m.estimatedTotalKB > (m.historyImageBase64KB + m.incomingImageBase64KB))
  assert.equal('text' in m, false)
})

test('detects inline data URLs and long base64-like runs without double counting total', () => {
  const dataUri = 'data:image/png;base64,' + 'A'.repeat(5000)
  const plainBase64 = 'B'.repeat(4200)
  const message = { role: 'user', content: [{ type: 'text', text: dataUri + '\n' + plainBase64 }] }
  const withBinary = measureRequestPayload([{ type: 'tool/result', message: { role: 'tool', content: [{ type: 'text', text: 'x'.repeat(20000) }] } }], [], [])
  const m = measureRequestPayload([{ type: 'tool/result', message }], [], [])
  assert.equal(m.inlineDataUriCount, 1)
  assert.ok(m.inlineDataUriKB >= 4.8)
  assert.equal(m.base64LikeCount >= 2, true)
  assert.ok(m.base64LikeKB >= 8.9)
  // inline bytes are a subset of the containing text block, not additive to the total
  assert.ok(m.estimatedTotalKB < m.inlineDataUriKB + m.base64LikeKB + m.toolOutputKB)
  assert.ok(m.estimatedTotalKB > 0)
  assert.ok(withBinary.estimatedTotalKB > 0)
})

test('empty or malformed inputs are safe', () => {
  const m = measureRequestPayload(undefined, undefined, undefined)
  assert.equal(m.estimatedTotalKB, 0)
  assert.equal(m.historyImages, 0)
  assert.equal(measureRequestPayload([{ type: 'user/message', message: null }], [null, {}], null).estimatedTotalKB, 0)
})
