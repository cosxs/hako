import { queryOptions } from '@tanstack/react-query'

import { applyEdits, getConfig, list, text, writeSection, type ConfigEdit } from '@/lib/config'
import { routerExcluded } from '@/lib/takeover'
import { call } from '@/lib/ubus'

// Hako device settings, shared by all profiles.
export const DEFAULT_TEST_URL = 'https://www.gstatic.com/generate_204'
const TEST_TIMEOUT = '5'

export type Settings = {
  testUrl: string
  testTimeout: string
  routerProxy: boolean
  routerDns: boolean
  bypassUsers: string[]
  bypassGroups: string[]
  bypassServices: string[]
}

type RouterOptions = {
  users: Record<string, number>
  groups: Record<string, number>
  services: string[]
}

export const routerOptionsQuery = queryOptions({
  queryKey: ['hako', 'router-options'],
  queryFn: () => call<RouterOptions>('luci.hako', 'router_options'),
})

export const settingsQuery = queryOptions({
  queryKey: ['hako', 'settings'],
  queryFn: async (): Promise<Settings & { routerExcluded: boolean }> => {
    const sections = await getConfig('hako')
    const latency = sections.find((section) => section['.name'] === 'latency')
    const router = sections.find((section) => section['.name'] === 'router')
    return {
      routerExcluded: routerExcluded(sections),
      testUrl: text(latency?.url) || DEFAULT_TEST_URL,
      testTimeout: text(latency?.timeout).replace(/^(\d+)s$/, '$1') || TEST_TIMEOUT,
      routerProxy: router?.proxy !== '0',
      routerDns: router?.dns !== '0',
      bypassUsers: router ? list(router.bypass_user) : ['dnsmasq'],
      bypassGroups: list(router?.bypass_group),
      bypassServices: list(router?.bypass_service),
    }
  },
})

export async function saveSettings(values: Settings, initial: Settings) {
  const timeout = values.testTimeout.trim()
  const changed = (key: keyof Settings) => JSON.stringify(values[key]) !== JSON.stringify(initial[key])
  const sections = await getConfig('hako')
  const at = (name: string) => sections.find((section) => section['.name'] === name) ?? null
  const edits: ConfigEdit[] = []
  const allowRouter = !routerExcluded(sections)
  const router = {
    ...(allowRouter && changed('routerProxy') && { proxy: values.routerProxy ? '1' : '0' }),
    ...(allowRouter && changed('routerDns') && { dns: values.routerDns ? '1' : '0' }),
    ...(changed('bypassUsers') && { bypass_user: values.bypassUsers }),
    ...(changed('bypassGroups') && { bypass_group: values.bypassGroups }),
    ...(changed('bypassServices') && { bypass_service: values.bypassServices }),
  }
  if (Object.keys(router).length) edits.push(writeSection(at('router'), 'hako', router, 'router'))
  if (changed('testUrl') || changed('testTimeout')) {
    edits.push(writeSection(at('latency'), 'hako', {
      url: values.testUrl.trim(),
      timeout: /^\d+$/.test(timeout) ? (Number(timeout) > 0 ? `${timeout}s` : '') : timeout,
    }, 'latency'))
  }
  await applyEdits('hako', edits)
}
