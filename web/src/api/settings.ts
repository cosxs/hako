import { queryOptions } from '@tanstack/react-query'

import { list, sameValue, text } from '@/lib/config'
import { readInbounds, writeSettings, type SettingsSnapshot } from '@/api/config'
import { routerExcluded, type Device } from '@/lib/inbounds/device'
import { request } from '@/api/client'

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
  staleTime: 30_000,
  queryFn: ({ signal }) => request<RouterOptions>('router_options', {}, { signal }),
})

export type SettingsView = Settings & { routerExcluded: boolean; base: SettingsSnapshot }

export function settingsView(base: SettingsSnapshot, device: Device): SettingsView {
  const { latency, router } = base.settings
  return {
    base,
    routerExcluded: routerExcluded(device),
    testUrl: text(latency?.url) || DEFAULT_TEST_URL,
    testTimeout: text(latency?.timeout).replace(/^(\d+)s$/, '$1') || TEST_TIMEOUT,
    routerProxy: router?.proxy !== '0',
    routerDns: router?.dns !== '0',
    bypassUsers: router ? list(router.bypass_user) : ['dnsmasq'],
    bypassGroups: list(router?.bypass_group),
    bypassServices: list(router?.bypass_service),
  }
}

export async function saveSettings(values: Settings, initial: Settings, base: SettingsSnapshot) {
  const timeout = values.testTimeout.trim()
  const changed = (key: keyof Settings) => !sameValue(values[key], initial[key])
  const allowRouter = (changed('routerProxy') || changed('routerDns')) && !routerExcluded(await readInbounds())
  const router = {
    ...(allowRouter && changed('routerProxy') && { proxy: values.routerProxy ? '1' : '0' }),
    ...(allowRouter && changed('routerDns') && { dns: values.routerDns ? '1' : '0' }),
    ...(changed('bypassUsers') && { bypass_user: values.bypassUsers }),
    ...(changed('bypassGroups') && { bypass_group: values.bypassGroups }),
    ...(changed('bypassServices') && { bypass_service: values.bypassServices }),
  }
  const latency = changed('testUrl') || changed('testTimeout') ? {
    ...(changed('testUrl') && { url: values.testUrl.trim() }),
    ...(changed('testTimeout') && { timeout: /^\d+$/.test(timeout) ? (Number(timeout) > 0 ? `${timeout}s` : '') : timeout }),
  } : undefined
  if (Object.keys(router).length || latency) return writeSettings({
    ...(Object.keys(router).length && { router }), ...(latency && { latency }),
  }, base)
}
