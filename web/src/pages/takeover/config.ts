import { applyNativeEdits, nativePatch, newId } from '@/lib/config'
import type { Profile } from '@/lib/policy'
import { editableInbound, inboundLabel, type Device, type Inbound } from '@/lib/takeover'
import { listenerErrors, listenerOptions, listenerValues, usesDefaultDns, type ListenerErrors, type ListenerType, type ListenerValues } from '@/pages/takeover/listeners/config'
import { tunErrors, tunOptions, tunValues, type TunValues, type TunErrors } from '@/pages/takeover/tun/config'
import type { InboundOptions } from '@/sing-box/inbound'

export type InboundValues = TunValues | ListenerValues
export type InboundErrors = TunErrors & ListenerErrors

export function inboundValues(device: Device, section: Inbound | null, create: ListenerType = 'mixed'): InboundValues {
  if (!section) return listenerValues(device, null, create)
  const type = section.value.type
  if (type === 'tun') return tunValues(section)
  if (type === 'mixed' || type === 'tproxy') return listenerValues(device, section, type)
  throw new Error('该入站由 Hako 管理')
}

export function inboundErrors(device: Device, section: Inbound | null, value: InboundValues, profile?: Profile): InboundErrors {
  if (value.type === 'tun') return tunErrors(value)
  const errors = listenerErrors(device, section, value)
  if (profile?.endpointRefs.some(ep => ep.value.tag === value.tag.trim())) errors.tag = '入站标签已被端点使用'
  return errors
}

function validateInbound(device: Device, section: Inbound | null, values: InboundValues) {
  const error = Object.values(inboundErrors(device, section, values))[0]
  if (error) throw new Error(typeof error === 'string' ? error : Object.values(error)[0])
}

export function validateActivation(device: Device, section: Inbound) {
  validateInbound(device, section, inboundValues(device, section))
  // A listener can be started on 1053 while TUN is off. Check the reverse
  // transition before enabling automatic DNS redirection again.
  if (section.value.type !== 'tun') return
  const items = device.items.map(item => item.id === section.id
    ? { ...item, extra: { ...item.extra, enabled: true } } : item)
  if (!usesDefaultDns({ ...device, items })) return
  const occupied = items.find(s => s.extra.enabled && !s.value.netns && s.value.listen_port === 1053)
  if (occupied) throw new Error('TUN 的 DNS 监听端口与 ' + inboundLabel(occupied) + ' 冲突')
}

// Compare only the editor's projections. Empty lists clear the property.
// New listeners omit false defaults. Existing Mixed switches can explicitly
// turn true into false without touching the remaining native fields.
function editableOptions(draft: InboundValues, creating = false): Partial<InboundOptions> {
  const options = draft.type === 'tun' ? tunOptions(draft) : listenerOptions(draft)
  return Object.fromEntries(Object.entries(options).filter(([, value]) =>
    !(Array.isArray(value) && !value.length) && !(creating && value === false),
  ))
}

export async function saveInbound(device: Device, section: Inbound | null, values: InboundValues) {
  if (section && !editableInbound(section)) throw new Error('该入站由 Hako 管理')
  if (section && section.value.type !== values.type) throw new Error('入站类型已变化，请刷新')
  validateInbound(device, section, values)
  const after = editableOptions(values, !section)
  if (!section) {
    if (values.type !== 'mixed' && values.type !== 'tproxy') throw new Error('请编辑内置 TUN')
    return applyNativeEdits<'inbound', InboundOptions>(device.revision, [{
      action: 'add', kind: 'inbound', id: newId(values.type),
      value: { ...after, type: values.type }, extra: { enabled: false },
    }])
  }
  const before = editableOptions(inboundValues(device, section))
  const { value, unset } = nativePatch<InboundOptions>(before, after)
  if (!Object.keys(value).length && !unset.length) return
  return applyNativeEdits<'inbound', InboundOptions>(device.revision, [{
    action: 'set', kind: 'inbound', id: section.id, value, unset,
  }])
}

export async function deleteInbound(device: Device, section: Inbound) {
  if (!editableInbound(section) || section.value.type === 'tun') throw new Error('内置入站不可删除')
  return applyNativeEdits<'inbound', InboundOptions>(device.revision, [{
    action: 'delete', kind: 'inbound', id: section.id,
  }])
}
