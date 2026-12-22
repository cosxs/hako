import { isObject, validateDurations, type ClientOptions, type OptionErrors } from '@/lib/client-fields'

export type TlsGroups = {
  connection?: boolean
  certificate?: boolean
  clientCertificate?: boolean
  ech?: boolean
  utls?: boolean
  reality?: boolean
}

export const QUIC_TLS_GROUPS = { utls: false, reality: false } as const
export const DEFAULT_FINGERPRINT = 'chrome'

export function realityEnabled(tls: ClientOptions) {
  return isObject(tls.reality) && tls.reality.enabled === true
}

// Visibility is a form concern. Always retain the user's native TLS options.
export function tlsOptions(options: ClientOptions) {
  const next = { ...options }
  for (const key of ['alpn', 'cipher_suites', 'curve_preferences', 'certificate_sha256', 'certificate_public_key_sha256']) {
    const value = next[key]
    if (!Array.isArray(value)) continue
    const items = value.map(v => typeof v === 'string' ? v.trim() : v).filter(v => v !== '')
    if (items.length) next[key] = items
    else delete next[key]
  }
  if (realityEnabled(next) || (isObject(next.utls) && next.utls.enabled === true)) {
    // Reality requires uTLS. Derive it without changing the manual switch.
    const utls = isObject(next.utls) ? next.utls : {}
    next.utls = { ...utls, enabled: true, fingerprint: utls.fingerprint || DEFAULT_FINGERPRINT }
  }
  return Object.keys(next).length ? next : undefined
}

export function tlsErrors(options: ClientOptions, groups: TlsGroups = {}): OptionErrors {
  const errors: OptionErrors = {}
  validateDurations(options, ['handshake_timeout'], errors)
  if (groups.connection !== false) validateDurations(options, ['fragment_fallback_delay'], errors)
  if (groups.reality !== false && isObject(options.reality) && options.reality.enabled === true &&
      !String(options.reality.public_key ?? '').trim()) errors['reality.public_key'] = '请填写 Reality 公钥'
  if (options.min_version && options.max_version && Number(options.max_version) < Number(options.min_version)) {
    errors.max_version = '最高版本不能低于最低版本'
  }
  return errors
}
