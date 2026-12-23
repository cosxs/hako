import { queryOptions } from '@tanstack/react-query'

import { request } from '@/api/client'
import { settingsQuery, writeSettings, type SettingsSnapshot } from '@/api/config'

export type LogName = 'app' | 'core'
type LogChunk = { content: string; size: number }
const limit = 256 * 1024
const encoder = new TextEncoder()

export function appendLog(previous: LogChunk | undefined, chunk: LogChunk): LogChunk {
  const { content, size } = chunk
  if (!Number.isSafeInteger(size) || size < 0 || typeof content !== 'string') throw new Error('日志响应不完整')
  if (previous && size === previous.size && !content) return previous
  const delta = size - (previous?.size ?? 0)
  const fresh = !previous || delta < 0 || delta > limit || encoder.encode(content).length !== delta
  const text = fresh ? content : previous.content + content
  const raw = encoder.encode(text)
  if (raw.length <= limit) return { size, content: text }
  const start = raw.length - limit
  const line = raw.indexOf(10, start)
  let offset = line < 0 ? start : line + 1
  while (offset < raw.length && (raw[offset] & 0xc0) === 0x80) offset++
  return { size, content: new TextDecoder().decode(raw.subarray(offset)) }
}

// The API cursor counts file bytes, independently of the bounded display
// buffer. Clearing the screen retains the cursor. Rotation resets it.
export function logQuery(name: LogName) {
  const queryKey = ['hako', 'log', name] as const
  return queryOptions({
    queryKey,
    queryFn: async ({ client, signal }): Promise<LogChunk> => {
      const previous = client.getQueryData<LogChunk>(queryKey)
      const chunk = await request<LogChunk>('log_read', { name, offset: previous?.size ?? 0 }, { signal })
      return appendLog(previous, chunk)
    },
    refetchInterval: 3000,
    gcTime: 0,
  })
}

export type LogSettings = { base: SettingsSnapshot; autoClean: boolean; retentionDays: string }

export const logSettingsQuery = {
  ...settingsQuery,
  select: (base: SettingsSnapshot): LogSettings => {
    const { logs } = base.settings
    return {
      base,
      autoClean: logs?.auto_clean !== '0',
      retentionDays: typeof logs?.retention_days === 'string' ? logs.retention_days : '7',
    }
  },
}

export function validDays(input: string) {
  return /^\d+$/.test(input.trim()) && Number(input) >= 1 && Number(input) <= 365
}

export function saveLogSettings(values: LogSettings, initial: LogSettings) {
  return writeSettings({ logs: {
    ...(values.autoClean !== initial.autoClean && { auto_clean: values.autoClean ? '1' : '0' }),
    ...(values.retentionDays.trim() !== initial.retentionDays && { retention_days: values.retentionDays.trim() }),
  } }, values.base)
}
