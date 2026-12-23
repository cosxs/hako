import { headerOptions, headerRows, transportKeys, transportOptions, type ClientOptions } from '@/lib/client-fields'
import { addItem, editItem, first, itemsOf, sameValue, type Item } from '@/lib/config'
import { applyEdits } from '@/api/config'
import { dialValues } from '@/lib/dial'
import { label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { QUIC_TLS_GROUPS, tlsOptions } from '@/lib/tls'
import type { ConfigValues } from '@/sing-box/config'

export const HTTP_VERSIONS = { '1': 'HTTP/1.1', '2': 'HTTP/2', '3': 'HTTP/3' }

export function httpClientTlsGroups(version: string) {
  return version === '3' ? QUIC_TLS_GROUPS : undefined
}

export type HttpClientValues = {
  tag: string
  version: string
  noFallback: boolean
  headers: string[]
  transport: ClientOptions
  tls: ClientOptions
  dial: ClientOptions
}

export function httpClientValues(item: Item<'http_client'> | null): HttpClientValues {
  const c = item?.value
  const transport: ClientOptions = {}
  for (const key of transportKeys('3')) if (c?.[key] != null) transport[key] = c[key]
  return {
    tag: c?.tag ?? '',
    version: String(c?.version ?? 2),
    noFallback: !!c?.disable_version_fallback,
    headers: headerRows(c?.headers),
    transport,
    tls: { ...c?.tls },
    dial: dialValues(c),
  }
}

function httpClientOptions(v: HttpClientValues): ConfigValues['http_client'] {
  return {
    ...v.dial,
    tag: v.tag.trim(),
    version: Number(v.version),
    disable_version_fallback: v.noFallback || undefined,
    headers: headerOptions(v.headers),
    tls: tlsOptions(v.tls),
    ...transportOptions(v.transport, v.version),
  }
}

export function saveHttpClient(profile: Profile, item: Item<'http_client'> | null, v: HttpClientValues) {
  const next = httpClientOptions(v)
  // The default switch alone is not a TLS override. Keep other options even when it is off.
  if (sameValue(next.tls, { enabled: false })) delete next.tls
  if (!item) return applyEdits(profile, addItem('http_client', next))
  const before = httpClientOptions(httpClientValues(item))
  if (sameValue(item.value.tls, {})) before.tls = {}
  return applyEdits(profile, editItem(item, before, next))
}

export function httpClientUsers(profile: Profile, client: Item<'http_client'>) {
  const tag = label(client)
  const users: string[] = []
  if (first(profile, 'route')?.value.default_http_client === tag) users.push('路由：默认 HTTP 客户端')
  for (const item of itemsOf(profile, 'rule_set'))
    if (item.value.http_client === tag) users.push(`规则集 ${label(item)}：下载方式`)
  for (const item of profile.outbounds)
    if (item.value.realm?.http_client === tag) users.push(`节点 ${label(item)}：Realm`)
  for (const item of itemsOf(profile, 'service'))
    if (item.value.dashboard?.http_client === tag) users.push(`API ${label(item)}：面板下载`)
  return users
}
