import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'

// Exercise the same TypeScript modules Vite serves, without a second test
// bundler or a connection to a router. Node 24 can load erasable TS directly.
registerHooks({
  resolve(name, context, next) {
    return next(name.startsWith('@/') ? new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href : name, context)
  },
})
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => 'test-session' } })

const config = await import('@/lib/config')
const policy = await import('@/lib/policy')
const core = await import('@/lib/core')
const dns = await import('@/lib/dns')
const clients = await import('@/lib/http-clients')
const rules = await import('@/lib/rules')
const sets = await import('@/lib/rule-sets')
const dnsRules = await import('@/lib/dns-rule-data')
const conditions = await import('@/lib/conditions')
const groups = await import('@/lib/group-fields')
const nodes = await import('@/lib/node-fields')
const { nodeInput, nodePatch } = await import('@/lib/node-draft')
const device = await import('@/lib/takeover')
const fixture = JSON.parse(readFileSync(new URL('../../tests/cases/node-options/expected.json', import.meta.url)))
const testNodes = fixture.outbounds.filter(v => Object.hasOwn(policy.NODE_PROTOCOLS, v.type))

const item = (kind, id, value, extra = {}) => ({ kind, id, value, extra: { enabled: true, ...extra } })
const source = (...items) => policy.profileFrom({ name: 'test', revision: 'test-revision', items })
const writes = []
globalThis.fetch = async (url, options) => {
  const [session, object, method, payload] = JSON.parse(options.body).params
  assert.equal(url, '/ubus')
  assert.equal(session, 'test-session')
  assert.equal(object, 'luci.hako')
  assert.equal(method, 'config_write')
  assert.equal(payload.action, 'native')
  const data = JSON.parse(payload.data)
  assert.equal(data.revision, 'test-revision')
  writes.push(data.ops)
  return Response.json({ result: [0, { result: true }] })
}
async function submitted(write) {
  const before = writes.length
  await write()
  assert.equal(writes.length, before + 1)
  return writes.at(-1)
}

test('all node editors preserve the source and emit just the changed native key', async () => {
  assert.deepEqual(new Set(testNodes.map(n => n.type)), new Set(Object.keys(policy.NODE_PROTOCOLS)))
  for (const value of testNodes) {
    const original = structuredClone(value)
    const node = item('outbound', 'node', value)
    const draft = nodes.nodeValues(node)
    assert.deepEqual(nodes.nodeErrors(draft, []), {}, value.tag)
    const profile = source(node)
    const count = writes.length
    await nodes.saveNode(profile, node, false, draft)
    assert.equal(writes.length, count, value.tag)
    draft.tag += ' 2'
    const [op] = await submitted(() => nodes.saveNode(profile, node, false, draft))
    assert.deepEqual(op.value, { tag: draft.tag }, value.tag)
    assert.deepEqual(op.unset, [], value.tag)
    const [copy] = await submitted(() => nodes.saveNode(profile, node, true, draft))
    assert.deepEqual(copy.value, { ...original, tag: draft.tag }, value.tag)
    assert.deepEqual(value, original, value.tag)
  }
})

test('native node options keep nested values, flags and numeric types separate', async () => {
  const ws = testNodes.find(node => node.transport?.type === 'ws')
  const node = item('outbound', 'vless', {
    ...ws, packet_encoding: '', future_option: 'keep',
    tls: { ...ws.tls, new_tls_key: 9 },
    transport: { ...ws.transport, path: '/original', new_transport_key: true },
  })
  const draft = nodes.nodeValues(node)
  assert.equal(draft.packet_encoding, 'disabled')
  const path = nodes.NODE_FIELDS.find(field => field.key === 'transport_path')
  assert.equal(nodeInput(draft, path), '/original')
  Object.assign(draft, nodePatch(draft, path, '/new'))
  draft.tls = { ...draft.tls, server_name: 'new.example' }
  draft.server_port = '1234'
  const [op] = await submitted(() => nodes.saveNode(source(node), node, false, draft))
  assert.deepEqual(op.value, {
    server_port: 1234, transport: { ...node.value.transport, path: '/new' },
    tls: { ...node.value.tls, server_name: 'new.example' },
  })
  assert.equal(node.value.transport.path, '/original')
  const socks = nodes.switchProtocol(draft, 'socks', '1080')
  const [switched] = await submitted(() => nodes.saveNode(source(node), node, false, socks))
  assert.equal(switched.value.type, 'socks')
  assert.equal(switched.value.version, '5')
  for (const key of ['tls', 'transport', 'packet_encoding', 'uuid', 'multiplex']) assert(switched.unset.includes(key))
  const hy = nodes.nodeValues(item('outbound', 'h', testNodes.find(v => v.realm)))
  assert.equal(nodes.nodeOptions(hy).server, undefined)
  assert.equal(nodes.nodeOptions(hy).realm.http_client, 'Realm client')
  const ss = nodes.nodeValues(item('outbound', 's', testNodes.find(v => v.type === 'shadowsocks')))
  ss.udp_over_tcp = { enabled: true, version: '2' }
  ss.multiplex = { enabled: true }
  assert.deepEqual(nodes.nodeOptions(ss).udp_over_tcp, { enabled: true, version: 2 })
  assert.equal(nodes.nodeOptions(ss).multiplex, undefined)
})

test('NTP, log, dashboard and experimental edits preserve unowned and omitted properties', async () => {
  const log = item('log', 'log', { level: 'info', output: 'untouched', timestamp: false })
  const ntp = item('ntp', 'ntp', { enabled: false, server: 'ntp.test', domain_resolver: { server: 'local', rewrite_ttl: 0 } })
  const service = item('service', 'api', { type: 'api', listen_port: 9091, tls: { enabled: false },
    dashboard: { enabled: true, other: true, http_client: 'client', update_interval: '2h' } })
  const profile = source(log, ntp, service, item('clash_api', 'clash_api', { default_mode: 'Rule', secret: 'test' }),
    item('cache_file', 'cache_file', { enabled: true, store_dns: true, buffer_size: 2048 }))
  const [a] = await submitted(() => core.saveLog(profile, { ...core.logValues(profile), disabled: true }))
  assert.deepEqual(a.value, { disabled: true })
  const [b] = await submitted(() => core.saveNtp(profile, { ...core.ntpValues(profile), server_port: '124', enabled: true }))
  assert.deepEqual(b.value, { enabled: true, server_port: 124 })
  const [c] = await submitted(() => core.saveService(profile, service, { ...core.serviceValues(service), enabled: false, dashboardInterval: '3' }))
  assert.deepEqual(c.value, { dashboard: { ...service.value.dashboard, update_interval: '3h' } })
  assert.deepEqual(c.extra, { enabled: false })
  const [d, e] = await submitted(() => core.saveExperimental(profile, {
    ...core.experimentalValues(profile), origins: ['https://example.org'], bufferSize: '1024', storeDns: false,
  }))
  assert.deepEqual(d.value, { access_control_allow_origin: ['https://example.org'] })
  assert.deepEqual(e.value, { buffer_size: 1024, store_dns: false })
})

test('DNS and HTTP edits preserve resolver objects, header multiplicity and implicit defaults', async () => {
  const base = item('dns', 'dns', { optimistic: { enabled: true, timeout: '2d', future: 1 }, disable_cache: false })
  const server = item('dns_server', 'server', { type: 'https', tag: 'D', server: '192.0.2.2', headers: { Accept: ['a','b'] },
    tls: { server_name: 'test', ech: { enabled: true } }, domain_resolver: 'local', detour: 'X' })
  const client = item('http_client', 'client', { tag: 'C', version: 3, idle_timeout: '1m', headers: { 'X-Test': ['a','b'] } })
  const profile = source(base, server, client)
  const [a] = await submitted(() => dns.saveDns(profile, { ...dns.dnsValues(profile), optimistic_timeout: '1d' }))
  assert.deepEqual(a.value, { optimistic: { ...base.value.optimistic, timeout: '1d' } })
  const [b] = await submitted(() => dns.saveDnsServer(profile, server, { ...dns.dnsServerValues(server), server_port: '8443' }))
  assert.deepEqual(b.value, { server_port: 8443 })
  const draft = clients.httpClientValues(client)
  draft.headers.push('X-Test: c:d')
  draft.transport.max_concurrent_streams = '128'
  draft.transport.stream_receive_window = '16384'
  const [c] = await submitted(() => clients.saveHttpClient(profile, client, draft))
  assert.deepEqual(c.value, { headers: { 'X-Test': ['a','b','c:d'] }, max_concurrent_streams: 128, stream_receive_window: 16384 })
})

test('rule tree, maps, list types and tagged evaluate responses are real JSON, not string fields', async () => {
  const rs = item('rule_set', 'generated-set-id', { tag: 'Sites', rules: [{ domain_suffix: 'example.org' }] })
  const local = item('dns_server', 'generated-server-id', { tag: 'LAN', type: 'local' })
  const nested = { type: 'logical', mode: 'or', rules: [
    { domain_suffix: 'example.org', port: [80, 443] },
    { type: 'logical', mode: 'and', rules: [{ rule_set: 'Sites' }, { dns_search_domain: { LAN: ['home'] } }] },
  ] }
  const profile = source(local, rs, item('outbound', 'direct', { type: 'direct', tag: 'Direct' }, { hidden: true }))
  assert.equal(sets.ruleSetType(rs), 'inline')
  const draft = rules.ruleValues(profile, null)
  draft.conditions.push(nested)
  draft.comment = 'example'
  const [op] = await submitted(() => rules.saveRule(profile, null, 'logical', draft))
  assert.equal(op.kind, 'route_rule')
  assert.deepEqual(op.value, { type: 'logical', mode: 'and', rules: [nested], outbound: 'Direct' })
  assert.deepEqual(op.extra, { comment: 'example' })
  assert.equal(conditions.conditionValue('match_response', ['true']), true)
  assert.equal(conditions.conditionValue('match_response', ['tag:true']), 'true')
  assert.equal(conditions.conditionValue('response_rcode', ['0']), 0)
  assert.deepEqual(conditions.conditionValue('query_type', ['A', '28']), ['A', 28])
  assert.deepEqual(conditions.conditionValue('port', ['80', '443']), [80, 443])
  const old = item('route_rule', 'r', { ...nested, action: 'resolve', server: 'LAN', rewrite_ttl: 0, future_field: true })
  const existing = source(...profile.items, old)
  const changed = rules.ruleValues(existing, old)
  changed.action = { action: 'reject', method: 'drop' }
  const [edit] = await submitted(() => rules.saveRule(existing, old, 'logical', changed))
  assert.deepEqual(edit.value, { action: 'reject', method: 'drop' })
  assert.deepEqual(edit.unset.sort(), ['rewrite_ttl', 'server'])
  const inline = sets.ruleSetValues(rs)
  inline.rules = [{ type: 'logical', mode: 'and', rules: [{ port: [443] }, { network: ['tcp'] }] }]
  const [patch] = await submitted(() => sets.saveRuleSet(profile, rs, inline))
  assert.deepEqual(patch.value, { rules: inline.rules })
})

test('DNS insertion precedes FakeIP and metadata changes never overwrite rule content', async () => {
  const fake = item('dns_rule', 'f', { server: 'fakeip', query_type: ['A', 'AAAA'] }, { builtin: 'fakeip' })
  const profile = source(fake)
  const [row] = dnsRules.readDnsRows(profile)
  const custom = { id: 'new', rule: { action: 'reject', query_type: ['TXT'] }, enabled: true, comment: '' }
  const [add, order] = await submitted(() => dnsRules.writeDnsRows(profile, [custom, row]))
  assert.deepEqual(order, { action: 'order', kind: 'dns_rule', ids: [add.id, 'f'] })
  assert.deepEqual(add.value, custom.rule)
  const [edit] = await submitted(() => dnsRules.writeDnsRows(profile, [{ ...row, comment: 'note' }]))
  assert.deepEqual(edit.value, {})
  assert.deepEqual(edit.extra, { comment: 'note' })
})

test('group membership uses tags and subscription settings never enter the kernel object', async () => {
  const node = item('outbound', 'node_1', { type: 'socks', tag: 'Local' })
  const profile = source(node)
  const v = groups.groupFields(null, 'Select')
  Object.assign(v, { outbounds: ['Local'], default: 'Local', hidden: true, policy_path: 'https://example.invalid/sub' })
  const [add] = await submitted(() => groups.saveGroup(profile, null, false, v))
  assert.deepEqual(add.value, { type: 'selector', tag: 'Select', outbounds: ['Local'], default: 'Local' })
  assert.equal(add.extra.hidden, true)
  assert.equal(add.extra.policy_path, v.policy_path)
  const saved = item('outbound', add.id, add.value, add.extra)
  const [edit] = await submitted(() => groups.saveGroup(source(node, saved), saved, false, { ...v, hidden: false }))
  assert.deepEqual(edit.value, {})
  assert.deepEqual(edit.extra, { hidden: false })
  const [toggle] = await submitted(() => config.applyEdits(profile, config.setExtra(node, { enabled: false })))
  assert.deepEqual(toggle, { action: 'set', kind: 'outbound', id: 'node_1', extra: { enabled: false } })
})

test('inbound sparse patches do not expand imported singletons or erase implicit defaults', async () => {
  const tun = item('inbound', 'tun', { type: 'tun', tag: 'tun-in', address: '172.19.0.1/30',
    route_address_set: 'Geo', udp_timeout: 300, auto_route: true, strict_route: false })
  const mixed = item('inbound', 'mixed_1', { type: 'mixed', tag: 'm', listen_port: 1234, users: [{ username: 'a', password: ' example ' }] })
  const tproxy = item('inbound', 'tproxy_1', { type: 'tproxy', tag: 't', listen_port: 1235, network: ['tcp', 'udp'] })
  const data = { items: [tun, mixed, tproxy], revision: 'test-revision' }
  for (const entry of data.items) {
    const draft = device.inboundValues(data, entry)
    const count = writes.length
    await device.saveInbound(data, entry, draft)
    assert.equal(writes.length, count)
    if (entry === tun) draft.tunMtu = '1432'
    else draft.listener.listen_port = '1450'
    const [edit] = await submitted(() => device.saveInbound(data, entry, draft))
    assert.deepEqual(edit.value, entry === tun ? { mtu: 1432 } : { listen_port: 1450 })
    assert.deepEqual(edit.unset, [])
  }
})

test('protocol-specific fields are included when building a new node from a populated draft', () => {
  for (const raw of testNodes) {
    // Compare the actual JSON payload, including maps with no JS prototype.
    const v = JSON.parse(JSON.stringify(nodes.nodeOptions(nodes.nodeValues(item('outbound', 'test', raw)))))
    for (const [key, original] of Object.entries(raw)) {
      if (key === 'udp_over_tcp' && original === true) {
        assert.deepEqual(v.udp_over_tcp, { enabled: true, version: 2 })
      } else if (key === 'multiplex') {
        assert.deepEqual(v.multiplex, { protocol: 'h2mux', ...original })
      } else {
        assert.deepEqual(v[key], original, raw.type + ' / ' + key)
      }
    }
  }
})

test('an absent sibling stays absent and a protocol switch uses only the new fields', async () => {
  const profile = source(item('cache_file', 'cache_file', { enabled: true, path: '/tmp/cache.db' }))
  const [cache] = await submitted(() => core.saveExperimental(profile, { ...core.experimentalValues(profile), storeDns: true }))
  assert.equal(cache.kind, 'cache_file')
  assert.deepEqual(cache.value, { store_dns: true })
  const old = item('dns_server', 'test', { type: 'https', tag: 'Remote', server: '192.0.2.123', tls: { server_name: 'dns.example' }, path: '/query' })
  const [newServer] = await submitted(() => dns.saveDnsServer(source(old), old, { ...dns.dnsServerValues(old), type: 'local' }))
  assert.deepEqual(newServer.unset.sort(), ['path', 'server', 'tls'])
  assert.deepEqual(newServer.value, { type: 'local' })
})

test('failed writes release the queue and never leak operations into a later save', async () => {
  const fetch = globalThis.fetch
  const profile = source(item('log', 'log', { level: 'warn' }))
  const write = () => core.saveLog(profile, { ...core.logValues(profile), level: 'info' })
  try {
    globalThis.fetch = async () => Response.json({ result: [0, { result: false, error: 'conflict' }] })
    const pending = write()
    await assert.rejects(write(), /正在保存/)
    await assert.rejects(pending, /conflict/)
  } finally {
    globalThis.fetch = fetch
  }
  const [op] = await submitted(write)
  assert.deepEqual(op.value, { level: 'info' })
})
