import { test } from 'node:test'
import assert from 'node:assert/strict'
import { summarize } from '../scripts/frames.ts'

test('flight FPS counts complete intervals and keeps stalls and detail changes visible', () => {
  const full = { width: 1280, height: 720 }
  const reduced = { width: 768, height: 432 }
  const report = summarize([
    { time: 5000, ...full },
    { time: 5010, ...full, timing: { swapped: true, km: 32, chartMs: 66.3, tilesMs: 0, renderMs: 2, simulationMs: 0.1 } },
    { time: 5080, ...full },
    { time: 5090, ...reduced },
    { time: 5100, ...reduced },
  ])
  const { longest, ...summary } = report
  assert.deepEqual(longest[0], {
    atMs: 10, intervalMs: 70, km: 32, chartMs: 66.3, tilesMs: 0, renderMs: 2, simulationMs: 0.1,
  })
  assert.deepEqual(summary, {
    frames: 4,
    chartSwapsMs: [10],
    elapsedMs: 100,
    fps: 40,
    frameMs: { p50: 10, p95: 70, p99: 70, max: 70 },
    sceneryFrames: { '1280x720': 2, '768x432': 2 },
  })
})
