import { createContext, useContext } from 'react'

import type { DelayTarget, Runtime } from '@/pages/policy/runtime/api'

// the running sing-box as the policy page shows it: the groups with their
// current outbound, the latest delays, and the latency tests under way

export type PolicyRuntime = {
  runtime: Runtime | undefined
  group: (tag: string) => { type: string; now: string; all: string[] } | undefined
  // the delay to show: measured, 0 when it did not answer the last test, or
  // null when never measured
  delay: (name: string) => number | null
  testing: (tag: string) => boolean
  test: (target: DelayTarget) => void
  select: (group: string, outbound: string) => void
}

export const Context = createContext<PolicyRuntime | null>(null)

export function usePolicyRuntime() {
  const value = useContext(Context)
  if (!value) throw new Error('usePolicyRuntime outside PolicyRuntimeProvider')
  return value
}
