// Initial loads and paused viewers can consume the same work in one pass.
// During flight, yield* lets the chart scheduler stop at each checkpoint.
export function complete<T>(work: Generator<void, T>) {
  for (;;) {
    const step = work.next()
    if (step.done) return step.value
  }
}
