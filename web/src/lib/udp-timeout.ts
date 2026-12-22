import { durationField } from '@/lib/duration'

const DEFAULT_SECONDS = 300

// TUN and TProxy display seconds, including for imported compound durations
// and older profiles that stored an integer instead of a duration.
export function udpTimeoutSeconds(value?: string | number) {
  const timeout = String(value ?? '').trim()
  if (!timeout || /^0+(?:s|m|h|ms)?$/.test(timeout)) return String(DEFAULT_SECONDS)
  return durationField(timeout, 's') || timeout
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
