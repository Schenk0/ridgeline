import { test } from 'node:test'
import assert from 'node:assert/strict'
import { summarize } from '../scripts/frames.ts'

test('flight FPS counts complete intervals and keeps stalls and detail changes visible', () => {
  const full = { width: 1280, height: 720 }
  const reduced = { width: 768, height: 432 }
  const report = summarize([
    { time: 5000, ...full },
    { time: 5010, ...full },
    { time: 5080, ...full },
    { time: 5090, ...reduced },
    { time: 5100, ...reduced },
  ])
  assert.deepEqual(report, {
    frames: 4,
    elapsedMs: 100,
    fps: 40,
    frameMs: { p50: 10, p95: 70, p99: 70, max: 70 },
    sceneryFrames: { '1280x720': 2, '768x432': 2 },
  })
})
