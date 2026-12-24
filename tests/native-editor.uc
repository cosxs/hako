// Exercise the native editor on disposable documents, including fields that a
// particular core build may not implement. No real UCI file is ever committed.
'use strict';
import { cursor } from 'uci';
import { array, read_items, load_document, seed, TEMPLATES } from '../server/config/native.uc';
import { change_profile, change_settings, settings, item_view, default_dns_rules } from '../server/config/editor.uc';

const db = cursor(getenv('HAKO_CONFDIR'), getenv('HAKO_SAVEDIR')) ?? die('UCI cursor failed');
const name = 'editor_test';
const doc = load_document(TEMPLATES + '/default.json');
seed(db, name, doc);

function view() {
  return { items: map(read_items(db, name, doc), item_view) };
}

/** @param {string} kind */
function items(kind) {
  return filter(view().items, (row) => row.kind == kind);
}

/** @param {array} ops */
function edit(ops) {
  return change_profile(db, name, doc, ops);
}

/** @param {object} op */
function rejected(op) {
  let failed = false;
  const before = sprintf('%J', [ doc, view() ]);
  try { edit([ op ]); }
  catch (e) { failed = true; }
  if (!failed || before != sprintf('%J', [ doc, view() ])) die('invalid patch was not rejected');
}

const outbounds = items('outbound');
if (length(outbounds) != 2 || outbounds[0].id != 'direct' || outbounds[1].id != 'global' ||
    !outbounds[0].extra.hidden || !outbounds[1].extra.hidden ||
    outbounds[0].value.tag != 'DIRECT' || join(',', outbounds[1].value.outbounds) != 'DIRECT')
  die('new profiles should contain only built-in DIRECT and Global');
const controllers = load_document(sourcepath(0, true) + '/clash-controller.json');
const clash = items('clash_api')[0];
if (clash.value.external_controller !== '127.0.0.1:9090') die('missing default Clash API address');
const changeController = { kind: 'clash_api', action: 'set', id: clash.id };
for (let address in [ ...controllers.invalid, null, 9090, true, [] ])
  rejected({ ...changeController, value: { external_controller: address } });
rejected({ ...changeController, unset: [ 'external_controller' ] });
for (let address in controllers.valid)
  edit([ { ...changeController, value: { external_controller: address } } ]);
edit([ { ...changeController, value: { external_controller: '127.0.0.1:9090' }, unset: [ 'secret' ] } ]);
if (('secret' in doc.experimental.clash_api)) die('Clash API secret must remain optional');

if (items('dns')[0].value.rules || items('dns')[0].value.servers || items('route')[0].value.rule_set ||
    items('route')[0].value.rules || length(items('inbound')) != 1 || length(items('route_rule')) != 6)
  die('child collections must have a single owner');

const log = items('log')[0], client = items('http_client')[0];
if (client.value.tag != 'HTTP Client' || doc.route.default_http_client != client.value.tag)
  die('the template must reference its HTTP client by tag');
const dns = items('dns_rule'), route = items('route_rule');
edit([
  { kind: 'log', id: log.id, action: 'set', value: { timestamp: false } },
  { kind: 'ntp', id: 'ntp', action: 'set', value: { enabled: false, server_port: 125, tcp_fast_open: true } },
  { kind: 'cache_file', id: 'cache_file', action: 'set', value: { buffer_size: 2097152 } },
  { kind: 'service', id: 'api', action: 'add', value: { type: 'api', listen: '127.0.0.1', listen_port: 9091,
      dashboard: { enabled: true, http_client: 'HTTP Client', extra_test_key: false } } },
]);
if (doc.log.timestamp !== false || doc.ntp.server_port !== 125 || doc.ntp.tcp_fast_open !== true ||
    doc.experimental.cache_file.buffer_size !== 2097152 || !items('service')[0].extra.enabled ||
    ('enabled' in doc.services[0])) die('native primitive types or metadata');
rejected({ action: 'set', kind: 'service', id: 'api', extra: { enabled: false } });
rejected({ action: 'set', kind: 'route', id: 'route', value: { rules: [] } });
rejected({ action: 'set', kind: 'dns', id: 'dns', value: { servers: [] } });
rejected({ action: 'set', kind: 'ntp', id: 'ntp', values: { enabled: '1' } });
rejected({ action: 'delete', kind: 'http_client', id: client.id });
rejected({ action: 'delete', kind: 'route_rule', id: route[0].id });
rejected({ action: 'set', kind: 'outbound', id: 'global', value: { tag: 'Renamed' } });
rejected({ action: 'order', kind: 'dns_rule', ids: [ dns[1].id, dns[0].id ] });
rejected({ action: 'add', kind: 'outbound', id: 'group', value: {
  type: 'selector', tag: 'Group', outbounds: [ 'DIRECT' ], policy_path: 'forbidden' } });
rejected({ action: 'set', kind: 'dns_rule', id: dns[0].id, extra: { builtin: 'fakeip' } });
for (let rule in [ dns[0], route[4] ]) {
  if (('comment' in rule.extra)) die('unexpected rule comment in template');
  rejected({ action: 'set', kind: rule.kind, id: rule.id, extra: { comment: 'retired' } });
}

// New route rules lead the custom list regardless of kind. Edits keep their position.
const normal = { action: 'add', kind: 'route_rule', id: 'first_normal',
  value: { rule_set: [ 'geoip-cn' ], rule_set_ip_cidr_match_source: true, outbound: 'DIRECT' } };
const logical = { action: 'add', kind: 'route_rule', id: 'first_logical',
  value: { type: 'logical', mode: 'and', rules: [ { port: 443 } ], action: 'reject' } };
edit([ normal ]);
if (items('route_rule')[4].id != normal.id) die('new normal rule must precede custom rules');
edit([ logical ]);
edit([ { action: 'set', kind: 'route_rule', id: normal.id, value: { invert: true } } ]);
const inserted = items('route_rule');
const expected = map(route, (row) => row.id);
splice(expected, 4, 0, logical.id, normal.id);
if (join(',', map(inserted, (row) => row.id)) != join(',', expected) ||
    doc.route.rules[4].type != 'logical' || !doc.route.rules[5].invert || !doc.route.rules[5].rule_set_ip_cidr_match_source)
  die('new route rules must follow built-ins and preserve existing order');
edit([ { action: 'delete', kind: 'route_rule', id: logical.id },
       { action: 'delete', kind: 'route_rule', id: normal.id } ]);

// A rule's extra information and ID follow the rule, even after a content
// change followed by inserting the original condition again.
const old = route[4];
edit([
  { kind: 'route_rule', id: old.id, action: 'set', value: { domain_suffix: [ 'edited.test' ] }, unset: [ 'rule_set' ], extra: { enabled: false } },
  { kind: 'route_rule', id: 'manual_rule', action: 'add', value: old.value },
  { kind: 'route_rule', action: 'order', ids: [ 'manual_rule', route[5].id, old.id ] },
  { kind: 'dns_rule', id: 'custom_dns', action: 'add', value: { type: 'logical', mode: 'or',
      rules: [ { query_type: [ 28, 'A' ] }, { type: 'logical', mode: 'and', rules: [ { domain: 'x.test' } ] } ],
      action: 'reject' }, extra: { enabled: false } },
  { kind: 'dns_rule', action: 'order', ids: [ 'custom_dns', dns[0].id, dns[1].id ] },
]);
const ordered = items('route_rule'), custom = items('dns_rule')[0];
if (ordered[0].id != route[0].id || ordered[4].id != 'manual_rule' || ordered[6].id != old.id ||
    ordered[6].extra.enabled !== false || !ordered[4].extra.enabled ||
    custom.extra.enabled !== false || custom.value.rules[0].query_type[0] !== 28 ||
    custom.value.rules[1].rules[0].domain != 'x.test' || ('comment' in custom.value))
  die('native rules lost order or metadata');

edit([ { kind: 'dns_rule', action: 'restore' } ]);
if (length(doc.dns.rules) != 2 || length(doc.route.rules) != 7 || doc.dns.rules[1].rewrite_ttl !== 30 ||
    items('dns_rule')[1].extra.builtin != 'fakeip') die('DNS reset touched other config');
rejected({ kind: 'route_rule', action: 'restore' });
if (items('route_rule')[0].extra.builtin != 'sniff' || doc.route.rules[2].clash_mode != 'Direct' ||
    doc.route.rules[2].outbound != 'DIRECT' || doc.route.rules[4].outbound != 'DIRECT' ||
    doc.route.rules[5].outbound != 'DIRECT') die('unexpected default route targets');

const systemDns = items('dns_server')[0], pool = items('dns_server')[1];
if (systemDns.value.tag != 'System DNS' || systemDns.extra.builtin || pool.value.tag != 'Fake IP' ||
    doc.dns.rules[1].server != pool.value.tag || doc.dns.final != systemDns.value.tag ||
    doc.route.default_domain_resolver != systemDns.value.tag)
  die('default DNS server labels or references');
rejected({ kind: 'dns_server', action: 'delete', id: systemDns.id });
edit([ { kind: 'dns_server', action: 'set', id: systemDns.id, value: {
  tag: 'System', prefer_go: true, neighbor_domain: [ '.lan' ], bind_interface: 'lo' } } ]);
const renamed = items('dns_server')[0];
if (renamed.extra.builtin || renamed.id != systemDns.id || renamed.value.tag != 'System' ||
    !renamed.value.prefer_go || renamed.value.neighbor_domain[0] != '.lan' || renamed.value.bind_interface != 'lo' ||
    doc.dns.final != 'System' || doc.route.default_domain_resolver != 'System') die('local DNS role, fields or resolver lost after rename');
rejected({ kind: 'dns_server', action: 'delete', id: pool.id });
rejected({ kind: 'dns_server', action: 'set', id: pool.id, value: { type: 'udp' } });
const poolRule = items('dns_rule')[1];
const dnsBefore = sprintf('%J', doc.dns);
for (let enabled in [ false, true ]) {
  edit([
    { kind: 'dns_rule', action: 'set', id: poolRule.id, extra: { enabled } },
    { kind: 'dns_server', action: 'set', id: pool.id, extra: { enabled } }
  ]);
  if (items('dns_server')[1].extra.enabled !== enabled || items('dns_rule')[1].extra.enabled !== enabled ||
      items('dns_rule')[1].extra.builtin != 'fakeip' || sprintf('%J', doc.dns) != dnsBefore)
    die('DNS toggle changed native configuration or lost state');
  rejected({ kind: 'dns_server', action: 'delete', id: pool.id });
}
edit([ { kind: 'dns_server', action: 'set', id: pool.id, value: { tag: 'Pool', inet4_range: '198.19.0.0/16' } } ]);
if (doc.dns.rules[1].server != 'Pool') die('renamed FakeIP target');
edit([ { kind: 'dns_server', action: 'add', id: 'ordinary', value: { type: 'udp', tag: 'Fake IP', server: '192.0.2.1' } } ]);
const dnsPreview = default_dns_rules(items('dns_server'));
edit([ { kind: 'dns_rule', action: 'restore' } ]);
if (dnsPreview[1].value.server != 'Pool' || doc.dns.rules[1].server != 'Pool' ||
    doc.dns.servers[1].inet4_range != '198.19.0.0/16' || doc.dns.rules[1].rewrite_ttl !== 30)
  die('DNS rule restore used the wrong pool');
for (let current in [ [], [ { kind: 'dns_server', extra: { enabled: '0' }, value: { type: 'fakeip', tag: 'off' } } ] ]) {
  let failed = false;
  try { default_dns_rules(current); } catch (e) { failed = true; }
  if (!failed) die('restore allowed without an active FakeIP server');
}

// Retarget both defaults before removing the former system resolver.
edit([
  { kind: 'dns', action: 'set', id: 'dns', value: { final: 'Fake IP' } },
  { kind: 'route', action: 'set', id: 'route', value: { default_domain_resolver: 'Fake IP' } },
  { kind: 'dns_server', action: 'delete', id: systemDns.id }
]);
if (length(items('dns_server')) != 2 || doc.dns.final != 'Fake IP' || doc.route.default_domain_resolver != 'Fake IP')
  die('local server could not be removed after retargeting');

// A separately named local resolver is editable and has ordinary references.
edit([ { kind: 'dns_server', action: 'add', id: 'custom_local', value: { type: 'local', tag: 'custom' } } ]);
const local = filter(items('dns_server'), (s) => s.id == 'custom_local')[0];
edit([
  { kind: 'route', action: 'set', id: 'route', value: {
      default_domain_resolver: { server: 'custom', rewrite_ttl: 0 } } },
  { kind: 'dns', action: 'set', id: 'dns', value: { final: 'custom' } },
  { kind: 'ntp', action: 'set', id: 'ntp', value: { domain_resolver: 'custom' } },
  { kind: 'http_client', action: 'set', id: client.id, value: {
      domain_resolver: { server: 'custom', timeout: '10s' }, headers: { http_client: 'HTTP Client' } } },
  { kind: 'dns_rule', action: 'add', id: 'lookup', value: { server: 'custom', preferred_by: 'custom',
      dns_server_address: { custom: ['192.0.2.1'] }, dns_search_domain: { custom: 'home' } } },
]);
edit([
  { kind: 'dns_server', action: 'set', id: local.id, value: { tag: 'lan' } },
  { kind: 'http_client', action: 'set', id: client.id, value: { tag: 'changed-client' } },
]);
if (doc.ntp.domain_resolver != 'lan' || doc.route.default_domain_resolver.server != 'lan' ||
    doc.route.default_domain_resolver.rewrite_ttl !== 0 || doc.dns.final != 'lan' ||
    doc.http_clients[0].domain_resolver.server != 'lan' || doc.dns.rules[2].server != 'lan' ||
    doc.dns.rules[2].preferred_by != 'lan' || doc.dns.rules[2].dns_search_domain.lan != 'home' ||
    doc.dns.rules[2].dns_server_address.lan[0] != '192.0.2.1' || ('custom' in doc.dns.rules[2].dns_search_domain) ||
    doc.route.default_http_client != 'changed-client' || doc.services[0].dashboard.http_client != 'changed-client' ||
    doc.services[0].dashboard.extra_test_key !== false || doc.http_clients[0].headers.http_client != 'HTTP Client')
  die('native DNS and client references');
rejected({ kind: 'dns_server', action: 'set', id: local.id, value: { type: 'udp', server: '192.0.2.5' } });
for (let key in [ 'listen', 'listen_port' ])
  rejected({ action: 'set', kind: 'service', id: 'api', unset: [ key ] });
rejected({ action: 'add', kind: 'service', id: 'blank', value: { type: 'api' } });
rejected({ action: 'set', kind: 'service', id: 'api', value: { listen_port: 0 } });
edit([ { action: 'add', kind: 'service', id: 'second', value: { type: 'api', listen: '::1', listen_port: 9001 } } ]);
edit([ { action: 'delete', kind: 'service', id: 'api' } ]);
if (length(doc.services) != 1 || doc.services[0].listen_port != 9001 || !items('service')[0].extra.enabled)
  die('deleting one API must keep the other service and its metadata');
edit([ { action: 'delete', kind: 'service', id: 'second' } ]);
if (('services' in doc) || length(items('service'))) die('deleted API survived in the profile');
rejected({ action: 'delete', kind: 'log', id: log.id });
change_settings(db, { logs: { retention_days: '12' }, router: { bypass_user: [ 'dnsmasq', 'nobody' ] } });
const prefs = settings(db);
if (prefs.logs.retention_days !== '12' || length(prefs.router.bypass_user) != 2 || prefs.main)
  die('plugin settings scope');
let blocked = false;
try { change_settings(db, { main: { profile: 'other' } }); } catch (e) { blocked = true; }
if (!blocked) die('unlisted settings accepted');
change_settings(db, { update: { enabled: '0', interval: '12' } });
const schedule = settings(db).update;
if (schedule.enabled != '0' || schedule.interval != '12') die('plugin update settings');
for (let update in [{ enabled: 'yes' }, { interval: '0' }, { interval: '2h' }, { interval: ['1'] }]) {
  blocked = false;
  try { change_settings(db, { update }); } catch (e) { blocked = true; }
  if (!blocked) die('invalid update settings accepted');
}
change_settings(db, { latency: { url: 'https://example.org/check' } });
for (let url in [ 'http://example.org', 'https://', 'https:///bad', 'https://a b' ]) {
  blocked = false;
  try { change_settings(db, { latency: { url } }); } catch (e) { blocked = true; }
  if (!blocked) die('invalid latency URL accepted');
}
change_settings(db, { latency: { url: '' } });
// An endpoint can be a source and a destination. DNS preferred_by still
// names a DNS server, even when the two tags happen to be identical.
const wg = { kind: 'endpoint', id: 'wg' };
const peer = { public_key: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAI=' };
const tunnel = { type: 'wireguard', tag: 'lan', address: '10.22.0.1/32',
  private_key: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE=', peers: [ peer ], domain_resolver: 'lan' };
for (let patch in [ { type: 'unknown' }, { tag: 'tun-in' }, { address: [] }, { address: [ '::1/129' ] },
  { private_key: 'invalid' }, { peers: [] }, { peers: [ { ...peer, reserved: [ 1, 2, 256 ] } ] },
  { peers: [ { ...peer, tag: '' } ] }, { enabled: true } ])
  rejected({ ...wg, action: 'add', value: { ...tunnel, ...patch }, extra: { enabled: false } });
edit([ { ...wg, action: 'add', value: tunnel, extra: { enabled: false } } ]);
if (items('endpoint')[0].extra.enabled || ('enabled' in doc.endpoints[0])) die('endpoint switch scope');
edit([
  { ...wg, action: 'set', extra: { enabled: true } },
  { kind: 'route_rule', action: 'add', id: 'wg_match', value: { type: 'logical', mode: 'or',
    rules: [ { inbound: 'lan' }, { preferred_by: [ 'lan' ] } ], outbound: 'lan' } },
  { kind: 'outbound', action: 'add', id: 'wg_selector', value: { type: 'selector', tag: 'via',
    outbounds: [ 'lan', 'DIRECT' ], default: 'lan' } },
  { kind: 'http_client', action: 'set', id: client.id, value: { detour: 'lan' } },
  { kind: 'route', action: 'set', id: 'route', value: { final: 'lan' } },
  { kind: 'dns_rule', action: 'set', id: 'lookup', value: { inbound: [ 'lan' ] } }
]);
edit([ { ...wg, action: 'set', value: { tag: 'office' } } ]);
const via = filter(array(doc.outbounds), (v) => v.tag == 'via')[0];
const matchRule = filter(array(doc.route.rules), (v) => v.outbound == 'office')[0];
if (items('endpoint')[0].id != 'wg' || !items('endpoint')[0].extra.enabled || doc.endpoints[0].domain_resolver != 'lan' ||
    doc.http_clients[0].detour != 'office' || doc.route.final != 'office' || doc.dns.rules[2].inbound[0] != 'office' ||
    doc.dns.rules[2].preferred_by != 'lan' || matchRule.rules[0].inbound != 'office' ||
    matchRule.rules[1].preferred_by[0] != 'office' || via.default != 'office' || via.outbounds[0] != 'office')
  die('endpoint rename scope');
rejected({ ...wg, action: 'delete' });
print('ok   native snapshots, settings, metadata, nested rules, restore, tags and conflicts\n');

// A peer rename follows the public key. Two selections of a single endpoint
// must remain distinct in nested references and Clash API settings.
const peerA = { tag: 'east', public_key: peer.public_key };
const peerB = { tag: 'west', public_key: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM=' };
const endpointEdit = { ...wg, action: 'set' };
for (let peers in [[peerA, { ...peerB, tag:'east' }], [{ ...peer, tag:'  ' }]])
  rejected({ ...endpointEdit, value:{ peers } });
const selected = { tag: 'office', peer: 'west' };
edit([
  { ...endpointEdit, value: { peers: [peerA, peerB] } },
  { ...changeController, value: { external_ui_download_detour: selected } },
  { kind: 'ntp', id: 'ntp', action: 'set', value: { detour: selected } },
  { kind: 'route', action: 'set', id: 'route', value: { final: selected } },
  { kind: 'route_rule', action: 'set', id: 'wg_match', value: { outbound: selected } },
  { kind: 'outbound', action: 'set', id: 'wg_selector', value: { outbounds: [{tag:'office', peer:'east'}, selected], default: selected } }
]);
edit([{ ...endpointEdit, value:{ tag:'branch', peers:[peerA, { ...peerB, tag:'new-west' }] } }]);
const selector = filter(array(doc.outbounds), v => v.tag == 'via')[0];
const routeRef = filter(array(doc.route.rules), v => v.outbound?.peer)[0].outbound;
for (let value in [doc.experimental.clash_api.external_ui_download_detour, doc.ntp.detour, doc.route.final,
    routeRef, selector.outbounds[1], selector.default])
  if (value?.tag != 'branch' || value.peer != 'new-west') die('lost peer reference: ' + sprintf('%J', value));
if (selector.outbounds[0].peer != 'east') die('unrelated peer changed');
rejected({ ...endpointEdit, value:{ peers:[peerA] } });
print('ok   endpoint reference objects, peer rename and removal\n');

// DERP and the API share a single native services array. Keep unrelated services
// and unedited nested fields when either side changes.
const other = { type: 'ssm-api', tag: 'other-service', custom: { keep: true } };
doc.services = [other];
const derp = { type: 'derp', tag: 'relay', listen: '127.0.0.1', listen_port: 15443,
  tls: { enabled: true, insecure: true }, config_path: 'relay.key', stun: 13478,
  verify_client_endpoint: ['ts-test'], verify_client_url: ['https://example.org/check',
    { url: 'https://example.org/auth', tag: doc.http_clients[0].tag }],
  mesh_with: [{server:'localhost',server_port:443,detour:'via',domain_resolver:'lan'}], mesh_psk_file:'mesh.key' };
const addDerp = { action: 'add', kind: 'service', id: 'relay' };
for (let patch in [ { type: 'unsupported' }, { config_path: '' }, { tls: { enabled: false } }, { listen_port: 0 } ])
  rejected({ ...addDerp, value: { ...derp, ...patch } });
edit([
  { action:'add', kind:'endpoint', id:'tail_test', value:{ type:'tailscale', tag:'ts-test' } },
  { action:'add', kind:'service', id:'local_api', value:{type:'api',listen:'127.0.0.1',listen_port:19092} },
  { ...addDerp, value: derp }
]);
edit([
  { action:'set', kind:'endpoint', id:'tail_test', value:{tag:'ts-renamed'} },
  { action:'set', kind:'http_client', id:client.id, value:{tag:'verifier'} },
  { action:'set', kind:'outbound', id:'wg_selector', value:{tag:'mesh-egress'} }
]);
const relay = doc.services[2] ?? die('missing DERP service');
if (relay.verify_client_endpoint[0] != 'ts-renamed' || relay.verify_client_url[1].tag != 'verifier' ||
    relay.mesh_with[0].detour != 'mesh-egress' || relay.stun != 13478 || !doc.services[0]?.custom?.keep)
  die('DERP reference rewrite or native option preservation failed');
rejected({ action:'delete', kind:'endpoint', id:'tail_test' });
edit([{...addDerp, action:'set', extra:{ enabled:false }}]);
if (items('service')[2].extra.enabled || 'enabled' in doc.services[2]) die('DERP toggle scope');
edit([{...addDerp, action:'delete'}]);
if (length(doc.services) != 2 || doc.services[0]?.tag != other.tag || doc.services[1]?.type != 'api') die('deleting DERP affected other services');
print('ok   DERP native services, API isolation and references\n');
