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
const { applyEdits } = await import('@/api/config')
const { profileFrom } = await import('@/lib/profile')
const policy = await import('@/lib/policy')
const logConfig = await import('@/pages/core/log/config')
const ntpConfig = await import('@/pages/core/ntp/config')
const api = await import('@/pages/core/api/config')
const { listenValues, listenOptions, listenErrors, advancedListenErrors } = await import('@/lib/listen')
const { dialValues, dialErrors, resolverTag } = await import('@/lib/dial')
const { changeOption } = await import('@/lib/client-fields')
const { tlsErrors, tlsOptions } = await import('@/lib/tls')
const experimental = await import('@/pages/core/experimental/config')
const dns = await import('@/pages/core/dns/config')
const dnsRules = await import('@/pages/core/dns/rules/config')
const { dnsRulesError } = await import('@/pages/core/dns/rules/editor')
const { dialChoices, dnsConfigServerChoices, domainResolverChoices } = await import('@/lib/dns-choices')
const servers = await import('@/pages/core/dns/servers/config')
const clients = await import('@/pages/core/http-clients/config')
const rules = await import('@/pages/rules/rules/config')
const routing = await import('@/pages/rules/settings/config')
const choices = await import('@/pages/rules/choices')
const matches = await import('@/lib/rule-matches')
const actions = await import('@/lib/route-actions')
const sets = await import('@/pages/rules/rule-sets/config')
const conditions = await import('@/lib/conditions')
const groups = await import('@/pages/policy/groups/config')
const nodeFields = await import('@/pages/policy/nodes/fields')
const nodes = await import('@/pages/policy/nodes/config')
const { nodeInput, nodePatch } = await import('@/pages/policy/nodes/draft')
const device = await import('@/lib/inbounds/config')
const { saveEndpoint } = await import('@/pages/endpoints/config')
const wireguard = await import('@/pages/endpoints/wireguard/config')
const tailscale = await import('@/pages/endpoints/tailscale/config')
const { loginURL } = await import('@/pages/endpoints/tailscale/session')
const { outboundUsers } = await import('@/lib/outbounds')
const { primaryMixed } = await import('@/lib/inbounds/device')
const fixture = JSON.parse(readFileSync(new URL('../../tests/cases/node-options/expected.json', import.meta.url)))
const testNodes = fixture.outbounds.filter(v => Object.hasOwn(policy.NODE_PROTOCOLS, v.type))

const item = (kind, id, value, extra = {}) => ({ kind, id, value, extra: { enabled: true, ...extra } })
const source = (...items) => profileFrom({ name: 'test', revision: 'test-revision', items,
  tailscale_base: '/etc/hako/tailscale/test/', inbound_tags: [], subscription_endpoints: [] })
const writes = []
globalThis.fetch = async (url, options) => {
  const [session, object, method, payload] = JSON.parse(options.body).params
  assert.equal(url, '/ubus')
  assert.equal(session, 'test-session')
  assert.equal(object, 'luci.hako')
  assert.equal(method, 'config_save')
  assert.ok(['profile', 'inbound'].includes(payload.scope))
  const data = payload
  assert.equal(data.revision, 'test-revision')
  writes.push(data.ops)
  return Response.json({ result: [0, { saved: true }] })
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
  const path = nodeFields.NODE_FIELDS.find(field => field.key === 'transport_path')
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

test('uTLS defaults to chrome only when enabled and Reality leaves manual choices intact', () => {
  assert.equal(tlsOptions({}), undefined)
  assert.deepEqual(tlsOptions({ utls: { enabled: true } }).utls, { enabled: true, fingerprint: 'chrome' })
  const optional = { utls: { enabled: false, fingerprint: 'firefox', custom: 1 }, reality: { enabled: false } }
  assert.deepEqual(tlsOptions(optional), optional)
  assert.deepEqual(tlsErrors(optional), {})
  const draft = { ...optional, reality: { enabled: true } }
  assert(tlsErrors(draft)['reality.public_key'])
  assert.deepEqual(tlsOptions(draft).utls, { enabled: true, fingerprint: 'firefox', custom: 1 })
  assert.equal(optional.utls.enabled, false)
  assert.deepEqual(tlsOptions({ reality: { enabled: true } }).utls, { enabled: true, fingerprint: 'chrome' })
})

test('TLS group visibility does not strip or reject native options when changing transport', async () => {
  const tls = { ech: { enabled: true, config_path: '/tmp/ech' }, utls: { enabled: true, fingerprint: 'firefox' }, reality: { enabled: true } }
  for (const groups of [clients.httpClientTlsGroups('3'), servers.dnsTlsGroups('quic'), servers.dnsTlsGroups('h3')]) {
    assert.deepEqual(groups, { utls: false, reality: false })
    assert.deepEqual(tlsErrors(tls, groups), {})
  }
  assert.deepEqual(tlsOptions(tls), tls)
  const client = item('http_client', 'http', { tag: 'test', version: 2, tls })
  const draft = clients.httpClientValues(client)
  draft.version = '3'
  const [change] = await submitted(() => clients.saveHttpClient(source(client), client, draft))
  assert.deepEqual(change.value, { version: 3 })
  assert.deepEqual(change.unset, [])
  draft.tls.server_name = 'tls.example'
  const [edited] = await submitted(() => clients.saveHttpClient(source(client), client, draft))
  assert.deepEqual(edited.value.tls, { ...tls, server_name: 'tls.example' })
  const [dns] = await submitted(() => servers.saveDnsServer(source(), null, {
    ...servers.dnsServerValues(null), tag: 'test', type: 'h3', server: '192.0.2.1', tls,
  }))
  assert.deepEqual(dns.value.tls, tls)
  const node = nodes.nodeValues(null, 'tuic')
  node.tls = { ...tls, enabled: true }
  assert.deepEqual(nodes.nodeOptions(node).tls, node.tls)
})

test('HTTP clients and DNS servers do not generate empty TLS objects', async () => {
  const profile = source()
  const http = { ...clients.httpClientValues(null), tag: 'test' }
  const [add] = await submitted(() => clients.saveHttpClient(profile, null, http))
  assert.equal(add.value.tls, undefined)
  const dns = { ...servers.dnsServerValues(null), type: 'tls', tag: 'test', server: '192.0.2.1', server_port: '853' }
  const [server] = await submitted(() => servers.saveDnsServer(profile, null, dns))
  assert.equal(server.value.tls, undefined)
})

test('HTTP clients keep native TLS fields independent of the enabled switch', async () => {
  const draft = { ...clients.httpClientValues(null), tag: 'test' }
  assert.deepEqual(draft.tls, {})
  for (const tls of [{}, { enabled: false }, { alpn: [''] }]) {
    const [op] = await submitted(() => clients.saveHttpClient(source(), null, { ...draft, tls }))
    assert.deepEqual(op.value, { tag: 'test', version: 2 })
  }
  for (const tls of [{ enabled: true }, { server_name: 'tls.example' }, { enabled: false, insecure: true }]) {
    const [op] = await submitted(() => clients.saveHttpClient(source(), null, { ...draft, tls }))
    assert.deepEqual(op.value, { tag: 'test', version: 2, tls })
  }
})

test('HTTP client saves remove empty TLS objects and keep populated ones intact', async () => {
  for (const tls of [{}, { enabled: false }, { enabled: true }, { server_name: 'old.example' }]) {
    const client = item('http_client', 'client', { tag: 'test', version: 2, tls, detour: 'Proxy' })
    const draft = clients.httpClientValues(client)
    if (tls.enabled) draft.tls.enabled = false
    delete draft.tls.server_name
    const [op] = await submitted(() => clients.saveHttpClient(source(client), client, draft))
    assert.deepEqual(op.value, {})
    assert.deepEqual(op.unset, ['tls'])
  }
  const tls = { enabled: true, certificate_path: '/cert.pem', future: { key: 1 } }
  const client = item('http_client', 'client', { tag: 'test', version: 2, tls })
  const draft = clients.httpClientValues(client)
  draft.tls.enabled = false
  const [op] = await submitted(() => clients.saveHttpClient(source(client), client, draft))
  assert.deepEqual(op.value, { tls: { ...tls, enabled: false } })
  assert.deepEqual(op.unset, [])
})

test('mandatory TLS follows node protocol and HTTP version, leaving optional TLS editable', () => {
  for (const type of ['tuic', 'hysteria2', 'anytls', 'naive']) {
    const draft = nodes.nodeValues(null, type)
    assert.equal(nodeFields.tlsRequired(draft), true)
    assert.equal(nodes.nodeOptions(draft).tls.enabled, true)
  }
  const draft = nodes.nodeValues(null, 'http')
  for (const [version, noFallback, required] of [['1', false, false], ['3', false, true], ['2', true, true], ['2', false, false]]) {
    Object.assign(draft, { version, disable_version_fallback: noFallback })
    assert.equal(nodeFields.tlsRequired(draft), required)
    assert.equal(nodes.nodeOptions(draft).tls?.enabled === true, required)
    assert.equal(nodeFields.nodeTlsGroups(draft)?.reality === false, version === '3')
  }
  assert.deepEqual(draft.tls, {})
})

test('editing other TLS fields preserves imported uTLS fingerprints, disabled ECH and unknown keys', async () => {
  const tls = { utls: { enabled: true, fingerprint: 'firefox', extra: 1 }, ech: { enabled: false, config_path: '/custom' }, extra: 2 }
  const client = item('http_client', 'test', { tag: 'test', version: 2, tls })
  const draft = clients.httpClientValues(client)
  draft.tls.server_name = 'test.example'
  const [op] = await submitted(() => clients.saveHttpClient(source(client), client, draft))
  assert.deepEqual(op.value, { tls: { ...tls, server_name: 'test.example' } })
})

test('NTP displays minutes and only rewrites the interval when edited', async () => {
  assert.equal(ntpConfig.ntpValues(source()).interval, '30')
  const profile = source(item('ntp', 'ntp', { interval: '1h30s' }))
  const draft = ntpConfig.ntpValues(profile)
  assert.equal(draft.interval, '60.5')
  const [other] = await submitted(() => ntpConfig.saveNtp(profile, { ...draft, enabled: true }))
  assert.deepEqual(other.value, { enabled: true })
  const [changed] = await submitted(() => ntpConfig.saveNtp(profile, { ...draft, interval: '30' }))
  assert.deepEqual(changed.value, { interval: '30m' })
  const [cleared] = await submitted(() => ntpConfig.saveNtp(profile, { ...draft, interval: '' }))
  assert.deepEqual(cleared.unset, ['interval'])
})

test('socket fields round trip through both editors while detour and timeouts stay separate', () => {
  const shared = {
    bind_interface: 'lo', routing_mark: 42, netns: 'ns1', reuse_addr: true,
    tcp_fast_open: true, tcp_multi_path: true, disable_tcp_keep_alive: true,
    tcp_keep_alive: '2m', tcp_keep_alive_interval: '30s', udp_fragment: true,
  }
  const inbound = { ...shared, detour: 'other-in', udp_timeout: '6m' }
  const outbound = { ...shared, detour: 'other-out', connect_timeout: '1s' }
  assert.deepEqual(listenOptions(listenValues({ ...inbound, connect_timeout: '1s' })), inbound)
  assert.deepEqual(dialValues({ ...outbound, udp_timeout: '6m' }), outbound)
  for (const values of [shared, { ...shared, routing_mark: '0x100000000', tcp_keep_alive: 'bad' }]) {
    assert.deepEqual(advancedListenErrors(listenValues(values)), dialErrors(dialValues(values)))
  }
})

test('dial and listener forms own distinct fields and preserve explicit zero and false', () => {
  const resolver = { server: 'local', rewrite_ttl: 0, disable_cache: false, future_option: true }
  const dial = {
    detour: 'Proxy', bind_interface: 'wan0', domain_resolver: resolver, connect_timeout: '5s',
    inet4_bind_address: '192.0.2.1', inet6_bind_address: '2001:db8::1', routing_mark: 0, netns: 'blue',
    reuse_addr: false, disable_tcp_keep_alive: false, tcp_keep_alive: '1m', tcp_keep_alive_interval: '30s',
    tcp_fast_open: false, tcp_multi_path: true, bind_address_no_port: false, udp_fragment: false,
  }
  const native = { ...dial, listen: '::', listen_port: 7890, udp_timeout: '2m', future: 'untouched' }
  assert.deepEqual(dialValues(native), dial)
  assert.equal(resolverTag(dial), 'local')
  assert.equal(resolverTag(dialValues({ domain_resolver: 'local' })), 'local')
  assert.deepEqual(dialErrors(dial), {})
  assert.deepEqual(listenValues(native), {
    listen: '::', listen_port: '7890', detour: 'Proxy', bind_interface: 'wan0', routing_mark: '0', netns: 'blue',
    reuse_addr: false, disable_tcp_keep_alive: false, tcp_keep_alive: '1m', tcp_keep_alive_interval: '30s',
    tcp_fast_open: false, tcp_multi_path: true, udp_fragment: false, udp_timeout: '2m',
  })
  assert.deepEqual(dialValues(), {})
  assert.deepEqual(listenOptions(listenValues({})), {})
})

test('clearing a dial resolver removes the tag or object without changing the route default', async () => {
  const route = item('route', 'route', { default_domain_resolver: 'local' })
  assert.equal(dialValues().domain_resolver, undefined)
  for (const domain_resolver of ['local', { server: 'local', timeout: '3s', rewrite_ttl: 0 }]) {
    const client = item('http_client', 'client', { tag: 'test', domain_resolver, connect_timeout: '1s' })
    const profile = source(route, client)
    const draft = clients.httpClientValues(client)
    draft.dial = changeOption(draft.dial, 'domain_resolver', '')
    const [op, other] = await submitted(() => clients.saveHttpClient(profile, client, draft))
    assert.equal(other, undefined)
    assert.deepEqual(op.value, {})
    assert.deepEqual(op.unset, ['domain_resolver'])
    assert.equal(route.value.default_domain_resolver, 'local')
  }
})

test('bind_interface is optional and can be cleared without changing other socket options', async () => {
  assert.equal(listenValues({}).bind_interface, '')
  assert.equal(Object.hasOwn(listenOptions(listenValues({})), 'bind_interface'), false)
  assert.equal(Object.hasOwn(dialValues({}), 'bind_interface'), false)
  const socket = { bind_interface: 'pppoe-wan2', routing_mark: 42 }
  const ntp = item('ntp', 'ntp', { server: 'time.apple.com', ...socket })
  const service = item('service', 'api', { type: 'api', listen: '::1', listen_port: 9091, ...socket })
  const profile = source(ntp, service)
  const dial = ntpConfig.ntpValues(profile)
  const apiDraft = api.serviceValues(service)
  assert.equal(dial.dial.bind_interface, 'pppoe-wan2')
  assert.equal(apiDraft.listener.bind_interface, 'pppoe-wan2')
  delete dial.dial.bind_interface
  apiDraft.listener.bind_interface = ''
  const [a] = await submitted(() => ntpConfig.saveNtp(profile, dial))
  const [b] = await submitted(() => api.saveService(profile, service, apiDraft))
  for (const op of [a, b]) {
    assert.deepEqual(op.value, {})
    assert.deepEqual(op.unset, ['bind_interface'])
  }
})

test('advanced listener validation ignores the address and port on the parent form', () => {
  const draft = listenValues({ listen: 'invalid', listen_port: 0 })
  assert.deepEqual(advancedListenErrors(draft), {})
  draft.routing_mark = '0x100000000'
  draft.udp_timeout = '15'
  assert.deepEqual(Object.keys(advancedListenErrors(draft)), ['routing_mark', 'udp_timeout'])
  assert.deepEqual(Object.keys(advancedListenErrors(draft, 'seconds')), ['routing_mark'])
  assert.deepEqual(Object.keys(listenErrors(draft)), ['listen', 'listen_port', 'routing_mark', 'udp_timeout'])
})

test('API starts empty, requires a complete listener and writes no Hako enable flag', async () => {
  const blank = listenValues({})
  assert.equal(blank.listen, '')
  assert.equal(blank.listen_port, '')
  assert.deepEqual(Object.keys(listenErrors(blank)), ['listen', 'listen_port'])
  const draft = api.serviceValues(null)
  assert.deepEqual(draft, {
    listener: blank, secret: '', origins: [], privateNetwork: false, dashboard: false,
    dashboardPath: '', dashboardUrl: '', dashboardClient: '', dashboardInterval: '',
  })
  assert.deepEqual(api.serviceListenErrors(draft.listener), {})
  const before = writes.length
  await api.saveService(source(), null, draft)
  draft.listener.listen = '  '
  draft.dashboard = true
  await api.saveService(source(), null, draft)
  draft.listener.listen_port = '9091'
  await assert.rejects(api.saveService(source(), null, draft), /监听地址/)
  draft.listener.listen = '127.0.0.1'
  draft.listener.listen_port = ''
  await assert.rejects(api.saveService(source(), null, draft), /监听端口/)
  draft.listener.listen_port = '0'
  await assert.rejects(api.saveService(source(), null, draft), /端口范围/)
  assert.equal(writes.length, before)
  draft.listener.listen_port = '9091'
  const [created] = await submitted(() => api.saveService(source(), null, draft))
  assert.deepEqual(created.value, { type: 'api', listen: '127.0.0.1', listen_port: 9091, dashboard: { enabled: true } })
  assert.equal(created.extra, undefined)
})

test('clearing an API listener does not delete the service until explicitly confirmed', async () => {
  const service = item('service', 'api', { type: 'api', listen: '::1', listen_port: 9999, secret: 'test' })
  const profile = source(service)
  const draft = api.serviceValues(service)
  draft.listener.listen = ''
  draft.listener.listen_port = ' '
  assert(api.emptyListener(draft.listener))
  const before = writes.length
  await api.saveService(profile, service, draft)
  assert.equal(writes.length, before)
  const [op] = await submitted(() => api.deleteService(profile, service))
  assert.deepEqual(op, { kind: 'service', id: 'api', action: 'delete' })
})

test('a legacy disabled API can be reactivated by explicitly saving its listener', async () => {
  const service = item('service', 'old', { type: 'api', listen: '::1', listen_port: 8888 }, { enabled: false })
  const draft = api.serviceValues(service)
  assert.equal(Object.hasOwn(draft, 'enabled'), false)
  assert.equal(service.extra.enabled, false)
  const [op] = await submitted(() => api.saveService(source(service), service, draft))
  assert.deepEqual(op.value, {})
  assert.deepEqual(op.extra, { enabled: true })
})

test('Mixed and TProxy still require listeners and supply their own defaults', () => {
  const blank = listenValues({})
  const data = { items: [], revision: 'test-revision' }
  assert.deepEqual(device.inboundValues(data, null, 'mixed').listener, { ...blank, listen: '::', listen_port: '7890' })
  assert.deepEqual(device.inboundValues(data, null, 'tproxy').listener, {
    ...blank, listen: '::', listen_port: '7893', udp_timeout: '300',
  })
})

test('editing an existing API listener preserves custom settings and emits only the changed fields', async () => {
  const service = item('service', 'api', { type: 'api', listen: '::1', listen_port: 8081, reuse_addr: true, future: 1 })
  const draft = api.serviceValues(service)
  assert.equal(draft.listener.listen, '::1')
  assert.equal(draft.listener.listen_port, '8081')
  draft.listener.listen_port = '65536'
  assert(listenErrors(draft.listener).listen_port)
  draft.listener.listen_port = '8082'
  draft.listener.reuse_addr = false
  const [op] = await submitted(() => api.saveService(source(service), service, draft))
  assert.deepEqual(op.value, { listen_port: 8082 })
  assert.deepEqual(op.unset, ['reuse_addr'])
})

test('Clash API requires a valid host and TCP port, with no secret required', async () => {
  const cases = JSON.parse(readFileSync(new URL('../../tests/clash-controller.json', import.meta.url)))
  const profile = source()
  const draft = experimental.experimentalValues(profile)
  assert.equal(draft.controller, '127.0.0.1:9090')
  assert.equal(draft.secret, '')
  for (const controller of cases.valid) assert.equal(experimental.controllerError(controller), undefined, controller)
  const before = writes.length
  for (const controller of cases.invalid) {
    assert(experimental.controllerError(controller), controller)
    await assert.rejects(experimental.saveExperimental(profile, { ...draft, controller }))
  }
  assert.equal(writes.length, before)
  const [add, other] = await submitted(() => experimental.saveExperimental(profile, draft))
  assert.equal(other, undefined)
  assert.equal(add.action, 'add')
  assert.deepEqual(add.value, { external_controller: '127.0.0.1:9090' })
})

test('Clash UI download detour starts blank and clears only the saved outbound tag', async () => {
  const controller = { external_controller: '127.0.0.1:9090', default_mode: 'Rule', external_ui: 'dashboard' }
  const profile = source(item('clash_api', 'clash_api', controller))
  const draft = experimental.experimentalValues(profile)
  assert.equal(draft.uiDetour, '')
  const [select] = await submitted(() => experimental.saveExperimental(profile, { ...draft, uiDetour: 'Proxy' }))
  assert.deepEqual(select.value, { external_ui_download_detour: 'Proxy' })
  const saved = source(item('clash_api', 'clash_api', { ...controller, ...select.value }))
  assert.equal(experimental.experimentalValues(saved).uiDetour, 'Proxy')
  const [clear] = await submitted(() => experimental.saveExperimental(saved, draft))
  assert.deepEqual(clear.value, {})
  assert.deepEqual(clear.unset, ['external_ui_download_detour'])
})

test('saving experimental settings repairs a missing controller and preserves custom addresses', async () => {
  const legacy = source(item('clash_api', 'clash_api', { default_mode: 'Rule', secret: 'test' }))
  const [repair] = await submitted(() => experimental.saveExperimental(legacy, experimental.experimentalValues(legacy)))
  assert.deepEqual(repair.value, { external_controller: '127.0.0.1:9090' })
  assert.deepEqual(repair.unset, [])
  const profile = source(item('clash_api', 'clash_api', { external_controller: '[::1]:8080', secret: 'test' }))
  const draft = experimental.experimentalValues(profile)
  assert.equal(draft.controller, '[::1]:8080')
  const [op] = await submitted(() => experimental.saveExperimental(profile, { ...draft, secret: '' }))
  assert.deepEqual(op.value, {})
  assert.deepEqual(op.unset, ['secret'])
})

test('switching logs and cache off only changes the switch, even with pending hidden edits', async () => {
  const log = item('log', 'log', { level: 'info', timestamp: false, output: 'existing.log' })
  const cache = item('cache_file', 'cache_file', {
    enabled: true, path: '/etc/hako/cache.db', cache_id: 'a', store_fakeip: true, store_dns: true,
    buffer_size: '2MB', flush_interval: '30s', extra: true,
  })
  const clash = item('clash_api', 'clash_api', { external_controller: '127.0.0.1:9090' })
  const profile = source(log, cache, clash)
  const [off] = await submitted(() => logConfig.saveLog(profile, { disabled: true, level: 'warn', timestamp: true }))
  assert.deepEqual(off.value, { disabled: true })
  assert.deepEqual(off.unset, [])
  const [disable] = await submitted(() => experimental.saveExperimental(profile, {
    ...experimental.experimentalValues(profile), cache: false, cachePath: '', bufferSize: 'unfinished', storeDns: false,
  }))
  assert.deepEqual(disable.value, { enabled: false })
  assert.deepEqual(disable.unset, [])
  const stopped = source(item('cache_file', 'cache_file', { ...cache.value, enabled: false }), clash)
  const values = experimental.experimentalValues(stopped)
  assert.equal(values.cachePath, '/etc/hako/cache.db')
  const [enable] = await submitted(() => experimental.saveExperimental(stopped, { ...values, cache: true }))
  assert.deepEqual(enable.value, { enabled: true })
  assert.deepEqual(enable.unset, [])
})

test('API dashboard edits use decimal hours and preserve untouched native durations', async () => {
  for (const [duration, hours] of [['1d', '24'], ['30m', '0.5'], ['1h30m', '1.5'], ['36s', '0.01'], [undefined, '']]) {
    const dashboard = { enabled: true, update_interval: duration, custom: 'keep' }
    const service = item('service', 'api', { type: 'api', listen: '::1', listen_port: 9091, dashboard })
    const profile = source(service)
    const draft = api.serviceValues(service)
    assert.equal(draft.dashboardInterval, hours)
    const [other] = await submitted(() => api.saveService(profile, service, { ...draft, dashboardPath: '/tmp/ui' }))
    assert.equal(other.value.dashboard.update_interval, duration)
    assert.equal(other.value.dashboard.custom, 'keep')
    const [edit] = await submitted(() => api.saveService(profile, service, { ...draft, dashboardInterval: '2.5' }))
    assert.equal(edit.value.dashboard.update_interval, '2.5h')
    if (duration) {
      const [clear] = await submitted(() => api.saveService(profile, service, { ...draft, dashboardInterval: '' }))
      assert.equal(Object.hasOwn(clear.value.dashboard, 'update_interval'), false)
    }
  }
})

test('NTP, log, dashboard and experimental edits preserve unowned and omitted properties', async () => {
  const log = item('log', 'log', { level: 'info', output: 'untouched', timestamp: false })
  const ntp = item('ntp', 'ntp', { enabled: false, server: 'ntp.test', domain_resolver: { server: 'local', rewrite_ttl: 0 } })
  const service = item('service', 'api', { type: 'api', listen: '127.0.0.1', listen_port: 9091, tls: { enabled: false },
    dashboard: { enabled: true, other: true, http_client: 'client', update_interval: '2h' } })
  const profile = source(log, ntp, service, item('clash_api', 'clash_api', { external_controller: '127.0.0.1:9090', default_mode: 'Rule', secret: 'test' }),
    item('cache_file', 'cache_file', { enabled: true, store_dns: true, buffer_size: 2048 }))
  const [a] = await submitted(() => logConfig.saveLog(profile, { ...logConfig.logValues(profile), disabled: true }))
  assert.deepEqual(a.value, { disabled: true })
  const [b] = await submitted(() => ntpConfig.saveNtp(profile, { ...ntpConfig.ntpValues(profile), server_port: '124', enabled: true }))
  assert.deepEqual(b.value, { enabled: true, server_port: 124 })
  const [c] = await submitted(() => api.saveService(profile, service, { ...api.serviceValues(service), dashboardInterval: '3' }))
  assert.deepEqual(c.value, { dashboard: { ...service.value.dashboard, update_interval: '3h' } })
  assert.equal(c.extra, undefined)
  const [d, e] = await submitted(() => experimental.saveExperimental(profile, {
    ...experimental.experimentalValues(profile), origins: ['https://example.org'], bufferSize: '1024', storeDns: false,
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
  const [a] = await submitted(() => dns.saveDns(profile, { ...dns.dnsValues(profile), optimistic_timeout: '24' }))
  assert.deepEqual(a.value, { optimistic: { ...base.value.optimistic, timeout: '24h' } })
  const [b] = await submitted(() => servers.saveDnsServer(profile, server, { ...servers.dnsServerValues(server), server_port: '8443' }))
  assert.deepEqual(b.value, { server_port: 8443 })
  const draft = clients.httpClientValues(client)
  draft.headers.push('X-Test: c:d')
  draft.transport.max_concurrent_streams = '128'
  draft.transport.stream_receive_window = '16384'
  const [c] = await submitted(() => clients.saveHttpClient(profile, client, draft))
  assert.deepEqual(c.value, { headers: { 'X-Test': ['a','b','c:d'] }, max_concurrent_streams: 128, stream_receive_window: 16384 })
})

test('route and group choices keep the exact stored outbound tag', () => {
  for (const tag of ['DIRECT', 'Direct', 'My Direct']) {
    const profile = source(item('outbound', 'direct', { type: 'direct', tag }, { hidden: true }))
    assert.deepEqual(choices.outboundChoices(profile)[0].items, [[tag, tag]])
    assert.equal(rules.routeActionTarget(item('route_rule', 'direct-rule', { outbound: tag })), tag)
    const draft = { ...groups.groupFields(null, 'Test'), outbounds: [tag] }
    assert.equal(groups.defaultChoices(draft.outbounds)[tag], tag)
  }
})

test('final, route and bypass share concrete tags, including subscription nodes and Global', async () => {
  const profile = source(
    item('route', 'route', {}),
    item('outbound', 'off', { type: 'socks', tag: 'Off' }, { enabled: false }),
    item('outbound', 'waiting', { type: 'selector', tag: 'Waiting' }, { subscription: { enabled: true, policy_path: 'https://example.org/list' } }),
    item('outbound', 'exit', { type: 'socks', tag: 'Exit' }),
    item('outbound', 'direct', { type: 'direct', tag: 'DIRECT' }, { hidden: true }),
    item('outbound', 'auto', { type: 'urltest', tag: 'Auto' }, { subscription: { enabled: true, policy_path: 'https://example.org/auto' } }),
    item('outbound', 'global', { type: 'selector', tag: 'Global' }, { hidden: true }),
  )
  const state = { members: { auto: ['Sub · A'], global: ['DIRECT', 'Exit', 'Auto'] },
    nodes: { auto: [{ tag: 'Sub · A', name: 'A' }] } }
  const offered = choices.outboundChoices(profile, state)
  assert.deepEqual(offered.map(group => group.items.map(([tag]) => tag)), [['DIRECT'], ['Exit', 'Sub · A'], ['Auto', 'Global']])
  assert.equal(choices.implicitFinalLabel(profile, state), 'Exit')
  assert.deepEqual(choices.outboundChoices(source()), [])
  assert.deepEqual(choices.outboundChoices(profile, state, true).flatMap(group => group.items),
    [['', '不指定'], ...offered.flatMap(group => group.items)])
  const rule = rules.ruleValues(profile, null)
  assert.equal(rule.action.outbound, 'DIRECT')
  const [route] = await submitted(() => rules.saveRule(profile, null, 'standard', {
    ...rule, action: { action: 'route', outbound: 'Sub · A' },
  }))
  assert.deepEqual(route.value, { outbound: 'Sub · A' })
  const [bypass] = await submitted(() => rules.saveRule(profile, null, 'logical', {
    ...rule, conditions: [{ network: 'tcp' }], action: { action: 'bypass', outbound: 'Global' },
  }))
  assert.equal(bypass.value.outbound, 'Global')
  const [unset] = await submitted(() => rules.saveRule(profile, null, 'standard', {
    ...rule, action: { action: 'bypass', outbound: '' },
  }))
  assert.deepEqual(unset.value, { action: 'bypass' })
  const draft = routing.routeValues(profile)
  const [other] = await submitted(() => routing.saveRoute(profile, { ...draft, findProcess: true }))
  assert.deepEqual(other.value, { find_process: true })
  const [explicit] = await submitted(() => routing.saveRoute(profile, { ...draft, final: 'Exit' }))
  assert.deepEqual(explicit.value, { final: 'Exit' })
})

test('condition rows preserve account names and native regex syntax and reject invalid IPs', async () => {
  const profile = source(item('outbound', 'direct', { type: 'direct', tag: 'DIRECT' }, { hidden: true }))
  const values = { auth_user: ['Team A', 'Doe, Jane'], domain_regex: ['(?i)^example$', '^a, b$'], process_path_regex: ['(?i)^/opt/My App/'] }
  const rows = Object.entries(values).map(([key, lines]) => {
    assert.equal(conditions.validCondition(profile, key, lines), true)
    return { [key]: conditions.conditionValue(key, conditions.conditionValues(key, lines)) }
  })
  const [op] = await submitted(() => rules.saveRule(profile, null, 'standard', { ...rules.ruleValues(profile, null), conditions: rows }))
  assert.deepEqual(op.value, { ...values, outbound: 'DIRECT' })
  for (const key of ['ip_cidr', 'source_ip_cidr', 'query_client_subnet']) {
    assert.equal(conditions.validValues(key, ['::::']), false)
    assert.equal(conditions.validValues(key, ['2001:db8::/32', '192.0.2.1']), true)
  }
})

test('route lists trust snapshot markers and preserve order independently of the restore template', async () => {
  const a = item('route_rule', 'a', { action: 'sniff' }, { builtin: 'new_marker' })
  const b = item('route_rule', 'b', { action: 'hijack-dns' }, { builtin: 'hijack_dns' })
  const custom = item('route_rule', 'custom', { action: 'sniff' })
  const profile = source(a, b, custom)
  assert.deepEqual(rules.splitRouteRules(profile), { builtin: [a, b], custom: [custom] })
  assert.throws(() => rules.deleteRule(profile, a), /固定/)
  const defaults = { rules: [item('route_rule', 'preset', { outbound: 'Direct' })] }
  assert.match(rules.routeDefaultsProblem(profile, defaults), /Direct/)
  const legacy = source(item('outbound', 'direct', { type: 'direct', tag: 'Direct' }))
  const [op] = await submitted(() => rules.replaceRouteRules(legacy, defaults))
  assert.deepEqual(op, { action: 'restore', kind: 'route_rule' })
})

test('the same rule-set schema validates all three editors and skips the current tag', () => {
  const original = item('rule_set', 'rs', { tag: 'Sites', rules: [{ domain: 'example.org' }] })
  const profile = source(original)
  const edit = sets.ruleSetSchema(profile, original)
  const draft = sets.ruleSetValues(original)
  assert.equal(edit.safeParse(draft).success, true)
  assert.equal(sets.ruleSetSchema(profile, null).safeParse(draft).success, false)
  assert.equal(edit.safeParse({ ...draft, type: 'local', path: '/tmp/sites.srs' }).success, true)
  assert.equal(edit.safeParse({ ...draft, type: 'local', path: 'sites.srs' }).success, false)
  const remote = { ...draft, type: 'remote', url: 'https://example.org/list' }
  assert.equal(edit.safeParse(remote).success, false)
  assert.equal(edit.safeParse({ ...remote, format: 'binary', update_interval: '0.5' }).success, true)
})

test('standalone route options use the displayed default only when otherwise empty', () => {
  const draft = actions.changeRouteAction({ action: 'route', outbound: 'DIRECT' }, 'route-options', 'DIRECT')
  assert.deepEqual(actions.routeActionErrors(draft), {})
  assert.deepEqual(actions.routeActionOptions(draft), { action: 'route-options', network_strategy: 'default' })
  assert.deepEqual(actions.routeActionOptions({ action: 'route-options', udp_connect: true }), { action: 'route-options', udp_connect: true })
  assert.deepEqual(actions.routeActionOptions(actions.changeRouteAction(draft, 'route', 'DIRECT')), { outbound: 'DIRECT' })
})

test('hiding saved TLS options keeps values, switching to an unrelated action removes them', async () => {
  const section = item('route_rule', 'r', { outbound: 'DIRECT', tls_fragment: 'segment', tls_fragment_fallback_delay: '500ms',
    tls_spoof: 'example.org', tls_spoof_method: 'wrong-ack' })
  const profile = source(section)
  const draft = rules.ruleValues(profile, section)
  draft.action.tls_fragment = 'record'
  delete draft.action.tls_spoof
  const [edit] = await submitted(() => rules.saveRule(profile, section, 'standard', draft))
  assert.deepEqual(edit.value, { tls_fragment: 'record' })
  assert.deepEqual(edit.unset, ['tls_spoof'])
  const saved = item('route_rule', 'r', { ...section.value, tls_fragment: 'record', tls_spoof: undefined })
  const [reject] = await submitted(() => rules.saveRule(source(saved), saved, 'standard', { ...draft, action: { action: 'reject' } }))
  assert(reject.unset.includes('tls_fragment_fallback_delay') && reject.unset.includes('tls_spoof_method'))
})

test('route options stay flat across route, bypass and route-options', () => {
  const options = {
    network_strategy: 'default', override_port: 8443,
    tls_fragment: 'segment', tls_fragment_fallback_delay: '500ms',
    tls_spoof: 'example.org', tls_spoof_method: 'wrong-sequence',
  }
  const original = { action: 'route', outbound: 'DIRECT', ...options }
  const bypass = actions.changeRouteAction(original, 'bypass', 'DIRECT')
  const inline = actions.changeRouteAction(bypass, 'route-options', 'DIRECT')
  assert.deepEqual(actions.routeActionOptions(original), { outbound: 'DIRECT', ...options })
  assert.deepEqual(actions.routeActionOptions(bypass), { action: 'bypass', ...options })
  assert.deepEqual(actions.routeActionOptions(inline), { action: 'route-options', ...options })
  assert.deepEqual(actions.changeRouteAction(inline, 'route', 'DIRECT'), original)
  assert.deepEqual(actions.changeRouteAction(inline, 'reject', 'DIRECT'), { action: 'reject' })
  assert.deepEqual(actions.routeActionOptions({ action: 'route', outbound: 'DIRECT' }), { outbound: 'DIRECT' })
})

test('route option validation ignores disabled controls and leaves outbound validation to the rule', () => {
  const draft = { action: 'route', tls_fragment_fallback_delay: 'bad', tls_spoof_method: 'wrong-sequence' }
  assert.deepEqual(actions.routeParameterErrors(draft), {})
  assert.deepEqual(actions.routeActionOptions(draft), {})
  assert.ok(actions.routeActionErrors(draft).outbound)
  assert.ok(actions.routeParameterErrors({ ...draft, tls_fragment: 'segment' }).tls_fragment_fallback_delay)
  assert.ok(actions.routeParameterErrors({ ...draft, override_port: 65536 }).override_port)
  assert.deepEqual(actions.routeActionOptions({ ...draft, tls_fragment: 'record' }), { tls_fragment: 'record' })
  assert.deepEqual(actions.routeActionOptions({ ...draft, tls_spoof: 'example.org' }),
    { tls_spoof: 'example.org', tls_spoof_method: 'wrong-sequence' })
})

test('rule condition pickers keep native values in ordinary and logical rules', async () => {
  const tun = item('inbound', 'tun', { type: 'tun', tag: 'tun-in' })
  const mixed = item('inbound', 'mixed_1', { type: 'mixed', tag: 'Guest LAN' })
  const tags = conditions.inboundChoices([tun, mixed], 'dns-in')
  assert.deepEqual(tags, { 'tun-in': 'tun-in', 'Guest LAN': 'Guest LAN', 'dns-in': 'dns-in' })
  assert.deepEqual(conditions.inboundChoices([tun], 'tun-in'), { 'tun-in': 'tun-in' })
  const profile = source(item('outbound', 'direct', { type: 'direct', tag: 'DIRECT' }, { hidden: true }))
  const values = {
    protocol: ['http', 'tls'],
    inbound: ['tun-in', 'Guest LAN'],
    clash_mode: ['Rule'],
    source_mac_address: ['02-11-22-AA-BB-CC', '02:11:22:aa:bb:cc', '0211.2233.4455'],
  }
  const expected = {
    protocol: ['http', 'tls'], inbound: ['tun-in', 'Guest LAN'], clash_mode: 'Rule',
    source_mac_address: ['02:11:22:aa:bb:cc', '02:11:22:33:44:55'],
  }
  const rows = Object.entries(values).map(([key, selection]) => {
    assert.deepEqual(conditions.initialValue(key), [])
    assert.equal(conditions.validCondition(profile, key, []), false)
    assert.equal(conditions.validCondition(profile, key, selection), true)
    return { [key]: conditions.conditionValue(key, conditions.conditionValues(key, selection)) }
  })
  assert.equal(conditions.validCondition(profile, 'protocol', ['unknown']), false)
  assert.equal(conditions.validCondition(profile, 'source_mac_address', ['not-a-mac']), false)
  const draft = rules.ruleValues(profile, null)
  const [plain] = await submitted(() => rules.saveRule(profile, null, 'standard', { ...draft, conditions: rows }))
  assert.deepEqual(plain.value, { ...expected, outbound: 'DIRECT' })
  const child = { type: 'logical', mode: 'or', rules: [Object.assign({}, ...rows)] }
  const [logical] = await submitted(() => rules.saveRule(profile, null, 'logical', { ...draft, conditions: [child] }))
  assert.deepEqual(logical.value.rules[0].rules[0], expected)
})

test('route summaries distinguish source and destination rule sets at every level', () => {
  const summary = value => matches.ruleText(item('route_rule', 'rule', value))
  const dest = { rule_set: 'geoip-cn' }
  const src = { rule_set: ['geoip-cn', 'office'], rule_set_ip_cidr_match_source: true }
  assert.deepEqual(summary(dest), { type: 'rule_set', value: '目标地址 · geoip-cn' })
  assert.deepEqual(summary({ ...src, invert: true }), { type: 'not rule_set', value: '来源地址 · geoip-cn, office' })
  assert.match(summary({ ...src, network: 'tcp' }).value, /rule_set 来源地址 · geoip-cn, office/)
  const nested = { type: 'logical', mode: 'and', rules: [dest, { type: 'logical', mode: 'or', rules: [src] }] }
  assert.match(summary(nested).value, /目标地址 · geoip-cn.*来源地址 · geoip-cn, office/)
})

test('rule set values show only the top-level count for inline sets', () => {
  const display = value => sets.ruleSetSource(item('rule_set', 'set', value))
  const domain = { domain: 'example.org' }
  const logical = { type: 'logical', mode: 'or', rules: [domain, { port: 443 }] }
  assert.equal(display({ rules: [domain, logical] }), '2 条规则')
  assert.equal(sets.ruleSetMatches(item('rule_set', 'set', { rules: [logical] }), 'example.org'), true)
  assert.equal(display({ type: 'inline', rules: [] }), '0 条规则')
  assert.equal(display({ type: 'local', path: '/tmp/example.srs' }), '/tmp/example.srs')
  assert.equal(display({ type: 'remote', url: 'https://example.org/a.srs' }), 'https://example.org/a.srs')
})

test('rule tree, maps, list types and tagged evaluate responses are real JSON, not string fields', async () => {
  const rs = item('rule_set', 'generated-set-id', { tag: 'Sites', rules: [{ domain_suffix: 'example.org' }] })
  const local = item('dns_server', 'generated-server-id', { tag: 'LAN', type: 'local' })
  const nested = { type: 'logical', mode: 'or', rules: [
    { domain_suffix: 'example.org', port: [80, 443] },
    { type: 'logical', mode: 'and', rules: [{ rule_set: 'Sites' }, { dns_search_domain: { LAN: ['home'] } }] },
  ] }
  const profile = source(local, rs, item('outbound', 'direct', { type: 'direct', tag: 'DIRECT' }, { hidden: true }))
  assert.equal(sets.ruleSetType(rs), 'inline')
  const draft = rules.ruleValues(profile, null)
  draft.conditions.push(nested)
  const [op] = await submitted(() => rules.saveRule(profile, null, 'logical', draft))
  assert.equal(op.kind, 'route_rule')
  assert.deepEqual(op.value, { type: 'logical', mode: 'and', rules: [nested], outbound: 'DIRECT' })
  assert.equal(op.extra, undefined)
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

test('advanced routing keeps template defaults separate from imported and explicitly disabled values', async () => {
  const template = JSON.parse(readFileSync(new URL('../../package/template/default.json', import.meta.url)))
  const defaults = routing.routeValues(source(item('route', 'route', template.route)))
  assert.equal(defaults.httpClient, 'HTTP Client')
  assert.equal(defaults.autoDetectInterface, true)
  assert.equal(defaults.defaultInterface, '')
  assert.equal(defaults.defaultMark, '')
  assert.equal(defaults.findProcess, false)
  assert.equal(defaults.findNeighbor, false)
  assert.equal(routing.routeValues(source(item('route', 'route', {}))).autoDetectInterface, false)

  const profile = source(item('route', 'route', {
    final: 'Final', auto_detect_interface: false, default_interface: 'pppoe-wan2', default_mark: '0x100',
    dhcp_lease_files: '/tmp/my leases', extra_setting: 7,
  }))
  const draft = routing.routeValues(profile)
  assert.equal(draft.defaultInterface, 'pppoe-wan2')
  assert.equal(draft.defaultMark, '0x100')
  const [auto] = await submitted(() => routing.saveRoute(profile, { ...draft, autoDetectInterface: true }))
  assert.deepEqual(auto.value, { auto_detect_interface: true })
  assert.deepEqual(auto.unset, [])
  const [decimal] = await submitted(() => routing.saveRoute(profile, { ...draft, defaultMark: '512' }))
  assert.deepEqual(decimal.value, { default_mark: 512 })
  const [hex] = await submitted(() => routing.saveRoute(profile, { ...draft, defaultMark: '0x200' }))
  assert.deepEqual(hex.value, { default_mark: '0x200' })
  const [clear] = await submitted(() => routing.saveRoute(profile, { ...draft, defaultInterface: '', defaultMark: '' }))
  assert.deepEqual(clear.unset.sort(), ['default_interface', 'default_mark'])
  assert.deepEqual(routing.routeAdvancedErrors({ ...draft, defaultMark: '0xffffffff' }), {})
  assert(routing.routeAdvancedErrors({ ...draft, defaultMark: '4294967296' }).defaultMark)
  assert(routing.routeAdvancedErrors({ ...draft, leaseFiles: ['relative'] }).leaseFiles)
})

test('route lease files use one path per row and preserve spaces and commas', async () => {
  const profile = source(item('route', 'route', { final: 'Final' }))
  const draft = routing.routeValues(profile)
  assert.deepEqual(draft.leaseFiles, [])
  const [add] = await submitted(() => routing.saveRoute(profile, {
    ...draft, leaseFiles: [' /tmp/my leases ', '  ', '/var/run/dhcp,guest.leases'],
  }))
  assert.deepEqual(add.value, { dhcp_lease_files: ['/tmp/my leases', '/var/run/dhcp,guest.leases'] })

  const imported = source(item('route', 'route', { dhcp_lease_files: '/tmp/my leases,lan' }))
  const values = routing.routeValues(imported)
  assert.deepEqual(values.leaseFiles, ['/tmp/my leases,lan'])
  const [edit] = await submitted(() => routing.saveRoute(imported, { ...values, findNeighbor: true }))
  assert.deepEqual(edit.value, { find_neighbor: true })
  const [clear] = await submitted(() => routing.saveRoute(imported, { ...values, leaseFiles: [''] }))
  assert.deepEqual(clear.unset, ['dhcp_lease_files'])
})

test('default HTTP client choices are explicit tags and omitted references stay implicit until selected', async () => {
  const profile = source(
    item('route', 'route', {}),
    item('http_client', 'disabled', { tag: 'Disabled' }, { enabled: false }),
    item('http_client', 'custom', { tag: 'Downloads' }),
    item('http_client', 'client', { tag: 'HTTP Client' }),
  )
  const clients = choices.routeHttpClientChoices(profile)
  assert.deepEqual(clients.items, { Downloads: 'Downloads', 'HTTP Client': 'HTTP Client' })
  assert.equal(clients.inherited, 'Downloads')
  assert.equal(clients.placeholder, 'Downloads')
  assert.equal(clients.disabled, false)
  assert.equal(choices.routeHttpClientChoices(source()).disabled, true)
  const draft = routing.routeValues(profile)
  const [other] = await submitted(() => routing.saveRoute(profile, { ...draft, findProcess: true }))
  assert.deepEqual(other.value, { find_process: true })
  const [explicit] = await submitted(() => routing.saveRoute(profile, { ...draft, httpClient: 'Downloads' }))
  assert.deepEqual(explicit.value, { default_http_client: 'Downloads' })
})

test('remote rule sets inherit the route client without storing a copy of its tag', async () => {
  const set = item('rule_set', 'sites', { type: 'remote', tag: 'Sites', url: 'https://example.org/sites.srs' })
  const profile = source(
    item('route', 'route', { default_http_client: 'Downloads' }),
    item('http_client', 'client', { tag: 'HTTP Client' }),
    item('http_client', 'custom', { tag: 'Downloads' }), set,
  )
  const clients = choices.routeHttpClientChoices(profile)
  assert.equal(clients.inherited, 'Downloads')
  assert.equal(clients.items[clients.inherited], 'Downloads')
  const draft = sets.ruleSetValues(set)
  const [other] = await submitted(() => sets.saveRuleSet(profile, set, { ...draft, update_interval: '12' }))
  assert.deepEqual(other.value, { update_interval: '12h' })
  const [change] = await submitted(() => sets.saveRuleSet(profile, set, { ...draft, http_client: 'HTTP Client' }))
  assert.deepEqual(change.value, { http_client: 'HTTP Client' })
  const pinned = { ...set, value: { ...set.value, ...change.value } }
  const [clear] = await submitted(() => sets.saveRuleSet(profile, pinned, draft))
  assert.deepEqual(clear.unset, ['http_client'])
})

test('route settings retain an unknown HTTP client until the user chooses a replacement', async () => {
  const profile = source(
    item('route', 'route', { default_http_client: 'Missing' }),
    item('http_client', 'client', { tag: 'HTTP Client', version: 2 }),
  )
  const draft = routing.routeValues(profile)
  assert.equal(draft.httpClient, 'Missing')
  const [other] = await submitted(() => routing.saveRoute(profile, { ...draft, findProcess: true }))
  assert.deepEqual(other.value, { find_process: true })
  assert.deepEqual(other.unset, [])
  const [replace] = await submitted(() => routing.saveRoute(profile, { ...draft, httpClient: 'HTTP Client' }))
  assert.deepEqual(replace.value, { default_http_client: 'HTTP Client' })
})

test('route and dial resolvers include DNS servers with a detour and preserve resolver options', async () => {
  const remote = item('dns_server', 'remote', { type: 'https', tag: 'Remote', detour: 'Proxy' })
  const resolver = { server: 'local', timeout: '3s', rewrite_ttl: 0 }
  const profile = source(
    item('route', 'route', { default_domain_resolver: resolver }),
    item('dns_server', 'local', { type: 'local', tag: 'local' }), remote,
    item('dns_server', 'fake', { type: 'fakeip', tag: 'Fake' }),
    item('dns_server', 'off', { type: 'udp', tag: 'Off' }, { enabled: false }),
  )
  assert.deepEqual(domainResolverChoices(profile), { local: 'local', Remote: 'Remote' })
  assert.deepEqual(dialChoices(profile).resolvers, domainResolverChoices(profile))
  assert.deepEqual(dialChoices(profile, remote).resolvers, { local: 'local' })
  const draft = routing.routeValues(profile)
  assert.equal(draft.domainResolver, 'local')
  const [op] = await submitted(() => routing.saveRoute(profile, { ...draft, domainResolver: 'Remote' }))
  assert.deepEqual(op.value, { default_domain_resolver: { ...resolver, server: 'Remote' } })
})

test('DNS editor, dial selectors and rule-set references share native tags across modules', () => {
  const local = item('dns_server', 'server_1', { type: 'local', tag: 'LAN' })
  const remote = item('dns_server', 'server_2', { type: 'https', tag: 'Secure' })
  const sites = item('rule_set', 'set_1', { type: 'inline', tag: 'Sites' })
  const profile = source(local, remote, sites,
    item('dns_server', 'server_3', { type: 'fakeip', tag: 'Fake' }),
    item('dns_server', 'server_4', { type: 'local', tag: 'Off' }, { enabled: false }),
    item('dns_rule', 'rule_1', { type: 'logical', mode: 'and', server: 'Secure',
      rules: [{ preferred_by: 'LAN' }, { rule_set: ['Sites'] }] }))

  assert.deepEqual(dnsConfigServerChoices(profile), { LAN: 'LAN' })
  assert.deepEqual(dialChoices(profile, remote).resolvers, { LAN: 'LAN' })
  assert.equal(dnsRulesError(profile, dnsRules.readDnsRows(profile)), undefined)
  assert.deepEqual(servers.dnsServerUsers(profile, local), ['DNS 规则 1 条'])
  assert.deepEqual(sets.ruleSetUsers(profile, [], sites), ['DNS 规则 1 条'])
})

test('DNS insertion precedes FakeIP and metadata changes never overwrite rule content', async () => {
  const fake = item('dns_rule', 'f', { server: 'fakeip', query_type: ['A', 'AAAA'] }, { builtin: 'fakeip' })
  const profile = source(fake)
  const [row] = dnsRules.readDnsRows(profile)
  const custom = { id: 'new', rule: { action: 'reject', query_type: ['TXT'] }, enabled: true }
  const [add, order] = await submitted(() => dnsRules.writeDnsRows(profile, [custom, row]))
  assert.deepEqual(order, { action: 'order', kind: 'dns_rule', ids: [add.id, 'f'] })
  assert.deepEqual(add.value, custom.rule)
  assert.deepEqual(add.extra, { enabled: true })
  const [edit] = await submitted(() => dnsRules.writeDnsRows(profile, [{ ...row, enabled: false }]))
  assert.deepEqual(edit.value, {})
  assert.deepEqual(edit.extra, { enabled: false })
})

test('group membership uses tags and subscription settings never enter the kernel object', async () => {
  const node = item('outbound', 'node_1', { type: 'socks', tag: 'Local' })
  const profile = source(node)
  const v = groups.groupFields(null, 'Select')
  Object.assign(v, { outbounds: ['Local'], default: 'Local', hidden: true })
  Object.assign(v.subscription, { enabled: true, policy_path: 'https://example.invalid/sub' })
  const [add] = await submitted(() => groups.saveGroup(profile, null, false, v))
  assert.deepEqual(add.value, { type: 'selector', tag: 'Select', outbounds: ['Local'], default: 'Local' })
  assert.equal(add.extra.hidden, true)
  assert.deepEqual(add.extra.subscription, { ...v.subscription, update_interval: '24h' })
  assert.deepEqual(add.extra.members, v.members)
  const saved = item('outbound', add.id, add.value, add.extra)
  const [edit] = await submitted(() => groups.saveGroup(source(node, saved), saved, false, { ...v, hidden: false }))
  assert.deepEqual(edit.value, {})
  assert.deepEqual(edit.extra, { hidden: false })
  const [toggle] = await submitted(() => applyEdits(profile, config.setExtra(node, { enabled: false })))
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

test('TProxy owns udp_timeout in the listener and keeps the other UDP NAT options independent', async () => {
  const proxy = item('inbound', 'tproxy_test', {
    type: 'tproxy', tag: 'tp', listen_port: 7893, udp_timeout: '5m30s', udp_nat_max: 128,
  })
  const data = { items: [proxy], revision: 'test-revision' }
  const draft = device.inboundValues(data, proxy)
  assert.equal(draft.listener.udp_timeout, '330')
  assert(!Object.hasOwn(draft.udpNat, 'udp_timeout'))
  draft.udpNat.udp_mapping = 'address_dependent'
  const [nat] = await submitted(() => device.saveInbound(data, proxy, draft))
  assert.deepEqual(nat.value, { udp_mapping: 'address_dependent' })
  assert.deepEqual(nat.unset, [])

  const edited = device.inboundValues(data, proxy)
  edited.listener.udp_timeout = '-1'
  const errors = device.inboundErrors(data, proxy, edited)
  assert(errors.listener.udp_timeout)
  assert.equal(errors.udpNat, undefined)
  edited.listener.udp_timeout = '360.5'
  const [timeout] = await submitted(() => device.saveInbound(data, proxy, edited))
  assert.deepEqual(timeout.value, { udp_timeout: '360.5s' })
  assert.deepEqual(timeout.unset, [])
  for (const value of ['', '300']) {
    edited.listener.udp_timeout = value
    const [reset] = await submitted(() => device.saveInbound(data, proxy, edited))
    assert.deepEqual(reset.unset, ['udp_timeout'])
  }

  const fresh = device.inboundValues(data, null, 'tproxy')
  assert.equal(fresh.listener.udp_timeout, '300')
  const [created] = await submitted(() => device.saveInbound(data, null, fresh))
  assert(!Object.hasOwn(created.value, 'udp_timeout'))
})

test('TUN keeps its timeout in UDP NAT and Mixed accepts duration strings in its listener', async () => {
  const tun = item('inbound', 'tun', { type: 'tun', address: ['172.19.0.1/30'], udp_timeout: 360 })
  const mixed = item('inbound', 'mixed_test', { type: 'mixed', tag: 'm', listen_port: 7890, udp_timeout: 360 })
  const data = { items: [tun, mixed], revision: 'test-revision' }
  const t = device.inboundValues(data, tun)
  assert.equal(t.udpNat.udp_timeout, '360')
  t.udpNat.udp_timeout = '45'
  const [edit] = await submitted(() => device.saveInbound(data, tun, t))
  assert.deepEqual(edit.value, { udp_timeout: '45s' })
  const m = device.inboundValues(data, mixed)
  assert.equal(m.listener.udp_timeout, '360s')
  m.listener.udp_timeout = '8m'
  const [change] = await submitted(() => device.saveInbound(data, mixed, m))
  assert.deepEqual(change.value, { udp_timeout: '8m' })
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

test('saving a legacy cache-only profile also adds the required controller', async () => {
  const profile = source(item('cache_file', 'cache_file', { enabled: true, path: '/tmp/cache.db' }))
  const [controller, cache] = await submitted(() => experimental.saveExperimental(profile, { ...experimental.experimentalValues(profile), storeDns: true }))
  assert.equal(controller.kind, 'clash_api')
  assert.deepEqual(controller.value, { external_controller: '127.0.0.1:9090' })
  assert.equal(cache.kind, 'cache_file')
  assert.deepEqual(cache.value, { store_dns: true })
})

test('a DNS protocol switch uses only the new fields', async () => {
  const old = item('dns_server', 'test', { type: 'https', tag: 'Remote', server: '192.0.2.123', tls: { server_name: 'dns.example' }, path: '/query' })
  const [newServer] = await submitted(() => servers.saveDnsServer(source(old), old, { ...servers.dnsServerValues(old), type: 'local' }))
  assert.deepEqual(newServer.unset.sort(), ['path', 'server', 'tls'])
  assert.deepEqual(newServer.value, { type: 'local' })
})

test('concurrent writes report server revision conflicts without leaking operations into later saves', async () => {
  const fetch = globalThis.fetch
  const profile = source(item('log', 'log', { level: 'warn' }))
  const write = () => logConfig.saveLog(profile, { ...logConfig.logValues(profile), level: 'info' })
  try {
    let attempts = 0
    globalThis.fetch = async () => Response.json({ result: [0, ++attempts === 1
      ? { saved: true } : { error: 'revision_conflict' }] })
    await Promise.all([write(), assert.rejects(write(), /草稿仍然保留/)])
    assert.equal(attempts, 2)
  } finally {
    globalThis.fetch = fetch
  }
  const [op] = await submitted(write)
  assert.deepEqual(op.value, { level: 'info' })
})

test('turning off TLS or multiplex preserves previously configured fields', async () => {
  const tls = { enabled: true, server_name: 'node.example', alpn: ['h2'], future: true }
  const vless = item('outbound', 'vless', { tag: 'V', type: 'vless', tls })
  const draft = nodes.nodeValues(vless)
  draft.tls.enabled = false
  const [change] = await submitted(() => nodes.saveNode(source(vless), vless, false, draft))
  assert.deepEqual(change.value.tls, { ...tls, enabled: false })
  assert.deepEqual(change.unset, [])
  const multiplex = { enabled: true, protocol: 'smux', max_connections: 3 }
  const ss = item('outbound', 'ss', { tag: 'S', type: 'shadowsocks', multiplex })
  const ssDraft = nodes.nodeValues(ss)
  ssDraft.udp_over_tcp.enabled = true
  const [uot] = await submitted(() => nodes.saveNode(source(ss), ss, false, ssDraft))
  assert.deepEqual(uot.value.multiplex, { ...multiplex, enabled: false })
  assert.deepEqual(uot.unset, [])
  assert.equal(nodes.nodeOptions(nodes.nodeValues(null)).multiplex, undefined)
  const switched = nodes.switchProtocol(draft, 'socks', '')
  const [op] = await submitted(() => nodes.saveNode(source(vless), vless, false, switched))
  assert.ok(op.unset.includes('tls'))
})

test('only the none method permits an empty Shadowsocks password', () => {
  const ss = nodes.nodeValues(null, 'shadowsocks')
  ss.method = 'none'
  assert.equal(nodes.nodeErrors(ss, []).password, undefined)
  ss.method = 'aes-128-gcm'
  assert.ok(nodes.nodeErrors(ss, []).password)
})

test('node and group labels reserve the final names of filtered subscription nodes', async () => {
  const { copyName, subscriptionTags } = await import('@/lib/outbounds')
  const provider = item('outbound', 'sub', { type: 'selector', tag: 'Trip', default: 'A · HK01' }, {
    subscription: { enabled: true, policy_path: 'https://example.invalid/list', user_agent: 'example', external_policy_name_prefix: 'A' },
  })
  const profile = source(provider)
  const state = { nodes: { sub: [{ name: 'HK01', tag: 'A · HK01' }, { name: 'SG', tag: 'A · SG' }],
    other: [{ name: 'Trip 副本', tag: 'Trip 副本' }] }, members: { sub: ['A · HK01'] } }
  const reserved = subscriptionTags(state)
  const name = copyName(profile, 'Trip', reserved)
  assert.equal(name, 'Trip 副本 2')
  const copy = groups.groupFields(provider, name)
  const local = ['Trip']
  assert.match(groups.prefixError(copy, state.nodes.sub, local, reserved), /A · HK01/)
  assert.equal(groups.prefixError(copy, state.nodes.sub, local, subscriptionTags(state, provider.id)), undefined)
  const changed = groups.prefixChange(copy, 'B', state.nodes.sub)
  assert.equal(changed.default, 'B · HK01')
  assert.equal(groups.prefixError(changed, state.nodes.sub, local, reserved), undefined)
  const [op] = await submitted(() => groups.saveGroup(profile, provider, true, changed))
  assert.equal(op.value.default, 'B · HK01')
  assert.equal(op.extra.subscription.external_policy_name_prefix, 'B')
  const tag = 'A · SG'
  assert.match(groups.groupErrors({ ...copy, tag }, local, reserved).tag, /订阅节点/)
  assert.match(nodes.nodeErrors({ ...nodes.nodeValues(null), tag }, local, reserved).tag, /订阅节点/)
  const request = groups.memberDraft(changed, provider)
  assert.equal(request.source, 'sub')
  assert.equal('policy_path' in request || 'user_agent' in request, false)
  assert.equal(groups.memberDraft({ ...changed, subscription: { ...changed.subscription, policy_path: '' } }, provider).source, '')
})

test('subscription intervals allow manual mode and fractions of an hour, URLTest keeps HTTP', async () => {
  const value = { ...groups.groupFields(null, 'T'), type: 'urltest', url: 'http://example.org/check' }
  Object.assign(value.subscription, { enabled: true, policy_path: 'https://example.org/list', update_interval: '0.5' })
  assert.deepEqual(groups.groupErrors(value, []), {})
  const [op] = await submitted(() => groups.saveGroup(source(), null, false, value))
  assert.equal(op.extra.subscription.update_interval, '1800s')
  value.subscription.update_interval = '0'
  assert.equal(groups.groupErrors(value, []).update_interval, undefined)
  value.subscription.update_interval = '0.01'
  assert.ok(groups.groupErrors(value, []).update_interval)
})

test('subscription.enabled gates validation, projected nodes and updates independently from group membership', async () => {
  const fresh = groups.groupFields(null, 'Manual')
  assert.equal(fresh.subscription.enabled, false)
  assert.equal(fresh.subscription.update_interval, '24')
  assert.ok(groups.groupErrors(fresh, []).outbounds)
  fresh.subscription.enabled = true
  assert.ok(groups.groupErrors(fresh, []).policy_path)
  const members = { include_other_group: ['APAC'], include_all_proxies: true, policy_regex_filter: 'HK' }
  const subscription = { enabled: true, policy_path: 'https://example.invalid/feed', update_interval: '90m',
    external_policy_name_prefix: 'A', user_agent: 'test' }
  const section = item('outbound', 'source', { type: 'selector', tag: 'Source', outbounds: ['DIRECT'] }, {
    hidden: true, members, subscription, last_update: '123',
  })
  const p = source(section)
  const draft = groups.groupFields(section, 'Source')
  assert.equal(draft.subscription.update_interval, '1.5')
  assert.deepEqual(draft.members, members)
  assert.equal(groups.memberDraft(draft, section).source, 'source')
  draft.subscription.enabled = false
  assert.deepEqual(groups.groupErrors(draft, []), {})
  assert.equal(groups.memberDraft(draft, section).source, '')
  assert.equal(groups.prefixError(draft, [{ name: 'HK' }], ['A · HK'], new Set()), undefined)
  const [op] = await submitted(() => groups.saveGroup(p, section, false, draft))
  assert.deepEqual(op.value, {})
  assert.deepEqual(op.unset, [])
  assert.equal(op.extra.subscription.enabled, false)
  assert.equal(op.extra.enabled, undefined)
  assert.equal(op.extra.members, undefined)
  assert.equal(section.extra.subscription.enabled, true)
  const paused = { ...section, extra: { ...section.extra, subscription: { ...subscription, enabled: false } } }
  const resume = groups.groupFields(paused, 'Source')
  resume.subscription.enabled = true
  const [change] = await submitted(() => groups.saveGroup(source(paused), paused, false, resume))
  assert.equal(change.extra.subscription.enabled, true)
  assert.equal(change.extra.last_update, undefined)
  assert.deepEqual(groups.groupErrors({ ...draft, members: fresh.members, outbounds: [] }, []), {})
})

test('manual latency survives stale polls and out-of-order tests until a new measurement', async () => {
  const { latestDelay, recordTest } = await import('@/pages/policy/runtime/measurements')
  const history = { available: true, names: ['A'], groups: { G: { now: 'A' } }, delays: { A: 43 }, measuredAt: { A: 'old' } }
  const timeout = recordTest(new Map(), history, ['A'], {}, 2)
  assert.equal(latestDelay(history, timeout, 'A'), 0)
  assert.equal(latestDelay(history, timeout, 'G'), 0)
  const late = recordTest(timeout, history, ['A'], { A: 99 }, 1)
  assert.equal(latestDelay(history, late, 'A'), 0)
  assert.equal(latestDelay({ ...history, measuredAt: { A: 'new' } }, late, 'A'), 43)
  const success = recordTest(late, history, ['A'], { A: 82 }, 3)
  assert.equal(latestDelay(history, success, 'A'), 82)
  assert.equal(latestDelay({ ...history, delays: { A: 64 } }, success, 'A'), 64)
  assert.equal(latestDelay({ ...history, groups: { G: { now: 'G' } } }, success, 'G'), null)
})

test('only a single Mixed listener has an unambiguous activity shortcut', () => {
  const off = item('inbound', 'mixed_1', { type: 'mixed', tag: 'M' }, { enabled: false })
  const on = item('inbound', 'mixed_2', { type: 'mixed', tag: 'N' })
  assert.equal(primaryMixed({ items: [off] }), off)
  assert.equal(primaryMixed({ items: [off, on] }), undefined)
})

test('listener conflicts distinguish TCP, UDP, inactive listeners and effective TUN DNS', () => {
  const tun = item('inbound', 'tun', { type: 'tun', auto_route: true, tag: 'tun-in' })
  const tcp = item('inbound', 'tcp', { type: 'tproxy', tag: 'TCP', network: ['tcp'], listen: '127.0.0.1', listen_port: 7900 })
  const check = (items, port, network = '', ip = '127.0.0.1') => {
    const data = { items, revision: 'test-revision' }
    const draft = device.inboundValues(data, null, 'tproxy')
    draft.listener.listen = ip
    draft.listener.listen_port = String(port)
    draft.network = network
    return device.inboundErrors(data, null, draft).listener?.listen_port
  }
  assert.equal(check([tcp], 7900, 'udp'), undefined)
  assert.match(check([tcp], 7900, 'tcp'), /TCP/)
  assert.match(check([tcp], 7900), /TCP/)
  assert.equal(check([tcp], 7900, 'tcp', '127.0.0.2'), undefined)
  tcp.extra.enabled = false
  assert.equal(check([tcp], 7900), undefined)
  assert.match(check([tun], 1053), /DNS/)
  tun.extra.enabled = false
  assert.equal(check([tun], 1053), undefined)
  const occupied = item('inbound', 'mixed', { type: 'mixed', tag: 'PortUser', listen_port: 1053 })
  tun.value.address = ['172.19.0.1/30']
  assert.throws(() => device.validateActivation({ items: [tun, occupied] }, tun), /PortUser/)
  tun.extra.enabled = true
  tun.value.dns_mode = 'disabled'
  assert.equal(check([tun], 1053), undefined)
  delete tun.value.dns_mode
  const dns = item('inbound', 'dns', { type: 'direct', tag: 'dns-in', listen: '::', listen_port: 11053 })
  assert.equal(check([tun, dns], 1053), undefined)
  assert.match(check([tun, dns], 11053), /dns-in/)
})

test('inbound patches keep explicit false and preserve the format of untouched fields', async () => {
  const mixed = item('inbound', 'mixed_1', { type: 'mixed', tag: 'M', listen: '127.0.0.1', listen_port: 7900,
    tcp_fast_open: true, tls: { enabled: true, future: 3 }, users: [{ username: 'u', password: 'p' }] })
  const data = { items: [mixed], revision: 'test-revision' }
  const draft = device.inboundValues(data, mixed)
  draft.listener.tcp_fast_open = false
  draft.users = []
  const [op] = await submitted(() => device.saveInbound(data, mixed, draft))
  assert.deepEqual(op.value, { tcp_fast_open: false })
  assert.deepEqual(op.unset, ['users'])
})

test('optimistic switches retain timeout, cache capacity and other native options', async () => {
  const cached = item('dns', 'dns', { optimistic: { enabled: true, timeout: '12h', future: 'keep' }, cache_capacity: 4096 })
  const profile = source(cached)
  const [off] = await submitted(() => dns.saveDns(profile, { ...dns.dnsValues(profile), optimistic: false }))
  assert.deepEqual(off.value.optimistic, { enabled: false, timeout: '12h', future: 'keep' })
  assert.deepEqual(off.unset, [])
  const disabled = source(item('dns', 'dns', { optimistic: false, disable_cache: true, disable_expire: true, cache_capacity: 4096 }))
  const [on] = await submitted(() => dns.saveDns(disabled, { ...dns.dnsValues(disabled), optimistic: true }))
  assert.deepEqual(on.value, { optimistic: true })
  assert.deepEqual(on.unset.sort(), ['disable_cache', 'disable_expire'])
  const untouched = source(item('dns', 'dns', { optimistic: { enabled: false, timeout: '18h' } }))
  const [other] = await submitted(() => dns.saveDns(untouched, { ...dns.dnsValues(untouched), reverse_mapping: true }))
  assert.deepEqual(other.value, { reverse_mapping: true })
})

test('changing a custom local server checks nested DNS and routing conditions, not ordinary server references', async () => {
  const local = item('dns_server', 'custom', { type: 'local', tag: 'LAN' })
  const next = { ...servers.dnsServerValues(local), type: 'udp', server: '192.0.2.1', server_port: '53' }
  for (const [key, data] of [['preferred_by', ['LAN']], ['dns_search_domain', { LAN: ['lan'] }], ['dns_server_address', { LAN: ['192.0.2.0/24'] }]]) {
    for (const kind of key === 'preferred_by' ? ['dns_rule'] : ['dns_rule', 'route_rule']) {
      const profile = source(local, item(kind, 'rule', { type: 'logical', mode: 'and', rules: [
        { type: 'logical', mode: 'or', rules: [{ [key]: data }] },
      ] }))
      await assert.rejects(async () => servers.saveDnsServer(profile, local, next), new RegExp(key))
      assert.ok(servers.dnsServerUsers(profile, local).length)
    }
  }
  const profile = source(local, item('dns_rule', 'by-name', { server: 'LAN', query_type: ['A'] }))
  const [op] = await submitted(() => servers.saveDnsServer(profile, local, next))
  assert.equal(op.value.type, 'udp')
})

test('only FakeIP is built in, including when local still has the legacy marker', async () => {
  const local = item('dns_server', 'first', { type: 'local', tag: 'local' }, { builtin: 'local' })
  const pool = item('dns_server', 'second', { type: 'fakeip', tag: 'Pool', inet4_range: '198.18.0.0/15' }, { builtin: 'fakeip' })
  const custom = item('dns_server', 'third', { type: 'local', tag: 'LAN' })
  const reused = item('dns_server', 'fourth', { type: 'udp', tag: 'fakeip', server: '192.0.2.1' })
  const profile = source(local, pool, custom, reused)
  assert.deepEqual(servers.splitDnsServers(profile), { builtin: [pool], custom: [local, custom, reused] })
  assert.deepEqual(dns.dnsFinalChoices(profile), { local: 'local', LAN: 'LAN', fakeip: 'fakeip' })
  assert.deepEqual(domainResolverChoices(profile), { local: 'local', LAN: 'LAN', fakeip: 'fakeip' })
  assert.throws(() => servers.deleteDnsServer(profile, pool), /不能删除/)
  assert.throws(() => servers.saveDnsServer(profile, pool, { ...servers.dnsServerValues(pool), type: 'udp' }), /内置/)
  const [update] = await submitted(() => servers.saveDnsServer(profile, local, {
    ...servers.dnsServerValues(local), tag: 'System', prefer_go: true, neighbor_domain: ['.lan'], dial: { bind_interface: 'lo' },
  }))
  assert.deepEqual(update.value, { tag: 'System', prefer_go: true, neighbor_domain: ['.lan'], bind_interface: 'lo' })
  const renamed = { ...local, value: { ...local.value, ...update.value } }
  assert.equal(servers.isBuiltinServer(renamed), false)
  const referenced = source(item('dns', 'dns', { final: 'System' }),
    item('route', 'route', { default_domain_resolver: { server: 'System' } }), renamed, pool, reused)
  assert.match(servers.dnsServerUsers(referenced, renamed).join(' '), /final.*default_domain_resolver/)
  assert.throws(() => servers.deleteDnsServer(referenced, renamed), /final/)
  const [removed] = await submitted(() => servers.deleteDnsServer(source(renamed, reused, pool), renamed))
  assert.deepEqual(removed, { kind: 'dns_server', id: renamed.id, action: 'delete' })
  assert.equal(servers.fakeipValues(null).tag, 'Fake IP')
  const value = servers.fakeipValues(pool)
  const schema = servers.fakeipSchema(profile, pool)
  assert.ok(schema.safeParse(value).success)
  for (const patch of [{ tag: 'local' }, { tag: 'fakeip' }, { inet4_range: '' }, { inet4_range: '198.18.0.1/31' },
    { inet6_range: '2001:2::/64.5' }, { inet6_range: '2001:2::/127' }]) {
    assert.equal(schema.safeParse({ ...value, ...patch }).success, false)
  }
  const [rename] = await submitted(() => servers.saveFakeip(profile, pool, { ...value, tag: 'Pool2' }))
  assert.equal(rename.id, pool.id)
  assert.deepEqual(rename.value, { tag: 'Pool2' })
  assert.deepEqual(rename.unset, [])
})

test('saving DNS settings never edits the FakeIP object or adds a missing pool', async () => {
  const base = item('dns', 'dns', { optimistic: true })
  for (const profile of [source(base), source(base, item('dns_server', 'pool', { type: 'fakeip', tag: 'Pool' }))]) {
    const values = dns.dnsValues(profile)
    assert.equal(Object.hasOwn(values, 'fakeip'), false)
    const ops = await submitted(() => dns.saveDns(profile, { ...values, timeout: '20' }))
    assert.equal(ops.length, 1)
    assert.equal(ops[0].kind, 'dns')
    assert.deepEqual(ops[0].value, { timeout: '20s' })
  }
})

test('DNS tabs follow the transport and validation selects the first affected tab', () => {
  for (const type of ['local', 'udp', 'tcp']) assert.deepEqual(servers.dnsServerTabs(type), ['basic', 'dial'])
  for (const type of ['tls', 'quic', 'https', 'h3']) assert.deepEqual(servers.dnsServerTabs(type), ['basic', 'tls', 'dial'])
  const draft = { ...servers.dnsServerValues(null), type: 'https', server: '192.0.2.10',
    tls: { handshake_timeout: 'bad' }, dial: { connect_timeout: 'bad' } }
  const first = () => servers.dnsServerErrors(source(), null, draft).first
  assert.equal(first(), 'basic')
  draft.tag = 'Test'
  assert.equal(first(), 'tls')
  draft.type = 'udp'
  assert.equal(first(), 'dial')
  draft.dial = { connect_timeout: '5s' }
  assert.equal(first(), undefined)
  draft.type = 'https'
  assert.equal(first(), 'tls')
})

test('DNS final lists concrete servers and timeouts display in hours and seconds', async () => {
  const local = item('dns_server', 'sys', { type: 'local', tag: '系统 DNS' })
  const remote = item('dns_server', 'upstream', { type: 'quic', tag: 'alidns' })
  const off = item('dns_server', 'off', { type: 'udp', tag: 'Off' }, { enabled: false })
  const pool = item('dns_server', 'pool', { type: 'fakeip', tag: 'Fake IP' })
  const profile = source(item('dns', 'dns', { optimistic: true }), off, remote, pool, local)
  const values = dns.dnsValues(profile)
  assert.equal(values.final, 'alidns')
  assert.deepEqual(dns.dnsFinalChoices(profile), { alidns: 'alidns', '系统 DNS': '系统 DNS' })
  assert.equal(values.optimistic_timeout, '72')
  assert.equal(values.timeout, '10')
  const schema = dns.dnsSchema(dns.dnsFinalChoices(profile))
  assert.equal(schema.safeParse({ ...values, final: '' }).success, false)
  assert.equal(schema.safeParse({ ...values, timeout: '10s' }).success, false)
  assert.equal(schema.safeParse({ ...values, optimistic_timeout: '3d' }).success, false)
  const next = { ...values, final: '系统 DNS', optimistic_timeout: '1.5', timeout: '0.5' }
  assert.equal(schema.safeParse(next).success, true)
  const [op] = await submitted(() => dns.saveDns(profile, next))
  assert.deepEqual(op.value, { final: '系统 DNS', optimistic: { enabled: true, timeout: '1.5h' }, timeout: '0.5s' })
  const imported = source(item('dns', 'dns', { optimistic: { enabled: true, timeout: '3d' }, timeout: '500ms' }), local)
  const previous = dns.dnsValues(imported)
  assert.equal(previous.optimistic_timeout, '72')
  assert.equal(previous.timeout, '0.5')
  const [edit] = await submitted(() => dns.saveDns(imported, { ...previous, reverse_mapping: true }))
  assert.deepEqual(edit.value, { reverse_mapping: true })
  assert.deepEqual(edit.unset, [])
})

const emptyWireGuard = { general: {}, peers: {}, udpNat: {}, dial: {} }
function writeWireGuard(profile, section, value) {
  return saveEndpoint({ profile, section, id: section?.id ?? 'wg' },
    wireguard.wireguardOptions(wireguard.wireguardValues(section)), wireguard.wireguardOptions(value))
}
function writeTailscale(profile, id, section, value) {
  return saveEndpoint({ profile, section, id },
    tailscale.tailscaleOptions(tailscale.tailscaleValues(profile, id, section), section), tailscale.tailscaleOptions(value, section))
}

const wgPeer = {
  public_key: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAI=',
  allowed_ips: ['10.0.0.0/24', 'fd00::/64'],
}
const wgEndpoint = {
  type: 'wireguard', tag: 'Office', private_key: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE=',
  address: '10.0.0.1/32', peers: [wgPeer],
}

test('WireGuard creates a native endpoint with passive peers, UDP NAT and dial options', async () => {
  const profile = source()
  const v = wireguard.wireguardValues(null)
  assert.equal(v.mtu, '1408')
  assert.equal(v.udpNat.udp_timeout, '300')
  const initial = wireguard.wireguardErrors(profile, null, v)
  assert.deepEqual(Object.keys(initial.general), ['tag', 'private_key', 'address'])
  assert.ok(initial.peers.peers)
  const passive = wireguard.peerValues(wgPeer)
  assert.deepEqual(wireguard.peerErrors(passive), {})
  Object.assign(v, { tag: ' Office ', address: ['10.0.0.1/32', ' '], private_key: wgEndpoint.private_key,
    peers: [wireguard.savePeer(null, passive)], dial: { bind_interface: 'wan', detour: 'via' } })
  v.udpNat.udp_timeout = '75'
  v.udpNat.udp_mapping = 'address_dependent'
  v.udpNat.udp_nat_max = '800'
  assert.deepEqual(wireguard.wireguardErrors(profile, null, v), emptyWireGuard)
  const [op] = await submitted(() => writeWireGuard(profile, null, v))
  assert.equal(op.kind, 'endpoint')
  assert.deepEqual(op.value, { ...wgEndpoint, mtu: 1408, address: [wgEndpoint.address],
    bind_interface: 'wan', detour: 'via', udp_timeout: '75s', udp_nat_max: 800, udp_mapping: 'address_dependent' })
  assert.ok(wireguard.wireguardErrors(profile, null, v, new Set(['Office'])).general.tag)
  assert.ok(wireguard.wireguardErrors(source(item('outbound', 'n', { tag: 'Office' })), null, v).general.tag)
})

test('WireGuard checks keys, prefixes, ports and all three reserved bytes before saving', () => {
  const v = { ...wireguard.wireguardValues(null), tag: 'home', private_key: 'invalid', mtu: '-1',
    workers: '1.5', listen_port: '65536', address: ['10.0.0.2/33'], peers: [wgPeer] }
  const errors = wireguard.wireguardErrors(source(), null, v).general
  for (const key of ['private_key', 'mtu', 'listen_port', 'workers', 'address']) assert.ok(errors[key])
  const peer = { ...wireguard.peerValues(wgPeer), address: 'example.org', reserved: ['0', '128', '255'], port: '51820' }
  assert.deepEqual(wireguard.peerErrors(peer), {})
  assert.ok(wireguard.peerErrors(peer, [wgPeer]).public_key)
  for (const [key, input] of [['public_key', 'invalid'], ['pre_shared_key', 'bad'], ['port', '1.5'],
    ['address', 'invalid host'], ['address', '1.2.3.999'], ['allowed_ips', []], ['allowed_ips', ['::/129']],
    ['reserved', ['1', '', '3']], ['reserved', ['1', '256', '2']], ['persistent_keepalive_interval', '65536']])
    assert.ok(wireguard.peerErrors({ ...peer, [key]: input })[key], key)
  assert.deepEqual(wireguard.savePeer(null, peer).reserved, [0, 128, 255])
})

test('peer edits preserve untouched JSON, unknown fields and base64 reserved values', async () => {
  const p = { ...wgPeer, port: 1234, reserved: 'AAH/', future: false, pre_shared_key: wgEndpoint.private_key }
  const second = { ...wgPeer, public_key: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM=' }
  const native = { ...wgEndpoint, peers: [p, second], system: false, udp_timeout: '5m30s', other: { feature: true } }
  const section = item('endpoint', 'home', native)
  const profile = source(section)
  const v = wireguard.wireguardValues(section)
  const count = writes.length
  await writeWireGuard(profile, section, v)
  assert.equal(writes.length, count)
  assert.equal(v.udpNat.udp_timeout, '330')
  const peer = wireguard.peerValues(v.peers[0])
  assert.deepEqual(peer.reserved, ['0', '1', '255'])
  peer.pre_shared_key = ''
  peer.port = '1235'
  v.peers = [wireguard.savePeer(v.peers[0], peer), v.peers[1]]
  const [op] = await submitted(() => writeWireGuard(profile, section, v))
  const changed = { ...p, port: 1235 }
  delete changed.pre_shared_key
  assert.deepEqual(op.value, { peers: [changed, second] })
  assert.deepEqual(op.unset, [])
  assert.equal(native.peers[0].port, 1234)
})

test('endpoints are explicit, separate destinations and cannot select themselves as detours', () => {
  const wg = item('endpoint', 'office', wgEndpoint)
  const off = item('endpoint', 'paused', { ...wgEndpoint, tag: 'Off' }, { enabled: false })
  const group = item('outbound', 'group', { type: 'selector', tag: 'Group', outbounds: ['Office'] })
  const profile = source(wg, off, group, item('dns_rule', 'dns', { preferred_by: 'Office' }),
    item('route_rule', 'r', { type: 'logical', rules: [{ inbound: ['Office'] }] }))
  assert.deepEqual(profile.outbounds, [group])
  assert.deepEqual(profile.endpoints, [wg, off])
  assert.deepEqual(choices.outboundChoices(profile).find(g => g.title === '端点').items, [['Office', 'Office']])
  // Query cache updates can return separate objects for the same saved row.
  const opened = structuredClone(wg)
  assert.deepEqual(wireguard.wireguardErrors(profile, opened, wireguard.wireguardValues(opened)), emptyWireGuard)
  assert.deepEqual(dialChoices(profile, opened).outbounds, { Group: 'Group' })
  assert.deepEqual(dialChoices(profile, group).outbounds, { Office: 'Office' })
  assert.deepEqual(outboundUsers(profile, wg).groups, [group])
  assert.equal(outboundUsers(profile, wg).blockers.length, 1)
})

test('Tailscale instances have stable separate state directories and no implicit API or DNS writes', async () => {
  const p = source()
  const fresh = tailscale.tailscaleValues(p, 'id1', null)
  assert.equal(fresh.state_directory, '/etc/hako/tailscale/test/id1')
  assert.equal(fresh.udp_timeout, '300')
  assert.equal(fresh.ssh_server, false)
  assert.notEqual(tailscale.tailscaleValues(p, 'id2', null).state_directory, fresh.state_directory)
  assert.notEqual(tailscale.stateDirectory({ ...p, tailscale_base: '/etc/hako/tailscale/other/' }, 'id1'), fresh.state_directory)
  fresh.tag = 'LAN'
  const ops = await submitted(() => writeTailscale(p, 'id1', null, fresh))
  assert.deepEqual(ops, [{ action: 'add', kind: 'endpoint', id: 'id1', value: {
    type: 'tailscale', tag: 'LAN', state_directory: fresh.state_directory,
  } }])
  const s = item('endpoint', 'id1', { ...ops[0].value, auth_key: 'example', system_interface: false,
    udp_timeout: '2m30s', relay_server_port: 0, ssh_server: { enabled: true, disable_pty: true, custom: 1 },
    advertise_tags: 'tag:router', domain_resolver: { server: 'LAN', extra: 7 } })
  const active = source(s)
  const v = tailscale.tailscaleValues(active, s.id, s)
  assert.equal(v.relay_server_port, '0')
  assert.equal(v.udp_timeout, '150')
  assert.ok(tailscale.tailscaleErrors(active, null, { ...v, tag: 'different' }).general.state_directory)
  assert.deepEqual(tailscale.tailscaleErrors(active, s, v), { general: {}, routes: {}, network: {}, derp: {}, services: {}, dial: {} })
  v.tag = 'New LAN'
  v.ssh_server = false
  const [op] = await submitted(() => writeTailscale(active, s.id, s, v))
  assert.deepEqual(op.value, { tag: 'New LAN', ssh_server: { enabled: false, disable_pty: true, custom: 1 } })
  assert.deepEqual(op.unset, [])
  v.auth_key = ''
  v.relay_server_port = ''
  const [clear] = await submitted(() => writeTailscale(active, s.id, s, v))
  assert.deepEqual(clear.unset.sort(), ['auth_key', 'relay_server_port'])
})

test('Tailscale full form keeps network lists, seconds, SSH controls and native dial options', async () => {
  const p = source()
  const v = { ...tailscale.tailscaleValues(p, 'ts', null), tag: 'Mesh', hostname: 'hako-test',
    state_directory: '/etc/mesh', control_url: 'https://control.example.net', ephemeral: true, on_demand: true,
    accept_routes: true, exit_node: 'peer', exit_node_allow_lan_access: true, advertise_tags: ['tag:gateway', ''],
    advertise_routes: ['192.0.2.0/24', 'fd00::/64'], listen_port: '42123', relay_server_port: '0',
    relay_server_static_endpoints: ['192.0.2.5:4040', '[2001:db8::1]:5050'], system_interface: true,
    system_interface_name: 'ts-test', system_interface_mtu: '1280', udp_timeout: '50', ssh_server: true,
    disable_pty: true, disable_sftp: true, disable_forwarding: true, taildrop_directory: '/mnt/files',
    dial: { bind_interface: 'eth0', domain_resolver: 'System' } }
  assert.deepEqual(tailscale.tailscaleErrors(p, null, v), { general: {}, routes: {}, network: {}, derp: {}, services: {}, dial: {} })
  const [{ value }] = await submitted(() => writeTailscale(p, 'ts', null, v))
  assert.deepEqual(value.ssh_server, { enabled: true, disable_pty: true, disable_sftp: true, disable_forwarding: true })
  assert.deepEqual(value.advertise_tags, ['tag:gateway'])
  assert.equal(value.udp_timeout, '50s')
  assert.equal(value.relay_server_port, 0)
  assert.equal(value.listen_port, 42123)
  assert.equal(value.domain_resolver, 'System')
  assert.equal(value.dial, undefined)
  assert.equal(value.disable_sftp, undefined)
  const bad = tailscale.tailscaleErrors(p, null, { ...v, control_url: 'invalid', advertise_exit_node: true,
    advertise_routes: ['::/0'], listen_port: '65536', relay_server_static_endpoints: ['bad:23'], udp_timeout: '-1' })
  assert.ok(bad.general.control_url && bad.routes.exit_node && bad.routes.advertise_routes)
  assert.ok(bad.network.listen_port && bad.network.relay_server_static_endpoints && bad.network.udp_timeout)
})

test('Tailscale DNS uses only native endpoint options and follows server capability checks', async () => {
  const ep = item('endpoint', 'ts', { type: 'tailscale', tag: 'Home' })
  const wg = item('endpoint', 'wg', wgEndpoint)
  const other = item('endpoint', 'off', { type: 'tailscale', tag: 'Disabled' }, { enabled: false })
  const p = source(ep, wg, other)
  const v = { ...servers.dnsServerValues(null), tag: 'MagicDNS', type: 'tailscale', endpoint: 'Home',
    accept_default_resolvers: true, accept_search_domain: true, server: '192.0.2.1',
    dial: { detour: 'Office', connect_timeout: 'bad' }, tls: { enabled: true } }
  assert.deepEqual(servers.dnsServerTabs(v.type), ['basic'])
  assert.equal(servers.dnsServerErrors(p, null, v).first, undefined)
  for (const endpoint of ['', 'Office', 'Disabled', 'unknown'])
    assert.ok(servers.dnsServerErrors(p, null, { ...v, endpoint }).errors.basic.endpoint)
  const [{ value }] = await submitted(() => servers.saveDnsServer(p, null, v))
  assert.deepEqual(value, { type: 'tailscale', tag: 'MagicDNS', endpoint: 'Home', accept_default_resolvers: true, accept_search_domain: true })
  const dns = item('dns_server', 'tsdns', value)
  const binding = source(ep, wg, other, dns)
  assert.ok(servers.dnsServerErrors(binding, null, { ...v, tag: 'duplicate' }).errors.basic.endpoint)
  assert.deepEqual(dnsConfigServerChoices(binding), { MagicDNS: 'MagicDNS' })
  assert.equal(outboundUsers(binding, ep).blockers.length, 1)
  assert.deepEqual(domainResolverChoices(binding), { MagicDNS: 'MagicDNS' })
  assert.equal(dnsRulesError(binding, [{ enabled: true, rule: { preferred_by: 'MagicDNS', server: 'MagicDNS' } }]), undefined)
  assert.match(dnsRulesError(binding, [{ enabled: true, rule: { preferred_by: 'Home', server: 'MagicDNS' } }]), /preferred_by/)
  const row = item('dns_rule', 'rule', { preferred_by: 'MagicDNS', server: 'MagicDNS' })
  assert.throws(() => servers.saveDnsServer(source(ep, dns, row), dns, { ...v, type: 'udp' }), /preferred_by/)
})

test('preferred_by selects enabled endpoints for both route rule forms, independently of DNS tags', async () => {
  const p = source(item('endpoint', 'ts', { type: 'tailscale', tag: 'Home' }), item('endpoint', 'wg', wgEndpoint),
    item('endpoint', 'off', { type: 'tailscale', tag: 'Gone' }, { enabled: false }), item('dns_server', 'dns', { type: 'local', tag: 'System' }))
  assert.deepEqual(policy.endpointChoices(p), { Home: 'Home', Office: 'Office' })
  assert.deepEqual(policy.endpointChoices(p, 'tailscale'), { Home: 'Home' })
  const pref = { preferred_by: ['Home', 'Office'] }
  assert.deepEqual(matches.routeMatches.matchRows(pref), [pref])
  const draft = rules.ruleValues(p, null)
  const [plain] = await submitted(() => rules.saveRule(p, null, 'standard', { ...draft, conditions: [pref] }))
  assert.deepEqual(plain.value.preferred_by, pref.preferred_by)
  const logical = { type: 'logical', mode: 'and', rules: [pref, { network: 'tcp' }] }
  const [child] = await submitted(() => rules.saveRule(p, null, 'logical', { ...draft, conditions: [logical] }))
  assert.deepEqual(child.value.rules[0], logical)
  for (const name of ['System', 'Gone']) assert.throws(() => rules.saveRule(p, null, 'logical',
    { ...draft, conditions: [{ ...logical, rules: [{ preferred_by: name }] }] }), /preferred_by/)
})

test('the Tailscale login dialog accepts web sign-in URLs only', () => {
  assert.equal(loginURL('https://login.example.org/auth/token'), 'https://login.example.org/auth/token')
  assert.equal(loginURL('http://127.0.0.1:8888/auth/abc'), 'http://127.0.0.1:8888/auth/abc')
  for (const url of ['javascript:alert(1)', 'file:///a', '//host/login', 'https://user@example.org/login', 'https://', null])
    assert.equal(loginURL(url), undefined)
})

test('subscription endpoints appear in native reference pickers without becoming editable profile items', async () => {
  const tags = [
    { type: 'wireguard', tag: 'Lab · WG', source: 'provider' },
    { type: 'tailscale', tag: 'Lab · TS', source: 'provider' },
  ]
  const p = profileFrom({ ...source(), subscription_endpoints: tags })
  assert.equal(p.endpoints.length, 0)
  assert.equal(p.items.length, 0)
  assert.deepEqual(policy.endpointChoices(p), { 'Lab · WG': 'Lab · WG', 'Lab · TS': 'Lab · TS' })
  assert.deepEqual(policy.endpointChoices(p, 'tailscale'), { 'Lab · TS': 'Lab · TS' })
  assert.deepEqual(conditions.inboundChoices(p.endpointRefs), policy.endpointChoices(p))
  assert.deepEqual(dialChoices(p).outbounds, policy.endpointChoices(p))
  const state = { nodes: { provider: [...tags.map(s => ({ tag: s.tag, endpoint: s.type })), { tag: 'Other' }] } }
  assert.deepEqual(choices.outboundChoices(p, state), [
    { title: '节点', items: [['Other', 'Other']] },
    { title: '端点', items: [['Lab · WG', 'Lab · WG'], ['Lab · TS', 'Lab · TS']] },
  ])
  const dns = { ...servers.dnsServerValues(null), type: 'tailscale', tag: 'Magic', endpoint: 'Lab · TS' }
  assert.equal(servers.dnsServerErrors(p, null, dns).first, undefined)
  assert.equal(servers.dnsServerErrors(p, null, { ...dns, endpoint: 'Lab · WG' }).first, 'basic')
  const [op] = await submitted(() => rules.saveRule(p, null, 'standard', {
    ...rules.ruleValues(p, null), conditions: [{ preferred_by: ['Lab · WG'] }],
  }))
  assert.deepEqual(op.value.preferred_by, ['Lab · WG'])
})

test('endpoints and listeners reject tags in either direction, including inactive entries', () => {
  const ep = item('endpoint', 'wg', wgEndpoint, { enabled: false })
  const p = { ...source(ep), inbound_tags: ['Guest'] }
  const mixed = { ...device.inboundValues({ items: [] }, null), tag: 'Office' }
  assert.ok(device.inboundErrors({ items: [] }, null, mixed, p).tag)
  const draft = { ...wireguard.wireguardValues(ep), tag: 'Guest' }
  assert.match(wireguard.wireguardErrors(p, ep, draft).general.tag, /入站/)
  const ts = { ...tailscale.tailscaleValues(p, 'ts', null), tag: 'Guest' }
  assert.match(tailscale.tailscaleErrors(p, null, ts).general.tag, /入站/)
})

test('the server owns the Tailscale directory prefix and lexical aliases share one identity', () => {
  const ts = item('endpoint', 'ts', { type: 'tailscale', tag: 'home', state_directory: '/mnt/test/home/' })
  const p = { ...source(ts), tailscale_base: '/mnt/test/' }
  const v = tailscale.tailscaleValues(p, 'new', null)
  assert.equal(v.state_directory, '/mnt/test/new')
  for (const path of ['/mnt/test/./home', '//mnt/test/a/../home//', '/mnt//test/home']) {
    assert.ok(tailscale.tailscaleErrors(p, null, { ...v, state_directory: path }).general.state_directory)
  }
  assert.equal(tailscale.tailscaleErrors(p, null, v).general.state_directory, undefined)
})

test('Tailscale authentication distinguishes timeout, confirmed challenge and completion', async t => {
  const { requestAuth } = await import('@/pages/endpoints/tailscale/session')
  const replies = [{ error: 'API 请求超时' }, { pending: true }, { result: true }, { pending: true }]
  t.mock.method(globalThis, 'fetch', async () => Response.json({ result: [0, replies.shift()] }))
  await assert.rejects(requestAuth('test', 'ts', 'reauthenticate'), /超时/)
  assert.equal(await requestAuth('test', 'ts', 'reauthenticate'), 'pending')
  assert.equal(await requestAuth('test', 'ts', 'reauthenticate'), 'done')
  await assert.rejects(requestAuth('test', 'ts', 'logout'))
})

test('beta.4: connection rotation applies only to HTTP transports, Naive uses the native connection window', async () => {
  for (const version of ['1', '2', '3']) {
    const draft = clients.httpClientValues(null)
    draft.version = version
    draft.transport.connection_rotation_interval = '12m'
    const [op] = await submitted(() => clients.saveHttpClient(source(), null, draft))
    assert.equal(op.value.connection_rotation_interval, version === '1' ? undefined : '12m')
  }
  const http = nodes.nodeValues(null, 'http')
  Object.assign(http, { connection_rotation_interval: '3m', version: '2' })
  assert.equal(nodes.nodeOptions(http).connection_rotation_interval, '3m')
  http.version = '1'
  assert.equal(nodes.nodeOptions(http).connection_rotation_interval, undefined)
  for (const type of ['tuic', 'hysteria2'])
    assert.equal(nodes.nodeOptions({ ...nodes.nodeValues(null, type), connection_rotation_interval: '1m' }).connection_rotation_interval, undefined)
  const old = item('outbound', 'naive', { tag: 'N', type: 'naive', server: 'example.com', server_port: 443,
    quic: true, quic_session_receive_window: 10000 })
  const draft = nodes.nodeValues(old)
  assert.equal(draft.connection_receive_window, '10000')
  const [op] = await submitted(() => nodes.saveNode(source(old), old, false, draft))
  assert.equal(op.value.connection_receive_window, 10000)
  assert.deepEqual(op.unset, ['quic_session_receive_window'])
})

test('beta.4: route_only belongs to resolve and both new sniffer values are selectable', () => {
  const action = { action: 'resolve', route_only: true, server: 'local' }
  assert.deepEqual(actions.routeActionOptions(action), action)
  assert.equal(actions.changeRouteAction(action, 'route', 'DIRECT').route_only, undefined)
  assert.deepEqual(actions.routeActionErrors({ action: 'sniff', sniffer: ['wireguard', 'tailscale-disco'] }), {})
  for (const protocol of ['wireguard', 'tailscale-disco']) assert.ok(conditions.CONDITIONS.protocol.choices.includes(protocol))
})

test('beta.5: route, selector, dial and Clash references keep parameters and identify their owner', async () => {
  const west = { tag: 'Office', peer: 'West' }
  const east = { tag: 'Office', peer: 'East' }
  const endpoint = item('endpoint', 'office', { ...wgEndpoint, peers: [{ tag: 'West', public_key: wgPeer.public_key }] })
  const group = item('outbound', 'select', { type: 'selector', tag: 'WG', outbounds: [east, west], default: west })
  const rule = item('route_rule', 'r', { outbound: west, domain: 'test.org' })
  const profile = source(endpoint, group, item('route', 'route', { final: west }), rule,
    item('clash_api', 'clash_api', { external_ui_download_detour: west }), item('ntp', 'ntp', { detour: west }))
  assert.deepEqual(routing.routeValues(profile).final, west)
  assert.deepEqual(rules.ruleValues(profile, rule).action.outbound, west)
  assert.equal(rules.routeActionTarget(rule), 'Office · West')
  assert.deepEqual(experimental.experimentalValues(profile).uiDetour, west)
  assert.deepEqual(ntpConfig.ntpValues(profile).dial.detour, west)
  const usage = outboundUsers(profile, endpoint)
  assert.equal(usage.blockers.length, 4)
  assert.deepEqual(usage.groups, [group])
  const v = groups.groupFields(group, 'WG')
  assert.deepEqual(v.outbounds, [east, west])
  assert.deepEqual(Object.values(groups.defaultChoices(v.outbounds)), ['第一个成员', 'Office · East', 'Office · West'])
  const [op] = await submitted(() => groups.saveGroup(profile, group, false, { ...v, default: east }))
  assert.deepEqual(op.value, { default: east })
  assert.ok(groups.groupErrors({ ...v, outbounds: [east, east] }, []).outbounds)
})

test('beta.5: WireGuard tag and Tailscale DERP fields are native, optional and independently editable', async () => {
  const peer = { public_key: wgPeer.public_key, tag: 'West' }
  const editPeer = wireguard.peerValues(peer)
  assert.deepEqual(wireguard.peerErrors(editPeer), {})
  assert.deepEqual(JSON.parse(JSON.stringify(wireguard.savePeer(null, editPeer))), peer)
  assert.ok(wireguard.peerErrors(editPeer, [peer]).tag)
  const relay = { server: 'relay.test', tls: { server_name: 'name.test', future: true } }
  const section = item('endpoint', 'mesh', { type: 'tailscale', tag: 'Mesh', derp_servers: relay,
    derp_dialer: { detour: { tag: 'Office', peer: 'West' }, future: true }, wireguard_dialer: { bind_interface: 'wan' } })
  const profile = source(section)
  const v = tailscale.tailscaleValues(profile, 'mesh', section)
  assert.deepEqual(v.derp_servers, [relay])
  assert.deepEqual(tailscale.tailscaleErrors(profile, section, v).derp, {})
  assert.ok(tailscale.tailscaleErrors(profile, section, { ...v, derp_region: '9' }).derp.derp_region)
  const [op] = await submitted(() => writeTailscale(profile, 'mesh', section, { ...v, disable_control_derp_servers: true }))
  assert.deepEqual(op.value, { disable_control_derp_servers: true })
})
