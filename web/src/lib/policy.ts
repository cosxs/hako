import { queryOptions } from '@tanstack/react-query'

import { getConfig, type ConfigSection } from '@/lib/config'
import { call } from '@/lib/ubus'

// what the policy page shows: the groups and nodes of the profile in use,
// and the outbounds of the running sing-box

export const GROUP_TYPES: Record<string, string> = {
  selector: '手动选择',
  urltest: '自动测速',
}

// the protocols the dialog of a node has fields for
export const NODE_PROTOCOLS: Record<string, string> = {
  shadowsocks: 'Shadowsocks',
  vmess: 'VMess',
  vless: 'VLESS',
  trojan: 'Trojan',
  hysteria2: 'Hysteria2',
  tuic: 'TUIC',
  anytls: 'AnyTLS',
  naive: 'NaiveProxy',
  snell: 'Snell',
  ssh: 'SSH',
  socks: 'SOCKS',
  http: 'HTTP',
}

export const NODE_TYPES: Record<string, string> = { ...NODE_PROTOCOLS, direct: 'Direct' }

export function isGroup(section: ConfigSection) {
  return typeof section.type === 'string' && section.type in GROUP_TYPES
}

export function label(section: ConfigSection) {
  return (section.tag as string) || section['.name']
}

export type Profile = {
  // The profile identifier used for batched form edits
  config: string
  // the outbound mode chosen, as main.mode or else the default of the clash API
  mode: string
  outbounds: ConfigSection[]
  // every section of the profile, which may refer to an outbound
  sections: ConfigSection[]
  // the outbound the clash API downloads its panel through
  clashDetour: string | null
  // the group the Global mode sends everything to, by section name
  globalGroup: string | null
}

export const profileQuery = queryOptions({
  queryKey: ['hako', 'profile'],
  queryFn: async (): Promise<Profile> => {
    const device = await getConfig('hako')
    const main = device.find(s => s['.name'] === 'main')!
    const clashApi = device.find(s => s['.name'] === 'clash_api')
    const config = `profile:${main.profile || 'default'}`
    const sections = await getConfig(config)
    const outbounds = sections.filter((section) => section['.type'] === 'outbound')

    // the outbound of the route rule of the Global mode
    const rule = sections.find((section) => section['.type'] === 'route_rule' && String(section.clash_mode ?? '').toLowerCase() === 'global')
    const ref = rule?.outbound as string | undefined
    const global = ref ? (outbounds.find((section) => section['.name'] === ref) ?? outbounds.find((section) => section.tag === ref)) : undefined

    return {
      config,
      mode: String(main.mode ?? clashApi?.default_mode ?? ''),
      outbounds,
      sections,
      clashDetour: (clashApi?.external_ui_download_detour as string | undefined) || null,
      globalGroup: global?.['.name'] ?? null,
    }
  },
})

// the outbounds of the running sing-box, from its clash API
export type Runtime =
  | { available: false; reason: string }
  | {
      available: true
      names: string[]
      groups: Record<string, { type: string; now: string; all: string[] }>
      delays: Record<string, number>
    }

export const runtimeQuery = queryOptions({
  queryKey: ['hako', 'outbounds'],
  queryFn: () => call<Runtime>('luci.hako', 'outbounds'),
  refetchInterval: 5000,
})

export async function selectOutbound(group: string, outbound: string) {
  const result = await call<{ result: boolean }>('luci.hako', 'select', { group, outbound })
  if (!result.result) throw new Error(`无法切换 ${group} 的出站`)
}

export type DelayTarget = { node: string } | { group: string }

export async function testDelay(target: DelayTarget) {
  const result = await call<{ result: boolean; error?: string; delays?: Record<string, number> }>('luci.hako', 'delay', target)
  if (!result.result) throw new Error(result.error ?? `无法测试 ${'node' in target ? target.node : target.group} 的延迟`)
  return result.delays ?? {}
}

// when a subscription was last updated, as a time ago
export function ago(time: number) {
  const seconds = Math.max(0, Date.now() / 1000 - time)
  if (seconds < 60) return '刚刚'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`
  return `${Math.floor(seconds / 86400)} 天前`
}
