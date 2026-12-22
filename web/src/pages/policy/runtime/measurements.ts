import type { Runtime } from '@/pages/policy/runtime/api'

type Measurement = {
  order: number
  delay: number
  previous?: number
  measuredAt?: string
}
export type Measurements = ReadonlyMap<string, Measurement>

// Compare the router's history to itself. Browser and router clocks can differ,
// and the group test and an individual test may finish in either order.
export function recordTest(current: Measurements, runtime: Runtime | undefined, members: string[], delays: Record<string, number>, order: number) {
  const next = new Map(current)
  const history = runtime?.available ? runtime : undefined
  for (const name of members) {
    if ((current.get(name)?.order ?? 0) > order) continue
    next.set(name, {
      order, delay: delays[name] > 0 ? delays[name] : 0,
      previous: history?.delays[name], measuredAt: history?.measuredAt?.[name],
    })
  }
  return next
}

export function latestDelay(runtime: Runtime | undefined, results: Measurements, name: string): number | null {
  if (!runtime?.available) return null
  const seen = new Set<string>()
  while (name && !seen.has(name)) {
    seen.add(name)
    const local = results.get(name)
    const delay = runtime.delays[name]
    if (local && (!delay || (local.previous === delay && local.measuredAt === runtime.measuredAt?.[name])))
      return local.delay
    if (delay > 0) return delay
    name = runtime.groups[name]?.now
  }
  return null
}
