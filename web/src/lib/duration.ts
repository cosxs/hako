export const duration = /^(?:0|[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:ns|us|µs|μs|ms|s|m|h|d))+)$/

export function validMinutes(value: string) {
  return validDurationAmount(value, 'm')
}

export function validDurationAmount(value: string, unit: 's' | 'm' | 'h') {
  const ns = Number(value) * UNITS[unit] * 1e6
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) && ns >= 1 && ns < 2 ** 63
}

// Display durations in the fixed unit chosen by each form.
const UNITS: Record<string, number> = {
  ns: 1e-6, us: 1e-3, µs: 1e-3, μs: 1e-3, ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000,
}

function durationMs(value: string) {
  if (!duration.test(value) || value.startsWith('-')) return null
  let ms = 0
  for (const [, n, unit] of value.matchAll(/([\d.]+)(ns|us|µs|μs|ms|s|m|h|d)/g)) ms += Number(n) * UNITS[unit]
  return ms
}

export function durationField(value: string | string[] | undefined, unit: 's' | 'm' | 'h') {
  const ms = durationMs(typeof value === 'string' ? value : '')
  return ms && Number.isFinite(ms)
    ? (ms / UNITS[unit]).toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 15 }) : ''
}

export function validHours(input: string) {
  const hours = input.trim()
  return !hours || (/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(hours) && Number.isFinite(Number(hours)) && Number(hours) > 0)
}

export function hoursOption(input: string, previous?: string) {
  const hours = input.trim()
  if (!hours) return undefined
  // A duration such as 1s has no exact decimal representation in hours.
  if (previous && hours === durationField(previous, 'h')) return previous
  if (!validHours(hours)) throw new Error('请填写大于 0 的小时数')
  return `${hours}h`
}
