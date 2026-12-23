import type { ClientOptions } from '@/lib/client-fields'
import { first, singletonEdit, text } from '@/lib/config'
import { applyEdits } from '@/api/config'
import { dialValues } from '@/lib/dial'
import { durationField } from '@/lib/duration'
import type { Profile } from '@/lib/profile'
import type { ConfigValues } from '@/sing-box/config'

export type NtpValues = {
  enabled: boolean
  server: string
  server_port: string
  interval: string
  dial: ClientOptions
}

export function ntpValues(profile: Profile): NtpValues {
  const ntp = first(profile, 'ntp')?.value
  return {
    enabled: ntp?.enabled ?? false,
    server: ntp?.server || 'time.apple.com',
    server_port: text(ntp?.server_port) || '123',
    interval: durationField(ntp?.interval, 'm') || '30',
    dial: dialValues(ntp),
  }
}

function ntpOptions(values: NtpValues): ConfigValues['ntp'] {
  const minutes = values.interval.trim()
  return {
    ...values.dial,
    enabled: values.enabled,
    server: values.server.trim() || undefined,
    server_port: Number(values.server_port) || undefined,
    interval: minutes ? `${minutes}m` : undefined,
  }
}

export function saveNtp(profile: Profile, values: NtpValues) {
  return applyEdits(profile, singletonEdit(profile, 'ntp', ntpOptions(ntpValues(profile)), ntpOptions(values)))
}
