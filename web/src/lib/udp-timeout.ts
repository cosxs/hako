import { durationField } from '@/lib/duration'

const DEFAULT_SECONDS = 300

export function udpTimeoutSeconds(value?: string) {
  return durationField(value, 's') || String(DEFAULT_SECONDS)
}

export function udpTimeoutError(input: string) {
  const timeout = input.trim()
  if (timeout && (!/^(?:\d+(?:\.\d{1,9})?|\.\d{1,9})$/.test(timeout) || Number(timeout) <= 0 || Number(timeout) * 1e9 >= 2 ** 63))
    return '请填写有效的正秒数，或留空使用默认值'
}

export function udpTimeoutOption(input: string) {
  const timeout = input.trim()
  return !timeout || Number(timeout) === DEFAULT_SECONDS ? undefined : `${timeout}s`
}
