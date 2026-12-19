type Timing = { swapped: boolean; km: number; tilesMs: number; chartMs: number; simulationMs: number; renderMs: number }
declare global {
  interface Window {
    flightTiming?: Timing
  }
}

export type Frame = { time: number; width: number; height: number; timing?: Timing }

export function summarize(frames: Frame[]) {
  // The first draw establishes the clock. Each subsequent draw ends one interval.
  if (frames.length < 2) throw Error('Need at least two flight frames')
  const intervals: { start: Frame; ms: number }[] = []
  const elapsedMs = frames.at(-1)!.time - frames[0].time
  const sceneryFrames: Record<string, number> = {}
  for (let i = 1; i < frames.length; i++) {
    const { time, width, height } = frames[i]
    const start = frames[i - 1]
    intervals.push({ start, ms: time - start.time })
    const size = `${width}x${height}`
    sceneryFrames[size] = (sceneryFrames[size] ?? 0) + 1
  }
  intervals.sort((a, b) => a.ms - b.ms)
  const percentile = (p: number) => round(intervals[Math.ceil(intervals.length * p) - 1].ms)
  return {
    frames: intervals.length,
    elapsedMs: round(elapsedMs),
    fps: round((1000 * intervals.length) / elapsedMs),
    frameMs: { p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99), max: percentile(1) },
    sceneryFrames,
    chartSwapsMs: frames.filter((frame) => frame.timing?.swapped).map((frame) => round(frame.time - frames[0].time)),
    // The animation timestamp precedes the work that can delay the next draw.
    longest: intervals.slice(-5).reverse().map(({ start, ms }) => ({
      atMs: round(start.time - frames[0].time),
      intervalMs: round(ms),
      ...start.timing && {
        km: round(start.timing.km),
        tilesMs: round(start.timing.tilesMs),
        chartMs: round(start.timing.chartMs),
        simulationMs: round(start.timing.simulationMs),
        renderMs: round(start.timing.renderMs),
      },
    })),
  }
}

function round(value: number) {
  return Math.round(value * 100) / 100
}
