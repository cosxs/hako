import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'

import { runtimeQuery, selectOutbound, testDelay, type DelayTarget } from '@/api/policy'
import { latestDelay, recordTest, type Measurements } from '@/pages/policy/runtime/measurements'
import { createTestQueue } from '@/pages/policy/runtime/test-queue'
import { Context, type PolicyRuntime } from '@/pages/policy/runtime/use-runtime'

export function PolicyRuntimeProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const queryClient = useQueryClient()
  const [testing, setTesting] = useState<Set<string>>(new Set())
  const [results, setResults] = useState<Measurements>(new Map())
  const { data: runtime } = useQuery({
    ...runtimeQuery,
    enabled,
    refetchInterval: testing.size ? false : runtimeQuery.refetchInterval,
    refetchOnWindowFocus: !testing.size,
  })
  const sequence = useRef(0)
  const queue = useRef<ReturnType<typeof createTestQueue> | null>(null)
  useEffect(() => () => {
    queue.current?.close()
    queue.current = null
  }, [])

  const group = useCallback(
    (tag: string) => (runtime?.available ? runtime.groups[tag] : undefined),
    [runtime],
  )

  const delay = useCallback((name: string) => latestDelay(runtime, results, name), [runtime, results])
  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey: runtimeQuery.queryKey }), [queryClient])

  const test = useCallback(
    (target: DelayTarget) => {
      const tag = 'node' in target ? target.node : target.group
      const members = 'node' in target ? [tag] : group(tag)?.all ?? []
      const order = ++sequence.current
      queue.current ??= createTestQueue(4)
      queue.current.enqueue(tag, async signal => {
        try {
          const delays = await testDelay(target, signal)
          if (!signal.aborted) setResults(current => recordTest(current, runtime, members, delays, order))
        } catch (error) {
          if (!signal.aborted) toast.error((error as Error).message)
        }
      }, setTesting, refresh)
    },
    [group, runtime, refresh],
  )

  const { mutate: select } = useMutation({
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
      select: (group, outbound) => select({ group, outbound }),
    }),
    [runtime, group, delay, testing, test, select],
  )

  return <Context.Provider value={value}>{children}</Context.Provider>
}
