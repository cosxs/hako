import { udpTimeoutError, udpTimeoutOption, udpTimeoutSeconds } from '@/lib/udp-timeout'
import type { UdpNatOptions } from '@/sing-box/shared/udp-nat'

const DEFAULT_BEHAVIOR = 'endpoint_independent'
export const UDP_NAT_BEHAVIORS = {
  [DEFAULT_BEHAVIOR]: DEFAULT_BEHAVIOR,
  address_dependent: 'address_dependent',
  address_and_port_dependent: 'address_and_port_dependent',
}

// Only TUN owns its timeout here. TProxy edits it through the listener.
export function udpNatValues(section?: UdpNatOptions & { type: string }) {
  const text = (key: keyof UdpNatOptions) => String(section?.[key] ?? '').trim()
  const max = text('udp_nat_max')
  return {
    ...(section?.type === 'tun' && { udp_timeout: udpTimeoutSeconds(section.udp_timeout) }),
    udp_mapping: text('udp_mapping') || DEFAULT_BEHAVIOR,
    udp_filtering: text('udp_filtering') || DEFAULT_BEHAVIOR,
    udp_nat_max: Number(max) === 0 ? '' : max,
  }
}

export type UdpNatValues = ReturnType<typeof udpNatValues>

export function udpNatErrors(value: UdpNatValues) {
  const errors: Record<string, string> = {}
  const timeoutError = value.udp_timeout == null ? undefined : udpTimeoutError(value.udp_timeout)
  if (timeoutError) errors.udp_timeout = timeoutError
  for (const key of ['udp_mapping', 'udp_filtering'] as const)
    if (!Object.hasOwn(UDP_NAT_BEHAVIORS, value[key])) errors[key] = '请选择有效的 UDP NAT 行为'
  const max = value.udp_nat_max.trim()
  if (max && (!/^\d+$/.test(max) || Number(max) > 0xffffffff))
    errors.udp_nat_max = '请填写 0 到 4294967295 之间的整数，或留空'
  return errors
}

// Omitting an override restores the core default.
export function udpNatOptions(value: UdpNatValues): UdpNatOptions {
  const max = value.udp_nat_max.trim()
  return {
    ...(value.udp_timeout != null && { udp_timeout: udpTimeoutOption(value.udp_timeout) }),
    udp_mapping: value.udp_mapping === DEFAULT_BEHAVIOR ? undefined : value.udp_mapping,
    udp_filtering: value.udp_filtering === DEFAULT_BEHAVIOR ? undefined : value.udp_filtering,
    udp_nat_max: Number(max) || undefined,
  }
}
