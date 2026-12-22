import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'

import { runtimeQuery, selectOutbound, testDelay, type DelayTarget } from '@/pages/policy/runtime/api'
import { latestDelay, recordTest, type Measurements } from '@/pages/policy/runtime/measurements'
import { Context, type PolicyRuntime } from '@/pages/policy/runtime/use-runtime'

export function PolicyRuntimeProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const { data: runtime } = useQuery(runtimeQuery)
  const [testing, setTesting] = useState<Set<string>>(new Set())
  const [results, setResults] = useState<Measurements>(new Map())
  const sequence = useRef(0)

  const group = useCallback(
    (tag: string) => (runtime?.available ? runtime.groups[tag] : undefined),
    [runtime],
  )

  const delay = useCallback((name: string) => latestDelay(runtime, results, name), [runtime, results])
  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey: runtimeQuery.queryKey }), [queryClient])

  const test = useCallback(
    (target: DelayTarget) => {
      const tag = 'node' in target ? target.node : target.group
      if (testing.has(tag)) return
      const members = 'node' in target ? [tag] : group(tag)?.all ?? []
      setTesting((current) => new Set(current).add(tag))
      const order = ++sequence.current
      testDelay(target)
        .then((delays) => setResults(current => recordTest(current, runtime, members, delays, order)))
        .catch((error: Error) => toast.error(error.message))
        .finally(() => {
          setTesting((current) => {
            const next = new Set(current)
            next.delete(tag)
            return next
          })
          refresh()
        })
    },
    [testing, group, runtime, refresh],
  )

  const selectMutation = useMutation({
    mutationFn: ({ group, outbound }: { group: string; outbound: string }) => selectOutbound(group, outbound),
    onError: (error: Error) => toast.error(error.message),
    onSettled: refresh,
  })

  const value = useMemo<PolicyRuntime>(
    () => ({
      runtime,
      group,
      delay,
      testing: (tag) => testing.has(tag),
      test,
      select: (group, outbound) => selectMutation.mutate({ group, outbound }),
    }),
    [runtime, group, delay, testing, test, selectMutation],
  )

  return <Context.Provider value={value}>{children}</Context.Provider>
}
