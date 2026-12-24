// Run with node --test tests/luci.test.mjs. No frontend build or browser dependencies.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { isIPv4, isIPv6 } from 'node:net'
import test from 'node:test'

const root = new URL('../package/luci/', import.meta.url)
const read = file => readFileSync(new URL(file, root), 'utf8')
const baseclass = { extend: methods => methods }

// Load each file as a LuCI module, not an ES module. No network or router state.
function modules(send = () => { throw new Error('Unexpected RPC') }) {
  const rpc = {
    declare: ({ method, params = [] }) => (...values) =>
      send(method, Array.isArray(params) ? Object.fromEntries(params.map((key, i) => [key, values[i]])) : values[0]),
  }
  const validation = {
    parseIPv4: s => isIPv4(s) ? s.split('.') : null,
    parseIPv6: s => isIPv6(s) ? [new URL('http://[' + s + ']').hostname] : null,
  }
  const loader = { rpc, validation, baseclass, view: baseclass, ui: {}, form: {}, dom: {}, poll: {}, request: {} }
  const cache = new Map()
  function load(name) {
    if (Object.hasOwn(loader, name)) return loader[name]
    if (cache.has(name)) return cache.get(name)
    const [, folder, id] = /^(view\.)?hako\.([\w-]+)$/.exec(name)
    const source = read((folder ? 'view/' : 'lib/') + id + '.js')
    const deps = [...source.matchAll(/^'require ([\w.-]+)(?: as (\w+))?';/gm)]
    const body = new Function(...deps.map(m => m[2] || m[1]), source)
    const result = body(...deps.map(m => load(m[1])))
    cache.set(name, result)
    return result
  }
  return load
}

test('all native modules resolve and the menu contains only reachable views', () => {
  const load = modules()
  const menu = JSON.parse(read('menu.json'))
  for (const folder of ['lib', 'view']) {
    for (const file of readdirSync(new URL(folder + '/', root))) {
      if (!file.endsWith('.js')) continue
      const name = file.slice(0, -3)
      const module = load((folder === 'view' ? 'view.' : '') + 'hako.' + name)
      if (folder === 'view') {
        assert.equal(typeof module.render, 'function')
        assert.ok(Object.values(menu).some(v => v.action.path === 'hako/' + name))
      }
    }
  }
  const activity = load('view.hako.activity')
  assert.equal(typeof activity.load, 'function')
  assert.equal(activity.handleSave, null)
})

const row = { kind: 'dns_server', id: 'dns1', value: { type: 'https', tag: 'local', path: '/dns-query', retained: [1,2] }, extra: { enabled: true } }
const profile = { name: 'example', revision: 'v1', items: [row] }

test('native patches preserve unknown keys and include only actual edits', () => {
  const api = modules()('hako.config')
  assert.equal(api.edit(row.kind, row, structuredClone(row.value)), undefined)
  const next = { ...row.value, path: undefined, server_port: 443 }
  assert.deepEqual(api.edit(row.kind, row, next), { action: 'set', kind: row.kind, id: row.id, value: { server_port: 443 }, unset: ['path'] })
})

test('only independent log and cache edits may retry once on a confirmed conflict', async () => {
  for (const kind of ['log', 'cache_file']) {
    const key = kind === 'log' ? 'timestamp' : 'store_dns'
    const item = { kind, id: kind, value: { [key]: true }, extra: {} }
    const before = { ...profile, items: [item] }
    for (const variant of ['unrelated', 'same-field', 'profile', 'timeout', 'twice', 'delete']) {
      const writes = []
      const latest = structuredClone(before)
      latest.revision = 'v2'
      if (variant === 'same-field') latest.items[0].value[key] = false
      if (variant === 'profile') latest.name = 'different'
      latest.items[0].value[kind === 'log' ? 'level' : 'path'] = kind === 'log' ? 'info' : 'cache.db'
      const api = modules((method, args) => {
        if (method === 'config_read') return latest
        assert.equal(method, 'config_save')
        writes.push(args.revision)
        if (variant === 'timeout') throw new Error('timed out')
        if (writes.length === 1 || variant === 'twice') return { error: 'revision_conflict', revision: 'v2' }
        return { saved: true, revision: 'v3' }
      })('hako.config')
      const op = variant === 'delete' ? { action: 'delete', kind, id: kind } : api.edit(kind, item, { [key]: false })
      if (variant === 'unrelated') assert.equal(await api.save(before, op), true)
      else await assert.rejects(api.save(before, op))
      assert.deepEqual(writes, ['unrelated', 'twice'].includes(variant) ? ['v1', 'v2'] : ['v1'])
    }
  }
})

test('a stale complex edit must stop even when a different row changed', async () => {
  for (const kind of ['inbound', 'outbound', 'endpoint', 'dns_server', 'dns_rule', 'route_rule', 'route', 'rule_set', 'http_client', 'ntp', 'service']) {
    const writes = []
    const before = { ...profile, items: [{ ...row, kind }] }
    const api = modules((method, args) => {
      writes.push(method)
      return method === 'config_read' ? { ...before, revision: 'v2' } : { error: 'revision_conflict', revision: 'v2' }
    })('hako.config')
    const op = { kind, id: row.id, action: 'set', extra: { enabled: false } }
    await assert.rejects(api.save(before, op), { code: 'revision_conflict' })
    assert.deepEqual(writes, ['config_save'], kind)
  }
})

test('all sing-box edits target the current profile and Hako settings stay separate', async () => {
  const calls = []
  const api = modules((_, args) => {
    calls.push(args)
    return { saved: true, revision: 'v2' }
  })('hako.config')
  await api.save(profile, { kind: 'inbound', id: 'tun', action: 'set', extra: { enabled: false } })
  await api.save(profile, [null, api.edit('ntp', null, { enabled: false })])
  await api.settings({ revision: 'v1', settings: { router: { bypass_user: ['dnsmasq'] } } }, { router: { bypass_user: [] } })
  assert.deepEqual(calls.map(c => c.scope), ['profile', 'profile', 'settings'])
  assert.equal(calls[0].profile, profile.name)
  assert.deepEqual(calls[2].changes, { router: { bypass_user: [] } })
  assert.equal(calls[1].ops.length, 1)
})

test('node connection addresses include ports and preserve Realm URLs', () => {
  const { address } = modules()('hako.nodes')
  assert.equal(address({ server: '1.1.1.1', server_port: 443 }), '1.1.1.1:443')
  assert.equal(address({ server: '2001:db8::1', server_port: 443 }), '[2001:db8::1]:443')
  assert.equal(address({ type: 'ssh', server: 'host.example' }), 'host.example:22')
  assert.equal(address({ server: 'host.example', server_ports: ['1000:2000', '3000:4000'] }), 'host.example:1000-2000, 3000-4000')
  assert.equal(address({ realm: { server_url: 'https://realm.example' } }), 'https://realm.example')
})

test('device interfaces, MAC addresses, routing prefixes and durations', () => {
  const load = modules()
  const net = load('hako.network')
  for (const mac of ['AA-BB-CC-DD-EE-FF', 'aabb.ccdd.eeff', 'AABBCCDDEEFF'])
    assert.equal(net.mac(mac), 'aa:bb:cc:dd:ee:ff')
  assert.equal(net.mac('aa:bb'), undefined)
  net.prefixes(['192.0.2.1/32', 'fd00::1/128'], true)
  for (const value of [[], ['192.0.2.1/33'], ['fd00::1/64.5'], ['fd00::1/64', 'fd00:0::1/96']])
    assert.throws(() => net.prefixes(value, true))
  assert.throws(() => net.interfaceName('a'.repeat(16)))
  assert.throws(() => net.interfaceName('坏接口名太长'))
  const { amount } = load('hako.form')
  assert.equal(amount('3d', 'h'), '72')
  assert.equal(amount('1m500ms', 's'), '60.5')
  assert.equal(amount('60m', 'h'), '1')
})

test('DNS and route tables pair each condition with its value, excluding action options', () => {
  const match = modules()('hako.match')
  const dns = { invert: true, query_type: ['A', 'AAAA'], domain_suffix: 'example.org', server: 'Fake IP', rewrite_ttl: 30 }
  assert.deepEqual(match.tableRow({ kind: 'dns_rule', value: dns }).matches,
    [['NOT query_type', 'A, AAAA'], ['domain_suffix', 'example.org']])
  assert.deepEqual(match.entries({ action: 'sniff' }, true), [['ALL', null]])
  assert.equal(match.summary({ action: 'reject' }), 'ALL')
  assert.deepEqual(match.entries({ domain_suffix: ['example.org', 'example.net'], port: [443],
    rule_set: 'lan', rule_set_ip_cidr_match_source: true, action: 'route', outbound: 'DIRECT' }, true),
    [['domain_suffix', 'example.org, example.net'], ['port', '443'], ['rule_set 来源地址', 'lan']])
  assert.deepEqual(match.entries({ ip_is_private: true, interface_address: { lan: ['10.0.0.0/8'] } }, true),
    [['ip_is_private', true], ['interface_address', 'lan = 10.0.0.0/8']])
  assert.deepEqual(match.entries({ type: 'logical', mode: 'or', rules: [{ port: 53 }, { port: 443 }] }, true),
    [['OR', '2 条子规则']])
})

test('route choices, source rule sets, subscription tags and endpoint references', () => {
  const load = modules()
  const data = { items: [
    { kind: 'outbound', id: 'direct', value: { tag: 'DIRECT', type: 'direct' }, extra: { enabled: true, hidden: true } },
    { kind: 'outbound', id: 'off', value: { tag: 'Off', type: 'socks' }, extra: { enabled: false } },
    { kind: 'outbound', id: 'global', value: { tag: 'Global', type: 'selector' }, extra: { enabled: true } },
    { kind: 'endpoint', id: 'wg', value: { tag: 'wg', type: 'wireguard' }, extra: { enabled: true } }
  ], groups: { members: {}, nodes: { source: [{ tag: 'sub' }, { tag: 'hidden', hidden: true }] } } }
  const route = load('hako.route')
  assert.deepEqual(route.destinations(data), ['DIRECT','Global','wg','sub'])
  assert.equal(route.target({ outbound: { tag: 'wg', peer: 'one' } }), 'wg · one')
  assert.ok(load('hako.outbound').tags(data).has('hidden'))
  const match = load('hako.match')
  assert.match(match.summary({ rule_set: 'lan', rule_set_ip_cidr_match_source: true }, true), /来源地址/)
  assert.equal(match.rcode('notimpl'), 'NOTIMP')
  assert.equal(match.rcode('0'), 0)
  assert.throws(() => match.rcode('4096'))
})

test('numeric tags do not change defaults and inheritance retains a distinct empty value', () => {
  const route = modules()('hako.route')
  const data = { items: [
    { kind: 'outbound', value: { tag: 'Proxy' }, extra: { enabled: true } },
    { kind: 'outbound', value: { tag: '2' }, extra: { enabled: true } },
    { kind: 'http_client', value: { tag: 'HTTP Client' }, extra: { enabled: true } },
    { kind: 'http_client', value: { tag: '1' }, extra: { enabled: true } }
  ] }
  assert.equal(route.destinations(data)[0], 'Proxy')
  assert.equal(route.httpClientOptions(data).fallback, 'HTTP Client')
  assert.equal(route.httpClientOptions(data, true).choices[''], '继承（HTTP Client）')
  data.items.push({ kind: 'route', value: { default_http_client: '1' } })
  const { choices } = route.httpClientOptions(data, true)
  assert.equal(choices[''], '继承（1）')
  assert.equal(choices['1'], '1')
})

test('required TLS, Reality, URL version fallback and HTTP headers', () => {
  const client = modules()('hako.client')
  const node = { tls: { reality: { enabled: true, public_key: 'key' }, custom: true } }
  client.checkTls(node, false)
  assert.deepEqual(node.tls.utls, { enabled: true, fingerprint: 'chrome' })
  assert.equal(node.tls.custom, true)
  const existing = { tls: { enabled: true, utls: { enabled: true } } }
  const draft = structuredClone(existing)
  client.checkTls(draft, false, existing.tls)
  assert.deepEqual(draft, existing)
  client.checkTls(draft, false, { utls: { enabled: false } })
  assert.equal(draft.tls.utls.fingerprint, 'chrome')
  assert.throws(() => client.checkTls({ tls: { min_version: '1.3', max_version: '1.2' } }, false))
  const validate = client.httpFields({ add() {}, number() {} }, 'node')
  assert.throws(() => validate({ version: 2, headers: { Host: 'example.org' } }))
  const auto = { path: '/proxy', initial_packet_size: 1200, keep_alive_period: '5s' }
  validate(auto)
  assert.deepEqual(auto, { path: '/proxy' })
})

test('concurrent changes to a rule action never replay an incompatible edit', async () => {
  for (const kind of ['route_rule', 'dns_rule']) {
    const rule = { kind, id: 'rule', value: { action: 'route', domain: 'example.org' }, extra: { enabled: true } }
    const before = { ...profile, items: [rule] }
    const after = structuredClone(before)
    after.revision = 'v2'
    after.items[0].value.action = 'reject'
    const writes = []
    const api = modules((method, args) => {
      if (method === 'config_read') return after
      writes.push(args)
      return writes.length === 1 ? { error: 'revision_conflict', revision: 'v2' } : { saved: true, revision: 'v3' }
    })('hako.config')
    const patch = kind === 'route_rule' ? { override_port: 8443 } : { rewrite_ttl: 60 }
    await assert.rejects(api.save(before, api.edit(kind, rule, { ...rule.value, ...patch })), { code: 'revision_conflict' })
    assert.equal(writes.length, 1)
  }
})

test('independent settings can be retried once, overlapping settings cannot', async () => {
  for (const overlap of [true, false]) {
    const writes = []
    const api = modules((method, args) => {
      if (method === 'config_read') return { revision: 'v2', settings: { router: { bypass_user: overlap ? ['nobody'] : ['dnsmasq'] }, logs: { retention_days: '9' } } }
      writes.push(args.revision)
      return writes.length === 1 ? { error: 'revision_conflict', revision: 'v2' } : { saved: true, revision: 'v3' }
    })('hako.config')
    const saved = api.settings({ revision: 'v1', settings: { router: { bypass_user: ['dnsmasq'] } } }, { router: { bypass_user: [] } })
    if (overlap) await assert.rejects(saved)
    else assert.ok(await saved)
    assert.deepEqual(writes, overlap ? ['v1'] : ['v1', 'v2'])
  }
})

test('remote profiles reject writes to every sing-box section', async () => {
  const calls = []
  const api = modules((method, args) => {
    calls.push(args)
    return { saved: true, revision: 'v2' }
  })('hako.config')
  const remote = { ...profile, readonly: true }
  for (const kind of ['dns_server', 'log', 'inbound', 'service', 'cache_file', 'clash_api'])
    await assert.rejects(api.save(remote, { kind, id: 'example', action: 'set', value: {} }), /只读/)
  assert.equal(calls.length, 0)
})
