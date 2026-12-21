import { addressSummary, DNS_SERVER_MAPS, validAddress } from '@/lib/address-conditions'
import { parseRcode } from '@/lib/dns-rcode'
import { list } from '@/lib/outbounds'
import { label, type Profile } from '@/lib/policy'
import { PROTOCOLS } from '@/lib/route-actions'

// A standard rule stores all its match fields on one section. Only logical
// rules have separate route_subrule sections linked to their parent by id.

type Condition = {
  // what the value is called in a dialog; a flag has none
  label: string
  kind: 'list' | 'flag' | 'choice' | 'multiselect' | 'set' | 'text' | 'lines' | 'map' | 'rcode'
  choices?: string[]
  suggestions?: string[]
  valid?: (value: string) => boolean
}

function isHostname(value: string) {
  return /^\.?[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*\.?$/.test(value)
}

function isRegex(value: string) {
  try {
    new RegExp(value)
    return true
  } catch {
    return false
  }
}

function isCidr(value: string) {
  const [address, prefix, ...rest] = value.split('/')
  if (rest.length || (prefix != null && !/^\d{1,3}$/.test(prefix))) return false
  if (address.includes(':')) return /^[0-9A-Fa-f:.]+$/.test(address) && (prefix == null || Number(prefix) <= 128)
  const octets = address.split('.')
  return octets.length === 4 && octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255) && (prefix == null || Number(prefix) <= 32)
}

function isPort(value: string) {
  return /^\d{1,5}$/.test(value) && Number(value) <= 65535
}

function isMacAddress(value: string) {
  return /^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/.test(value)
}

function isRange(value: string) {
  const match = /^(\d*):(\d*)$/.exec(value)
  return !!match && (match[1] !== '' || match[2] !== '') && [match[1], match[2]].every((port) => port === '' || isPort(port))
}

export const CONDITIONS: Record<string, Condition> = {
  domain: { label: '域名', kind: 'list', valid: isHostname },
  domain_suffix: { label: '域名', kind: 'list', valid: isHostname },
  domain_keyword: { label: '关键字', kind: 'list' },
  domain_regex: { label: '正则', kind: 'list', valid: isRegex },
  ip_cidr: { label: '地址段', kind: 'list', valid: isCidr },
  ip_is_private: { label: '', kind: 'flag' },
  source_ip_cidr: { label: '地址段', kind: 'list', valid: isCidr },
  source_ip_is_private: { label: '', kind: 'flag' },
  source_mac_address: { label: 'MAC', kind: 'list', valid: isMacAddress },
  source_hostname: { label: '设备名', kind: 'list' },
  port: { label: '端口', kind: 'list', valid: isPort },
  port_range: { label: '端口范围', kind: 'list', valid: isRange },
  source_port: { label: '端口', kind: 'list', valid: isPort },
  source_port_range: { label: '端口范围', kind: 'list', valid: isRange },
  network: { label: '网络', kind: 'multiselect', choices: ['tcp', 'udp', 'icmp'] },
  protocol: { label: '协议', kind: 'list', valid: (value) => PROTOCOLS.includes(value) },
  // SSH client names are free-form and can contain spaces.
  client: { label: '客户端', kind: 'lines', suggestions: ['chromium', 'safari', 'firefox', 'quic-go', 'unknown'] },
  ip_version: { label: '版本', kind: 'choice', choices: ['4', '6'] },
  interface_address: { label: '接口', kind: 'map' },
  default_interface_address: { label: '地址段', kind: 'list', valid: validAddress },
  inbound: { label: '入站', kind: 'list' },
  auth_user: { label: '用户', kind: 'list' },
  clash_mode: { label: '模式', kind: 'text' },
  // rule sets by section name, chosen from those there
  rule_set: { label: '规则集', kind: 'set' },
  query_type: { label: '查询类型', kind: 'list', valid: (v) => /^[A-Z][A-Z0-9-]*$/.test(v) || isPort(v) },
  query_client_subnet: { label: '客户端子网', kind: 'list', valid: isCidr },
  query_dnssec: { label: '', kind: 'flag' },
  preferred_by: { label: 'DNS 服务器', kind: 'multiselect' },
  dns_server_address: { label: '地址段', kind: 'map' },
  dns_search_domain: { label: '搜索域', kind: 'map' },
  match_response: { label: '预查询响应', kind: 'choice' },
  response_rcode: { label: '响应码', kind: 'rcode', valid: (value) => parseRcode(value) !== undefined },
  ip_accept_any: { label: '', kind: 'flag' },
  response_answer: { label: '应答记录', kind: 'lines' },
  response_ns: { label: '授权记录', kind: 'lines' },
  response_extra: { label: '附加记录', kind: 'lines' },
  gateway_mac_address: { label: '网关 MAC', kind: 'list', valid: isMacAddress },
  process_name: { label: '进程名', kind: 'lines' },
  process_path: { label: '进程路径', kind: 'lines' },
  process_path_regex: { label: '进程路径正则', kind: 'lines', valid: isRegex },
  user: { label: '用户', kind: 'list' },
  user_id: { label: '用户 ID', kind: 'list', valid: (v) => /^\d+$/.test(v) && Number(v) <= 0x7fffffff },
}

export function conditionGroups(kind: 'route' | 'dns') {
  return [
    ['domain', 'domain_suffix', 'domain_keyword', 'domain_regex'],
    ['ip_cidr', 'ip_is_private'],
    ['source_ip_cidr', 'source_ip_is_private', 'source_mac_address', 'source_hostname'],
    ['port', 'port_range', 'source_port', 'source_port_range'],
    ['network', 'protocol', ...(kind === 'route' ? ['client'] : []), 'ip_version', 'inbound', 'auth_user'],
    ['interface_address', 'default_interface_address', 'gateway_mac_address'],
    ['process_name', 'process_path', 'process_path_regex', 'user', 'user_id'],
    ['rule_set', 'clash_mode'],
  ]
}

export const CONDITION_GROUPS = [...conditionGroups('route'), DNS_SERVER_MAPS]

export type ConditionOptions = Record<string, string | string[]>
export type ConditionChoices = Record<string, Record<string, string>>
export const MATCH_KEYS = CONDITION_GROUPS.flat()
const CONDITION_KEYS = Object.keys(CONDITIONS)

// a rule_set condition matching the IP CIDRs of its rule sets against the
// source address, not the destination
export const MATCH_SOURCE = 'rule_set_ip_cidr_match_source'

// Keep accepting multiple values pasted on a single line. A regex can
// contain literal commas, so only split it at a comma followed by spaces.
export function conditionValues(key: string, rows: string[]) {
  if (['text', 'lines'].includes(CONDITIONS[key]?.kind)) return rows.map((row) => row.trim()).filter(Boolean)
  if (CONDITIONS[key]?.kind !== 'list') return rows
  const values = rows
    .flatMap((row) => row.split(key === 'domain_regex' ? /,\s+/ : /[\s,]+/))
    .map((value) => value.trim())
    .filter(Boolean)
  return key === 'query_type' ? values.map((v) => v.toUpperCase()) : values
}

export function validValues(key: string, values: string[]) {
  const condition = CONDITIONS[key]
  if (!condition) return false
  if (condition.kind === 'flag') return true
  const choices = condition.choices
  if (choices) return values.length > 0 && values.every((value) => choices.includes(value))
  return values.length > 0 && values.every((value) => !condition.valid || condition.valid(value))
}

export function conditionKeys(section: Record<string, unknown>) {
  return CONDITION_KEYS.filter((key) => {
    if (CONDITIONS[key].kind === 'flag') return ['1', 'true', 'yes', 'on'].includes(String(section[key]))
    return list(section[key] as string | string[] | undefined).some((value) => value !== '')
  })
}

// Keep the original UCI representation until an individual field is edited.
// The source-address modifier always travels with its rule_set row.
export function standardConditions(section: ConditionOptions): ConditionOptions[] {
  return conditionKeys(section).filter((key) => MATCH_KEYS.includes(key)).map((key) => {
    const row: ConditionOptions = { [key]: section[key] }
    if (key === 'rule_set' && section[MATCH_SOURCE]) row[MATCH_SOURCE] = section[MATCH_SOURCE]
    return row
  })
}

// Repeated fields belong in one row on a standard rule. Logical subrules
// may use the same field independently, e.g. two inverted suffix matches.
export function availableConditionGroups(groups: string[][], rows: ConditionOptions[], editing: number) {
  const used = new Set(rows.flatMap((row, index) => index === editing ? [] : conditionKeys(row)))
  return groups.map((group) => group.filter((key) => !used.has(key))).filter((group) => group.length)
}

// Keep the individual values intact while editing, including empty rows.
export function conditionRows(profile: Profile, key: string, options: Record<string, unknown>) {
  const values = list(options[key] as string | string[] | undefined)
  if (key === 'rule_set') return values.map((ref) => findRuleSet(profile, ref)?.['.name'] ?? ref)
  if (CONDITIONS[key]?.kind === 'flag') return []
  if (CONDITIONS[key]?.kind === 'choice') return values.slice(0, 1)
  return values
}

export function validCondition(profile: Profile, key: string, rows: string[]) {
  const values = conditionValues(key, rows)
  if (key === 'rule_set') return values.length > 0 && values.every((ref) => findRuleSet(profile, ref))
  return validValues(key, values)
}

// the value a type starts with when chosen
export function initialValue(key: string, choices?: ConditionChoices): string[] {
  if (CONDITIONS[key]?.kind === 'rcode') return ['NOERROR']
  const first = choices?.[key] ? Object.keys(choices[key])[0] : CONDITIONS[key]?.choices?.[0]
  return first ? [first] : []
}

export function ruleSets(profile: Profile) {
  return profile.sections.filter((section) => section['.type'] === 'rule_set')
}

export function findRuleSet(profile: Profile, ref: string) {
  const sets = ruleSets(profile)
  return sets.find((section) => section['.name'] === ref) ?? sets.find((section) => section.tag === ref)
}

function valuesText(profile: Profile, key: string, section: Record<string, unknown>) {
  if (CONDITIONS[key]?.kind === 'map') return addressSummary(section[key])
  if (CONDITIONS[key]?.kind === 'flag') return 'true'
  const values = list(section[key] as string | string[] | undefined)
  return (
    key === 'rule_set'
      ? values.map((ref) => {
          const set = findRuleSet(profile, ref)
          return set ? label(set) : ref
        })
      : values
  ).join(', ')
}

// A flat condition as shown in the editor or the rule list.
export function conditionText(profile: Profile, options: Record<string, unknown>) {
  const not = options.invert === '1' ? 'not ' : ''
  const keys = conditionKeys(options)
  if (keys.length === 1) return { type: `${not}${keys[0]}`, value: valuesText(profile, keys[0], options) }
  if (!keys.length) return { type: `${not}全部匹配`, value: '' }
  return { type: `${not}${keys.length} 项条件`, value: keys.map((key) => `${key} ${valuesText(profile, key, options)}`).join(' · ') }
}

export function conditionOptions(profile: Profile, key: string, values: string[]): ConditionOptions {
  const kind = CONDITIONS[key].kind
  if (kind === 'flag') return { [key]: '1' }
  if (kind === 'choice' || kind === 'text' || kind === 'map' || kind === 'rcode') return { [key]: values[0] }
  if (key === 'rule_set') return { [key]: values.map((ref) => findRuleSet(profile, ref)?.['.name'] ?? ref) }
  return { [key]: values }
}
