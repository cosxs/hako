export const duration = /^(?:0|[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:ns|us|µs|μs|ms|s|m|h|d))+)$/

export function validMinutes(value: string) {
  const ns = Number(value) * 60e9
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
