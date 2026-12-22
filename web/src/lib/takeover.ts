import { queryOptions } from '@tanstack/react-query'

import { applyNativeEdits, list, readNative, type ConfigItem, type NativeSnapshot } from '@/lib/config'
import type { InboundOptions } from '@/sing-box/inbound'

// The device owns its inbounds. Only TUN manages transparent routing.
export type Inbound = ConfigItem<'inbound', InboundOptions>
export type Device = NativeSnapshot<Inbound>

export const readInbounds = () => readNative<'inbound', InboundOptions>('inbound')

export const deviceQuery = queryOptions({
  queryKey: ['hako', 'device'],
  queryFn: readInbounds,
})

export function inboundLabel(item: Inbound) {
  return item.value.tag || item.id
}

export function editableInbound(item: Inbound) {
  const type = item.value.type
  if (item.extra.hidden) return false
  if (type === 'tun') return item.id === 'tun'
  return !item.extra.builtin && (type === 'mixed' || type === 'tproxy')
}

export function inboundGroups(device: Device) {
  const builtin = device.items.filter(s => s.value.type === 'tun' && s.id === 'tun')
  return { builtin, custom: device.items.filter(s => !builtin.includes(s)) }
}

export function primaryMixed(device: Device) {
  const mixed = device.items.filter(s => s.value.type === 'mixed' && editableInbound(s))
  return mixed.length === 1 ? mixed[0] : undefined
}

export const inboundEnabled = (item: Inbound) => item.extra.enabled

// sing-tun skips its output hooks if the interface selection leaves out lo.
export function routerExcluded(device: Device) {
  const tun = device.items.find(item => item.id === 'tun' && item.value.type === 'tun')
  if (!tun?.extra.enabled || !tun.value.auto_route) return true
  const included = list(tun.value.include_interface)
  return (included.length > 0 && !included.includes('lo')) || list(tun.value.exclude_interface).includes('lo')
}

export async function setInboundEnabled(device: Device, section: Inbound, on: boolean) {
  if (!editableInbound(section)) throw new Error('该入站由 Hako 管理')
  return applyNativeEdits<'inbound', InboundOptions>(device.revision, [{
    action: 'set', kind: 'inbound', id: section.id, extra: { enabled: on },
  }])
}
