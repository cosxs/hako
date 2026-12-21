import { durationField } from '@/lib/outbounds'

const DEFAULT_TIMEOUT = 300
const DEFAULT_BEHAVIOR = 'endpoint_independent'
export const UDP_NAT_BEHAVIORS = {
  [DEFAULT_BEHAVIOR]: DEFAULT_BEHAVIOR,
  address_dependent: 'address_dependent',
  address_and_port_dependent: 'address_and_port_dependent',
}

// Keep duration units out of the editor. Imported profiles can use 5m,
// compound durations or the older integer-second form.
export function udpNatValues(section?: Record<string, string | string[]> | null) {
  const text = (key: string) => String(section?.[key] ?? '').trim()
  const timeout = text('udp_timeout')
  const max = text('udp_nat_max')
  return {
    udp_timeout: !timeout || /^0+(?:s|m|h|ms)?$/.test(timeout) ? String(DEFAULT_TIMEOUT) : durationField(timeout, 's') || timeout,
    udp_mapping: text('udp_mapping') || DEFAULT_BEHAVIOR,
    udp_filtering: text('udp_filtering') || DEFAULT_BEHAVIOR,
    udp_nat_max: Number(max) === 0 ? '' : max,
  }
}

export type UdpNatValues = ReturnType<typeof udpNatValues>

export function udpNatErrors(value: UdpNatValues) {
  const errors: Record<string, string> = {}
  const timeout = value.udp_timeout.trim()
  if (timeout && (!/^(?:\d+(?:\.\d{1,9})?|\.\d{1,9})$/.test(timeout) || Number(timeout) <= 0 || Number(timeout) * 1e9 >= 2 ** 63))
    errors.udp_timeout = '请填写有效的正秒数，或留空使用默认值'
  for (const key of ['udp_mapping', 'udp_filtering'] as const)
    if (!Object.hasOwn(UDP_NAT_BEHAVIORS, value[key])) errors[key] = '请选择有效的 UDP NAT 行为'
  const max = value.udp_nat_max.trim()
  if (max && (!/^\d+$/.test(max) || Number(max) > 0xffffffff))
    errors.udp_nat_max = '请填写 0 到 4294967295 之间的整数，或留空'
  return errors
}

// Empty options remove previous overrides when the user restores defaults.
export function udpNatOptions(value: UdpNatValues, previous?: UdpNatValues) {
  const timeout = value.udp_timeout.trim()
  const max = value.udp_nat_max.trim()
  const options = {
    udp_timeout: !timeout || Number(timeout) === DEFAULT_TIMEOUT ? '' : `${timeout}s`,
    udp_mapping: value.udp_mapping === DEFAULT_BEHAVIOR ? '' : value.udp_mapping,
    udp_filtering: value.udp_filtering === DEFAULT_BEHAVIOR ? '' : value.udp_filtering,
    udp_nat_max: Number(max) === 0 ? '' : max.replace(/^0+/, ''),
  }
  // Preserve native units and explicitly configured defaults on other tabs.
  if (!previous) return options
  return Object.fromEntries((Object.keys(options) as (keyof UdpNatValues)[])
    .filter(key => value[key] !== previous[key])
    .map(key => [key, options[key]]))
}
