export type Frame = { time: number; width: number; height: number }

export function summarize(frames: Frame[]) {
  // The first draw establishes the clock. Each subsequent draw ends one interval.
  if (frames.length < 2) throw Error('Need at least two flight frames')
  const intervals: number[] = []
  const elapsedMs = frames.at(-1)!.time - frames[0].time
  const sceneryFrames: Record<string, number> = {}
  for (let i = 1; i < frames.length; i++) {
    const { time, width, height } = frames[i]
    intervals.push(time - frames[i - 1].time)
    const size = `${width}x${height}`
    sceneryFrames[size] = (sceneryFrames[size] ?? 0) + 1
  }
  intervals.sort((a, b) => a - b)
  const percentile = (p: number) => round(intervals[Math.ceil(intervals.length * p) - 1])
  return {
    frames: intervals.length,
    elapsedMs: round(elapsedMs),
    fps: round((1000 * intervals.length) / elapsedMs),
    frameMs: { p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99), max: percentile(1) },
    sceneryFrames,
  }
}

function round(value: number) {
  return Math.round(value * 100) / 100
}
