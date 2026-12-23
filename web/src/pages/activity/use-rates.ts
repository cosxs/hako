import { useEffect, useRef, useState } from 'react'

import type { Overview } from '@/api/runtime'

// the rates of the last minutes, read from the bytes sing-box moved since it
// started, sampled each time the overview comes in
type Sample = { up: number; down: number }
export const SAMPLES = 60

export function useRates(overview: Overview | undefined, sampledAt: number, pid?: number | null) {
  const last = useRef<{ up: number; down: number; at: number } | null>(null)
  const [samples, setSamples] = useState<Sample[]>([])
  const connections = overview?.connections
  const instance = useRef(pid)

  useEffect(() => {
    if (!connections || !sampledAt || instance.current !== pid) {
      instance.current = pid
      last.current = null
      setSamples(list => list.length ? [] : list)
      return
    }
    const now = { up: connections.upload_total, down: connections.download_total, at: sampledAt }
    const before = last.current
    last.current = now
    // a restart of sing-box starts its counts again
    if (!before || now.at === before.at) return
    if (now.up < before.up || now.down < before.down || now.at < before.at) {
      setSamples([])
      return
    }
    const seconds = Math.max((now.at - before.at) / 1000, 0.5)
    setSamples((list) => [...list, { up: (now.up - before.up) / seconds, down: (now.down - before.down) / seconds }].slice(-SAMPLES))
  }, [connections, sampledAt, pid])

  return samples
}
