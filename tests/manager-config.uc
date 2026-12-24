'use strict';
import * as fs from 'fs';
import { connect } from 'ubus';
import { document } from '../server/config/model.uc';
import { core_version } from '../server/core/process.uc';

const dir = ARGV[0], client = connect(dir + '/bus.sock', 15) ?? die('ubus connection failed');
/**
 * @param {boolean} ok
 * @param {string} msg
 */
function check(ok, msg) { if (!ok) die(msg); }
/**
 * @param {string} method
 * @param {object} [params]
 * @param {boolean} [error]
 */
function call(method, params, error) {
  const res = client.call('luci.hako', method, params ?? {}) ?? die(method + ': ' + client.error());
  check(error ? !!res.error : !res.error, method + ': ' + (res.message ?? res.error ?? 'unexpected success'));
  return res;
}
function view() { return call('config_read', { scope: 'profile' }); }
/**
 * @param {string} method
 * @param {object} data
 * @param {boolean} [error]
 */
function mutate(method, data, error) {
  return call(method, { revision: view().revision, ...data }, error);
}
/**
 * @param {array} ops
 * @param {boolean} [error]
 */
function edit(ops, error) {
  return mutate('config_save', { scope: 'profile', profile: view().name, ops }, error);
}
/**
 * @param {array} rows
 * @param {function} predicate
 */
function matching(rows, predicate) {
  if (type(rows) != 'array') die('expected a list in the configuration response');
  return filter(rows, predicate);
}
/**
 * @param {string} kind
 * @param {string} [tag]
 */
function item(kind, tag) {
  return matching(view().items, i => i.kind == kind && (!tag || i.value.tag == tag))[0];
}
/** @param {string} [name] */
function preview(name) { return document(call('config_preview', { profile: name || view().name }).content); }
/**
 * @param {{task_id: string}} task
 * @param {boolean} [fail]
 */
function wait_task(task, fail) {
  for (let i = 0; i < 120; i++) {
    const r = client.call('luci.hako', 'task_status', { task_id: task.task_id });
    if (r && r.state in ['failed', 'succeeded']) {
      check((r.state == 'failed') == !!fail, 'unexpected task result ' + sprintf('%J', r));
      return r;
    }
    sleep(80);
  }
  die('task timeout');
}
const original = view().name;
const name = mutate('profile_create', { title: 'QA-Config' }).name;
mutate('profile_use', { profile: name });
check(view().name == name, 'wrong profile');
const raw = document(call('profile_export', { profile:name }).content);
raw.ntp.custom_future_field = { value: 123 };
mutate('config_save', { scope:'raw', profile:name, content:sprintf('%J',raw) });
const ts = { type:'tailscale', tag:'TS' };
edit([{kind:'endpoint',action:'add',id:'tail',value:ts},
  {kind:'dns_server',action:'add',id:'magic',value:{type:'tailscale',tag:'Magic',endpoint:'TS'}}]);
edit([{kind:'endpoint',action:'set',id:'tail',value:{tag:'TS2'}}]);
check(item('dns_server','Magic').value.endpoint == 'TS2','endpoint rename');
edit([{kind:'endpoint',action:'delete',id:'tail'}],true);
edit([{kind:'dns_server',action:'delete',id:'magic'},{kind:'endpoint',action:'delete',id:'tail'}]);
const pair = call('wireguard_keypair');
edit([{kind:'endpoint',action:'add',id:'wg',value:{type:'wireguard',tag:'WG',private_key:pair.private_key,
  address:['10.44.1.1/32'],peers:[{public_key:pair.public_key,tag:'test'}]}}]);
check(preview().endpoints[0].tag=='WG','WireGuard');
print('catalog: raw document, WireGuard and Tailscale DNS references passed\n');
const dns = item('dns_server', 'System DNS');
const clientId = item('http_client').id;
edit([
  { action:'set', kind:'dns_server', id:dns.id, value:{ tag:'QA-DNS' } },
  { action:'set', kind:'http_client', id:clientId, value:{ tag:'QA-Client' } },
  { action:'set', kind:'log', id:'log', value:{ level:'error' } },
  { action:'set', kind:'cache_file', id:'cache_file', value:{ store_dns:false } },
  { action:'add', kind:'service', id:'api_test', value:{ type:'api', listen:'127.0.0.1', listen_port:19092 } },
  { action:'add', kind:'outbound', id:'proxy1', value:{ type:'socks', tag:'Node', server:'192.0.2.2', server_port:1080 } },
  { action:'add', kind:'rule_set', id:'inline1', value:{ tag:'Example', type:'inline', rules:[{domain_suffix:'example.org'}] } },
  { action:'add', kind:'route_rule', id:'newrule', value:{ rule_set:['Example'], outbound:'Node', action:'route' } }
]);
let config = preview();
check(config.dns.final == 'QA-DNS' && config.route.default_domain_resolver == 'QA-DNS' &&
  config.route.default_http_client == 'QA-Client' && config.log.level == 'error' &&
  config.experimental.cache_file.store_dns === false && config.services[0].listen_port == 19092, 'merge/rename');
edit([{ action:'delete', kind:'outbound', id:'proxy1' }], true);
edit([{ action:'set', kind:'outbound', id:'proxy1', value:{tag:'New'} }]);
check(length(matching(preview().route.rules, r => r.outbound == 'New')) == 1, 'rename');
const renamed = document(call('profile_export', {profile:name}).content);
matching(renamed.outbounds, n => n.tag == 'New')[0].tag = 'Raw';
mutate('config_save', {scope:'raw', profile:name, content:sprintf('%J', renamed)});
check(item('outbound','Raw').id == 'proxy1' &&
  length(matching(preview().route.rules, r => r.outbound == 'Raw')) == 1, 'raw rename did not preserve ID or references');
edit([{ action:'add', kind:'inbound', id:'mixed_1', value:{ type:'mixed', tag:'In', listen_port:10101 } }]);
edit([{ action:'set', kind:'inbound', id:'mixed_1', extra:{enabled:true} }]);
edit([{ action:'set', kind:'route_rule', id:'newrule', value:{inbound:['In']} }]);
const copy = mutate('profile_copy', { source:name, title:'QA-Copy' }).name;
const originalCopy = call('profile_export', { profile:copy }).content;
const beforeCopy = document(originalCopy);
check(beforeCopy.inbounds[0].type == 'tun' && beforeCopy.services[0].listen_port == 19092 &&
  beforeCopy.experimental.cache_file && beforeCopy.experimental.clash_api && beforeCopy.log, 'incomplete copied JSON');
edit([
  { action:'set', kind:'inbound', id:'mixed_1', value:{tag:'In2', listen_port:10102} },
  { action:'set', kind:'service', id:'api_test', value:{listen_port:19093} },
  { action:'set', kind:'log', id:'log', value:{level:'debug'} },
  { action:'set', kind:'clash_api', id:'clash_api', value:{external_controller:'127.0.0.1:19094'} },
  { action:'set', kind:'cache_file', id:'cache_file', value:{path:'test-cache.db'} }
]);
check(length(matching(preview().route.rules, r => r.inbound?.[0] == 'In2')) == 1, 'local inbound reference');
check(call('profile_export', { profile:copy }).content === originalCopy, 'cross-profile write');
edit([{action:'delete',kind:'inbound',id:'mixed_1'}], true);
mutate('profile_use', { profile:copy });
const switched = preview();
check(switched.services[0].listen_port == 19092 && switched.log.level == beforeCopy.log.level &&
  switched.experimental.cache_file.path == beforeCopy.experimental.cache_file.path &&
  switched.experimental.clash_api.external_controller == beforeCopy.experimental.clash_api.external_controller &&
  length(matching(switched.route.rules, r => r.inbound?.[0] == 'In')) == 1 &&
  length(matching(switched.inbounds, i => i.tag == 'In' && i.listen_port == 10101)) == 1, 'profile switch leaked configuration');
mutate('profile_use', { profile:name });
check(preview().log.level == 'debug' && preview().services[0].listen_port == 19093 &&
  preview().experimental.cache_file.path == 'test-cache.db', 'profile switch lost edits');
mutate('profile_delete', { profile:copy });
const standalone = {
  log: { level:'debug' },
  inbounds: [{type:'mixed',tag:'In2',listen:'127.0.0.1',listen_port:12080}],
  services: [{type:'api',listen:'127.0.0.1',listen_port:12081}],
  outbounds: [{type:'direct',tag:'DIRECT'}],
  route: { rules:[{inbound:['In2'],outbound:'DIRECT'}] }
};
const imported = mutate('profile_import', { title:'QA-Import', content:sprintf('%J',standalone) }).name;
const importedView = preview(imported);
check(!importedView.experimental && type(importedView.inbounds) == 'array' && length(importedView.inbounds) == 1 &&
  importedView.inbounds[0].listen_port == 12080 && importedView.services[0].listen_port == 12081,
  'import inherited listeners or experimental settings');
const linked = call('config_references', {profile:imported, tag:'In2'}).references;
check(type(linked) == 'array' && length(linked) == 1 && linked[0].profile == imported, 'references leaked from a different profile');
standalone.inbounds[0].tag = 'Relabeled';
mutate('config_save', { scope:'raw', profile:imported, content:sprintf('%J',standalone) });
check(preview(imported).route.rules[0].inbound[0] == 'Relabeled' &&
  length(matching(preview().inbounds,i => i.tag == 'In2')) == 1, 'inactive raw edit changed active listeners');
mutate('profile_delete', { profile:imported });
mutate('config_save', { scope:'settings', changes:{logs:{retention_days:'15'}} });
check(view().settings.logs.retention_days == '15', 'settings');
print('catalog: isolated profiles, references, DNS, outbound, rules, settings and profile copy passed\n');

check(preview().ntp.custom_future_field.value == 123, 'lost opaque field');
// Remove the synthetic unknown field before invoking the actual core checker.
edit([{action:'set',kind:'ntp',id:'ntp',unset:['custom_future_field']}]);
const url = 'http://127.0.0.1:' + fs.readfile(dir + '/port') + '/data?token=private-fixture-only';
const response = dir + '/response';
const defaultAgent = 'sing-box/' + (core_version() ?? die('managed core version unavailable'));
const feed = { outbounds:[{ type:'socks', tag:'Tokyo', server:'192.0.2.1', server_port:1080 }] };
fs.writefile(response, sprintf('%J',feed));
fs.writefile(dir + '/slow', '1');
edit([{action:'add',kind:'outbound',id:'provider',value:{type:'selector',tag:'Provider',outbounds:['DIRECT']},
  extra:{subscription:{enabled:true,policy_path:url,user_agent:'HakoFixture',external_policy_name_prefix:'Lab',update_interval:'0'}}}]);
const task = call('group_update', {profile:name,id:'provider'});
for (let i=0; i<100 && !fs.stat(dir + '/accepted'); i++) sleep(20);
check(fs.readfile(dir + '/accepted') == 'HakoFixture', 'custom subscription User-Agent');
// Only look at our own manager's descendants during the delayed request.
const pending = ['' + call('status').pid];
while (length(pending)) {
  const pid = shift(pending);
  const args = fs.readfile('/proc/' + pid + '/cmdline') ?? '';
  check(index(args, 'private-fixture-only') == -1 && index(args,'HakoFixture') == -1, 'request data in process args');
  for (let child in split(trim(fs.readfile('/proc/' + pid + '/task/' + pid + '/children') ?? ''), ' '))
    if (length(child)) push(pending, child);
}
edit([{action:'set',kind:'ntp',id:'ntp',value:{interval:'49m'}}]);
check(!call('group_state',{profile:name}).nodes.provider?.[0], 'download blocked subsequent edit');
wait_task(task);
fs.unlink(dir + '/slow');
config = preview();
check(config.ntp.interval == '49m' &&
  length(matching(config.outbounds,o => o.tag == 'Lab · Tokyo')) == 1,'lost new edit');
const state = call('group_state', {profile:name});
check('Lab · Tokyo' in state.members.provider, 'membership');
fs.writefile(response,'{');
wait_task(call('group_update',{profile:name,id:'provider'}),true);
check(length(matching(preview().outbounds,o=>o.tag=='Lab · Tokyo'))==1, 'bad cache replaced good');
edit([{action:'set',kind:'outbound',id:'provider',extra:{subscription:{enabled:false}}}]);
check(!length(matching(preview().outbounds,o=>o.tag=='Lab · Tokyo')), 'disabled still active');
edit([{action:'set',kind:'outbound',id:'provider',extra:{subscription:{enabled:true}}}]);
check(length(matching(preview().outbounds,o=>o.tag=='Lab · Tokyo'))==1, 'not reused');
fs.writefile(response, sprintf('%J', feed));
const endpointFeed = { endpoints:[{ type:'wireguard',tag:'Tokyo',private_key:pair.private_key,
  address:['10.44.3.1/32'],peers:[{public_key:pair.public_key,tag:'West'}] }],
  outbounds:[{ type:'socks', tag:'Tunnel', server:'192.0.2.2', server_port:1080, detour:{tag:'Tokyo',peer:'West'} }] };
fs.writefile(response,sprintf('%J',endpointFeed));
edit([{action:'set',kind:'outbound',id:'provider',extra:{subscription:{user_agent:''}}}]);
wait_task(call('group_update',{profile:name,id:'provider'}));
check(fs.readfile(dir + '/accepted') == defaultAgent, 'default subscription User-Agent');
const prefixed = matching(preview().outbounds,n=>n.tag=='Lab · Tunnel')[0].detour;
check(prefixed.tag == 'Lab · Tokyo' && prefixed.peer == 'West', 'subscription reference parameters');
const summary = view().subscription_endpoints[0];
check(summary.peers[0] == 'West' && !summary.private_key && !summary.public_key, 'subscription peer labels');
edit([{kind:'route_rule',id:'origin',action:'add',value:{type:'logical',mode:'and',
  rules:[{inbound:['Lab · Tokyo']}],action:'route',outbound:'DIRECT'}}]);
fs.writefile(response, sprintf('%J',feed));
wait_task(call('group_update',{profile:name,id:'provider'}),true);
check(length(matching(preview().endpoints,x=>x.tag=='Lab · Tokyo'))==1,'same tag replaced an endpoint');
edit([{kind:'route_rule',id:'origin',action:'delete'}]);
fs.writefile(dir+'/slow','1');
fs.unlink(dir+'/accepted');
const late = call('group_update',{profile:name,id:'provider'});
for(let i=0;i<100&&!fs.stat(dir+'/accepted');i++)sleep(20);
edit([{kind:'outbound',id:'provider',action:'set',extra:{subscription:{enabled:false}}}]);
wait_task(late,true);
check(!length(matching(preview().outbounds,n=>n.tag=='Lab · Tokyo')),'late update published');
fs.unlink(dir+'/slow');
print('subscriptions: typed endpoint replacement and stale download rejected\n');
fs.unlink(dir + '/accepted');
const remote = wait_task(call('profile_remote',{ title:'QA-Remote',url,interval:'0h' })).name;
check(fs.readfile(dir + '/accepted') == defaultAgent, 'remote profile User-Agent');
mutate('config_save',{scope:'raw',profile:remote,content:'{}'},true);
fs.unlink(dir + '/accepted');
wait_task(call('profile_refresh', {profile:remote}));
check(fs.readfile(dir + '/accepted') == defaultAgent, 'remote refresh User-Agent');
// A refresh started on the active profile cannot bypass preflight when
// switching away during download. Private ubus never starts a real proxy.
const initialText = call('profile_export',{profile:remote}).content;
mutate('profile_use', {profile:remote});
check(view().readonly === true, 'remote profile must be marked read-only');
for (let op in [
  { kind:'log', id:'log', action:'add', value:{level:'debug'} },
  { kind:'inbound', id:'mixed_remote', action:'add', value:{type:'mixed',tag:'remote',listen_port:12345} },
  { kind:'service', id:'api', action:'add', value:{type:'api',listen:'127.0.0.1',listen_port:19091} }
]) check(edit([op],true).error == 'read_only','remote profile write');
check(!preview().inbounds && !preview().experimental, 'remote inherited local settings');
call('service_control', {action:'start', desired_generation:view().desired_generation});
fs.writefile(dir + '/slow','1');
fs.unlink(dir + '/accepted');
fs.writefile(response,sprintf('%J',{ ...feed, ntp:{inet4_bind_address:'invalid'} }));
const delayed = call('profile_refresh',{profile:remote});
for (let i=0; i<100 && !fs.stat(dir+'/accepted'); i++) sleep(20);
check(!!fs.stat(dir+'/accepted'),'delayed source');
mutate('profile_use', {profile:name});
check(view().readonly === false, 'local profile must be writable');
check(wait_task(delayed,true).error == 'check_failed','missing offline check');
check(call('profile_export',{profile:remote}).content === initialText,'invalid candidate replaced known-good content');
call('service_control', {action:'stop',desired_generation:view().desired_generation});
fs.unlink(dir+'/slow');
mutate('profile_delete',{profile:remote});
mutate('profile_use',{profile:original});
mutate('profile_delete',{profile:name});
print('subscriptions: async update, concurrent save, bad response, disable/reuse and remote profile passed\n');
