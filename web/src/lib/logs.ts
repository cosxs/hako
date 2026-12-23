import { queryOptions } from '@tanstack/react-query'

import { readSettings, writeSettings } from '@/lib/config'
import { call } from '@/lib/ubus'

// the logs of today, app.log of Hako and core.log of sing-box, through
// luci.hako, and how long the dated logs of the days before are kept

export type LogName = 'app' | 'core'

// what was written to a log from an offset on, the last 256 KiB at most; a
// log smaller than the offset was rotated or emptied, and is read from its
// start
export function readLog(name: LogName, offset: number) {
  return call<{ content?: string; size?: number; error?: string }>('luci.hako', 'log_read', { name, offset })
}

export type LogSettings = { revision: string; autoClean: boolean; retentionDays: string }

export const logSettingsQuery = queryOptions({
  queryKey: ['hako', 'log-settings'],
  queryFn: async (): Promise<LogSettings> => {
    const { logs, revision } = await readSettings()
    return {
      revision,
      autoClean: logs?.auto_clean !== '0',
      retentionDays: typeof logs?.retention_days === 'string' ? logs.retention_days : '7',
    }
  },
})

export function validDays(input: string) {
  return /^\d+$/.test(input.trim()) && Number(input) >= 1 && Number(input) <= 365
}

export async function saveLogSettings(values: LogSettings) {
  await writeSettings({ logs: {
    auto_clean: values.autoClean ? '1' : '0', retention_days: values.retentionDays.trim(),
  } }, values.revision)
}
