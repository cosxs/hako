import { queryOptions, type QueryClient } from '@tanstack/react-query'

import { finished, taskStatus } from '@/api/tasks'
import { request, save } from '@/api/client'
import { call, upload } from '@/api/ubus'

type CoreInfo = {
  installed: boolean
  version?: string
  min_version: string
  supported?: boolean
  tags?: string[]
  service_active?: boolean
}

export type Application = {
  enabled: boolean
  running: boolean
  core_pid?: number | null
  desired_generation: number | null
  applied_generation: number | null
  apply_state: 'stopped' | 'stopping' | 'pending' | 'checking' | 'applying' | 'recovering' | 'applied' | 'failed'
  network?: { error?: string }
  error?: { code: string; stage: string; generation: number }
  rollback?: 'succeeded' | 'failed' | 'not_needed' | 'unknown' | 'unavailable'
}

type Status = Application & {
  uptime: number | null
  profile: string
  profile_title: string
  version: string | null
  core: CoreInfo
  // the tags of the inbounds that take over traffic
  takeover: {
    tun: string | null
    tproxy: string | null
    redirect: string | null
    dns: { tag: string; port?: number } | null
    mixed: { tag: string; port?: number } | null
  }
  clash_api: { mode: string; modes: string[] } | null
}

const statusKey = ['hako', 'status'] as const

export function applying(value?: Application) {
  return !!value?.apply_state && !['applied', 'stopped', 'failed'].includes(value.apply_state)
}

export const statusQuery = queryOptions({
  queryKey: statusKey,
  staleTime: 4500,
  queryFn: async ({ client, signal }): Promise<Status> => {
    const last = client.getQueryData<Status>(statusKey)
    if (last && applying(last)) {
      const progress = await request<Application>('apply_status', {}, { signal })
      if (applying(progress)) return { ...last, ...progress }
    }
    // One full read at rest and on terminal transitions updates the actual
    // running profile, takeover and version along with the application state.
    return request<Status>('status', {}, { signal })
  },
})

export function trackApplication(client: QueryClient) {
  void client.invalidateQueries({ queryKey: statusKey })
}

// the network devices of the router, by the interface they carry
export const devicesQuery = queryOptions({
  queryKey: ['hako', 'devices'],
  staleTime: 30_000,
  queryFn: async ({ signal }) => {
    const result = await call<{ interface?: { interface: string; l3_device?: string; device?: string }[] }>('network.interface', 'dump', {}, { signal })
    const devices = new Map<string, string[]>()
    for (const item of result.interface ?? []) {
      const device = item.l3_device || item.device
      if (!device || device === 'lo') continue
      const names = devices.get(device) ?? []
      names.push(item.interface)
      devices.set(device, names)
    }
    return [...devices].map(([device, names]): [string, string] => [device, `${device}（${names.join(' / ')}）`])
  },
})

// the outbound modes sing-box offers by default, by their lowercase names
const MODE_NAMES: Record<string, string> = {
  rule: '规则判定',
  global: '全局代理',
  direct: '直接连接',
}

export function modeName(mode: string) {
  return MODE_NAMES[mode.toLowerCase()] ?? mode
}

export async function setMode(mode: string) {
  const { revision } = await request<{ revision: string }>('profile_list')
  await save('mode_set', { mode, revision })
}

export async function control(action: 'start' | 'stop' | 'restart' | 'reload' | 'enable' | 'takeover') {
  if (action === 'takeover') await request('core_takeover')
  const { desired_generation } = await request<{ desired_generation: number }>('apply_status')
  await save('service_control', {
    action: action === 'enable' || action === 'takeover' ? 'start' : action,
    desired_generation,
  })
}

// the sing-box release tested with Hako for this router
type CoreLatest = { version?: string; arch?: string; size?: number; free_space?: number; error?: string }

export function coreLatest(signal?: AbortSignal) {
  return request<CoreLatest>('core_latest', {}, { signal })
}

// installs sing-box in the background from GitHub or the uploaded package
export async function coreInstall(file?: File) {
  const source = file ? 'upload' : 'github'
  let upload_id: string | undefined
  if (file) {
    upload_id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
    await upload('/tmp/run/hako/uploads/' + upload_id + '.apk', file)
  }
  const { task_id } = await request<{ task_id: string }>('core_install', { source, upload_id })
  return task_id
}

export async function coreInstallStatus(task_id: string, signal?: AbortSignal) {
  const { state, log } = await taskStatus(task_id, signal)
  return { running: !finished(state), success: state === 'succeeded', log }
}

// the WAN, the connections of sing-box and the bytes it moved since it
// started, read every few seconds for the activity page
export type Overview = {
  network: { interface: string; proto: string; device?: string; address?: string; gateway?: string | null; uptime?: number } | null
  dhcp_devices: number
  connections: { count: number; devices: number; router: number; upload_total: number; download_total: number } | null
}

export const overviewQuery = queryOptions({
  queryKey: ['hako', 'overview'],
  queryFn: ({ signal }) => request<Overview>('overview', {}, { signal }),
  refetchInterval: 2000,
})

// the latency to the gateway, to the first DNS server of the WAN, and of the
// node the default outbound uses now, in milliseconds
type Latency = {
  gateway: { address: string; ms: number | null } | null
  dns: { server: string; ms: number | null } | null
  proxy: { name: string; type: string; ms: number | null } | null
}

export const latencyQuery = queryOptions({
  queryKey: ['hako', 'latency'],
  queryFn: ({ signal }) => request<Latency>('latency', {}, { signal }),
  refetchInterval: 60_000,
  staleTime: 30_000,
})

export const externalIpQuery = queryOptions({
  queryKey: ['hako', 'external-ip'],
  queryFn: ({ signal }) => request<{ address?: string; source?: string }>('external_ip', {}, { signal }),
  staleTime: 300_000,
  refetchInterval: 300_000,
})

// the latest lines of the plugin log, newest first
export const eventsQuery = queryOptions({
  queryKey: ['hako', 'events'],
  queryFn: async ({ signal }) => (await request<{ events?: string[] }>('events', {}, { signal })).events ?? [],
  refetchInterval: 10_000,
})
