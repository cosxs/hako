import { applyEdits, first, singletonEdit } from '@/lib/config'
import type { Profile } from '@/lib/policy'

export const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'panic']

export type LogValues = { disabled: boolean; level: string; timestamp: boolean }

export function logValues(profile: Profile): LogValues {
  const log = first(profile, 'log')?.value
  return { disabled: log?.disabled ?? false, level: log?.level || 'warn', timestamp: log?.timestamp ?? true }
}

export function saveLog(profile: Profile, values: LogValues) {
  return applyEdits(profile, singletonEdit(profile, 'log', logValues(profile), values))
}
