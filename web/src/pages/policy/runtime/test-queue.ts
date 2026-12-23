// One queue per mounted profile. Individual clicks and "test all" share
// the same concurrency limit and a single refresh when the queue drains.
export function createTestQueue(concurrency: number) {
  const pending = new Set<string>()
  const waiting: Array<() => void> = []
  const controller = new AbortController()
  let running = 0

  function pump() {
    while (waiting.length && running < concurrency) waiting.shift()!()
  }

  return {
    enqueue(
      tag: string,
      run: (signal: AbortSignal) => Promise<void>,
      notify: (active: Set<string>) => void,
      refresh: () => void,
    ) {
      if (pending.has(tag) || controller.signal.aborted) return
      pending.add(tag)
      notify(new Set(pending))
      waiting.push(() => {
        running++
        void run(controller.signal).finally(() => {
          running--
          pending.delete(tag)
          if (controller.signal.aborted) return
          notify(new Set(pending))
          pump()
          if (!pending.size) refresh()
        })
      })
      pump()
    },
    close() {
      waiting.length = 0
      pending.clear()
      controller.abort()
    },
  }
}
