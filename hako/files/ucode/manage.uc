#!/usr/bin/ucode
// All profile and settings mutations run under the same lock. Build against
// private copies; neither failed downloads nor failed checks touch live data.
'use strict';
import { cursor } from 'uci';
import { readfile, writefile, unlink, stat, access } from 'fs';
import { current_profile, valid_name, subscription_enabled, subscription_file, SUBSCRIPTION_DIR } from 'hako.profile';
import { DEVICE_FILE, TEMPLATES, GROUPS, replace_file, ensure_dir, profile_file,
  load_document, read_items, cached_endpoints, state_path, tailscale_directory, save_extras, save_device_items, seed, set_profile, fingerprint } from 'hako.native';
import { referenced_inbound, reconcile_endpoints, check_dns_servers, inbound_users, change_profile, change_settings, change_inbounds, check_clash_controller } from 'hako.editor';
import { dns_listener, tun_route } from 'hako.config';

const action = ARGV[0], name = ARGV[1], id = ARGV[2], work = ARGV[3];
const app = getenv('HAKO_APP') || '/usr/share/hako';
const conf = getenv('HAKO_CONFDIR') || '/etc/config';
const indexFile = conf + '/hako';
const settings = readfile(indexFile);
const init = '/etc/init.d/hako';
const running = '/var/run/hako';
const outputs = {}, originals = {};
let reload = false;

function parse(text) {
  if (type(text) != 'string' || length(text) > 1048576) die('配置文件不得超过 1 MiB');
  let doc;
  try { doc = json(text); } catch (e) { die('JSON 格式错误：' + e); }
  if (type(doc) != 'object') die('配置必须是 JSON 对象');
  for (let key in [ 'dns', 'route', 'log', 'experimental', 'ntp' ])
    if (exists(doc, key) && type(doc[key]) != 'object') die(`${key} 必须是对象`);
  for (let a in [ doc.outbounds, doc.inbounds, doc.http_clients, doc.services, doc.endpoints,
      doc.route?.rules, doc.route?.rule_set, doc.dns?.rules, doc.dns?.servers ])
    if (a != null && (type(a) != 'array' || length(filter(a, (v) => type(v) != 'object'))))
      die('配置列表必须使用 JSON 对象数组');
  return doc;
}

function fetch(url, agent, key) {
  if (type(url) != 'string' || !match(url, /^https?:\/\/[^[:space:]]+$/i) || match(agent ?? '', /[\r\n]/))
    die('请检查订阅地址和 User-Agent');
  replace_file(work + '/url', url);
  replace_file(work + '/agent', agent ?? '');
  if (system(`${app}/subscription.sh fetch ${work} ${key}`)) die('下载失败，请检查地址和网络');
  const text = readfile(`${work}/sources/${key}.json`);
  parse(text);
  return text;
}

// The core accepts stale inbound match strings. Block just the references
// that would lose their endpoint in this transaction, including subscriptions
// replaced by a same-tag outbound. Leave unrelated native conditions alone.
function check_lost_endpoints(previous, candidate) {
  if (!length(previous)) return;
  const endpoints = {};
  for (let item in previous)
    if (item.kind == 'endpoint' && item.extra.enabled != '0' && item.value.tag) endpoints[item.value.tag] = true;
  for (let ref in cached_endpoints(name, previous)) endpoints[ref.tag] = true;
  for (let ep in candidate.endpoints ?? []) delete endpoints[ep.tag];
  const lost = keys(endpoints);
  if (!length(lost)) return;
  for (let kind in [ 'route', 'dns' ])
    for (let rule in candidate[kind]?.rules ?? []) {
      const tag = referenced_inbound(rule, lost);
      if (tag) die((kind == 'dns' ? 'DNS 规则' : '路由规则') + '的 inbound 仍引用端点 ' + tag);
    }
}

function preflight(previous) {
  const env = `HAKO_PROFILE=${name} HAKO_ROOT=${work} HAKO_CONFDIR=${work} HAKO_SAVEDIR=${work}/delta HAKO_STAGED_SOURCES=${work}/sources HAKO_GROUP_REPORT=${work}/report`;
  const path = work + '/config.json';
  if (system(`${env} ucode ${app}/ucode/generate.uc >${path} 2>${work}/error`))
    die(split(trim(readfile(work + '/error') ?? ''), '\n')[0] || '合并配置失败');
  const report = load_document(work + '/report');
  if (length(report.issues)) die(report.issues[0]);
  if (access('/usr/bin/sing-box', 'x') &&
      system(`/usr/bin/sing-box check -c ${path} -D ${running} >${work}/error 2>&1`)) {
    const message = trim(replace(readfile(work + '/error') ?? '', regexp('\x1b\\[[0-9;]*m', 'g'), ''));
    if (action == 'use') {
      const missing = match(message, /parse (route_(exclude_)?address_set): rule-set not found: (.+)$/);
      if (missing) die('目标配置缺少 TUN 的 ' + missing[1] + ' 引用的规则集「' + missing[3] + '」，已保留原配置');
    }
    // Explain a disappearing subscription target only after the core has rejected it.
    if (action == 'update') {
      const missing = match(message, /(default |rule\[([0-9]+)\]: )outbound not found: (.+)$/);
      if (missing) {
        const field = missing[1] == 'default ' ? 'route.final' : `route.rules[${missing[2]}].outbound`;
        die(`${field} 引用的出站「${missing[3]}」已不存在，已保留原订阅`);
      }
    }
    die(message || '内核检查失败');
  }
  const candidate = load_document(path);
  check_lost_endpoints(previous, candidate);
  if (tun_route(candidate)) {
    for (let pkg in [ 'network', 'firewall' ])
      if (stat(conf + '/' + pkg)) replace_file(work + '/' + pkg, readfile(conf + '/' + pkg));
    if (system(`${env} ucode ${app}/ucode/firewall.uc ${path} > ${work}/next.nft 2>${work}/error`) ||
        system(`{ echo 'add table inet hako'; echo 'delete table inet hako'; cat ${work}/next.nft; } | nft -c -f - >${work}/error 2>&1`))
      die('防火墙检查失败：' + trim(readfile(work + '/error') ?? ''));
  }
}

function install() {
  if (readfile(indexFile) != settings) die('设置已发生变化，请刷新后重试');
  const active = reload && !getenv('HAKO_CONFDIR') && system(`${init} running >/dev/null 2>&1`) == 0;
  let applied = false;
  try {
    for (let path, content in outputs) {
      const old = readfile(path);
      if (old === content) continue;
      originals[path] = old;
      if (content == null) {
        if (!unlink(path)) die('无法删除配置文件');
      } else replace_file(path, content);
    }
    if (active && (readfile(work + '/config.json') != readfile(running + '/config.json') ||
        readfile(work + '/next.nft') != readfile(running + '/firewall.nft') || action in [ 'settings', 'native', 'use', 'site' ])) {
      if (system(`${init} reload >/dev/null 2>&1`) ||
          system(`ucode ${app}/ucode/ready.uc ${work} >/dev/null 2>&1`))
        die('运行配置未生效，已恢复原配置');
      applied = true;
    }
  } catch (e) {
    for (let path, old in originals) {
      if (old == null) unlink(path);
      else replace_file(path, old);
    }
    if (active) system(`${init} reload >/dev/null 2>&1`);
    die('' + e);
  }
  const changed = action == 'update' ? exists(originals, subscription_file(name, id)) : length(keys(originals)) > 0;
  return { result: true, name, reloaded: applied, changed };
}

function main() {
  if (!valid_name(name) || !subscription_file(name, id)) die('无效的配置标识');
  if (!(action in [ 'create', 'copy', 'remote', 'import', 'rename', 'remove', 'refresh', 'raw', 'use', 'site',
                    'native', 'settings', 'update', 'prepare' ])) die('操作无效');
  const path = profile_file(name), p = 'profile_' + name;
  const req = readfile(work + '/request');
  const data = req ? json(req) : {};
  ensure_dir(work + '/delta');
  ensure_dir(work + '/sources');
  ensure_dir(work + '/profiles');
  replace_file(work + '/hako', settings);
  const uci = cursor(work, work + '/delta');
  if (!uci.load('hako')) die('无法读取设置');
  const active = current_profile(uci);
  const creating = action in [ 'create', 'copy', 'import', 'remote' ];
  if (creating == !!stat(path)) die('配置已变化，请刷新后重试');
  if (creating || action == 'rename') {
    if (type(data.title) != 'string' || !length(trim(data.title)) || match(data.title, /[\r\n]/))
      die('请输入有效的配置名称');
    uci.foreach('hako', 'profile', (s) => {
      if (s['.name'] != p && s.title == trim(data.title)) die('已有同名配置');
    });
  }
  if (action == 'rename' || action == 'remove') {
    if (action == 'rename') uci.set('hako', p, 'title', trim(data.title));
    else {
      if (active == name) die('正在使用的配置不能删除');
      save_extras(uci, name, []);
      uci.delete('hako', p);
      outputs[path] = null;
    }
    if (!uci.commit('hako')) die('无法保存索引');
    outputs[indexFile] = readfile(work + '/hako');
    const result = install();
    if (action == 'remove') system(`rm -rf ${SUBSCRIPTION_DIR}/${name}`);
    return result;
  }

  const source = !creating ? readfile(path) : null;
  let text = source;
  const siteSource = readfile(DEVICE_FILE);
  let siteText = siteSource;
  const remote = uci.get('hako', p, 'type') == 'remote';
  if (action in [ 'raw', 'site' ] && data.revision && data.revision != fingerprint(action == 'site' ? siteText : source))
    die('配置已发生变化，请重新打开');
  if (creating) {
    if (action == 'remote') {
      if (!match(data.interval ?? '', /^[0-9]+h$/)) die('更新间隔应为小时');
      text = fetch(data.url, null, 'profile');
    } else if (action == 'create') text = readfile(TEMPLATES + '/default.json');
    else if (action == 'copy') text = readfile(profile_file(data.source));
    else text = data.content;
    set_profile(uci, name, trim(data.title), action == 'remote' ? data : null);
  } else if (action == 'refresh') {
    if (!remote) die('本地配置不能更新');
    text = fetch(uci.get('hako', p, 'url'), null, 'profile');
    uci.set('hako', p, 'last_update', '' + time());
  } else if (action == 'raw') {
    if (remote) die('请复制为本地配置再编辑');
    text = data.content;
  } else if (action == 'use') uci.set('hako', 'main', 'profile', name);
  else if (action == 'site') {
    if (name != active) die('当前配置已变化');
    siteText = data.content;
    const next = parse(siteText);
    for (let key in keys(next))
      if (!(key in [ 'log', 'inbounds', 'experimental', 'services' ])) die('设备设置不包含 ' + key);
    for (let key in keys(next.experimental ?? {}))
      if (!(key in [ 'clash_api', 'cache_file' ])) die('设备不管理 ' + key);
    check_clash_controller(next.experimental?.clash_api?.external_controller);
    if (length(filter(next.services ?? [], (s) => s.type != 'api'))) die('设备服务仅支持 API');
    dns_listener(next);
    save_device_items(uci, parse(siteSource), next);
    outputs[DEVICE_FILE] = siteText;
  }
  const doc = parse(text), site = parse(siteText);
  if (action == 'create') seed(uci, name, doc);
  if (action == 'copy') {
    const copied = read_items(uci, data.source, doc);
    save_extras(uci, name, copied);
    for (let row in copied) {
      if (row.kind == 'endpoint' && row.value.type == 'tailscale' &&
          row.value.state_directory && state_path(row.value.state_directory) == state_path(tailscale_directory(data.source, row.id))) {
        row.value.state_directory = tailscale_directory(name, row.id);
        text = sprintf('%.J\n', doc);
      }
      if (!row.extra.subscription?.policy_path) continue;
      const content = readfile(subscription_file(data.source, row.id));
      if (content) {
        replace_file(`${work}/sources/${row.id}.json`, content);
        outputs[subscription_file(name, row.id)] = content;
      }
    }
  }
  let oldItems = source && action in [ 'raw', 'update', 'use', 'prepare', 'refresh' ]
    ? read_items(cursor(conf), name, parse(source)) : [];
  let subscriptions = [];
  if (action == 'settings') {
    change_settings(uci, data.changes);
  } else if (action == 'native') {
    if (active != name) die('当前配置已变化，请刷新');
    if (data.ops?.[0]?.kind == 'inbound') {
      if (change_inbounds(uci, name, site, data)) siteText = sprintf('%.J\n', site);
    } else {
      // Extension-only edits must leave the original JSON bytes alone.
      const before = sprintf('%J', doc), beforeSite = sprintf('%J', site);
      const result = change_profile(uci, name, doc, site, data);
      if (result.profileChanged && before != sprintf('%J', doc)) text = sprintf('%.J\n', doc);
      if (result.deviceChanged && beforeSite != sprintf('%J', site)) siteText = sprintf('%.J\n', site);
      oldItems = result.previous;
      subscriptions = result.subscriptions;
      // Detach an obsolete cache in the same transaction as its group.
      const subscribed = {};
      for (let item in result.source)
        if (item.kind == 'outbound' && item.extra.subscription?.policy_path) subscribed[item.id] = true;
      for (let item in oldItems) {
        if (!item.extra.subscription?.policy_path || subscribed[item.id]) continue;
        const cached = subscription_file(name, item.id);
        if (cached && stat(cached)) outputs[cached] = null;
      }
    }
    if (length(siteText) > 1048576 || length(text) > 1048576) die('配置文件不得超过 1 MiB');
    if (siteText !== siteSource) outputs[DEVICE_FILE] = siteText;
  }
  // A reference can be created after the UI preview. Recheck removed tags
  // under the shared write lock, using the final listener set of this batch.
  if (action == 'site' || (action == 'native' && data.ops?.[0]?.kind == 'inbound')) {
    const kept = map(site.inbounds ?? [], (v) => v.tag);
    const prior = map(parse(siteSource).inbounds ?? [], (v) => v.tag);
    const removed = filter(prior, (tag) => tag && !(tag in kept));
    const added = filter(kept, (tag) => tag && !(tag in prior));
    const users = inbound_users(uci, site, removed, added);
    if (length(users)) die(users[0] + '，请先修改引用');
  }
  if (action == 'raw') {
    const next = read_items(uci, name, doc);
    check_dns_servers(oldItems, next);
    const before = sprintf('%J', doc), beforeSite = sprintf('%J', site);
    reconcile_endpoints(oldItems, next, name == active ? read_items(uci, '@device', site) : []);
    if (before != sprintf('%J', doc)) text = sprintf('%.J\n', doc);
    if (beforeSite != sprintf('%J', site)) {
      siteText = sprintf('%.J\n', site);
      outputs[DEVICE_FILE] = siteText;
    }
    for (let item in oldItems) {
      if (item.extra.subscription?.policy_path && !length(filter(next, (v) => v.id == item.id && v.value.type in GROUPS)))
        die('请先在策略页解除订阅或重命名策略组：' + item.value.tag);
    }
    save_extras(uci, name, next);
  }
  let updated = false;
  if (length(subscriptions) || action in [ 'update', 'use', 'prepare' ]) {
    const records = [];
    uci.foreach('hako', 'extension', (s) => {
      if (s.owner == name && subscription_enabled(s) && s.enabled != '0' &&
          (s.id in subscriptions || (action == 'update' && s.id == id) || action in [ 'use', 'prepare' ])) push(records, s);
    });
    for (let s in records) {
      const target = subscription_file(name, s.id);
      if (!target) die('无效的订阅标识');
      const old = filter(oldItems, (i) => i.id == s.id)[0]?.extra.subscription;
      if (action != 'update' && stat(target) && s.last_update !== '0' &&
          s.policy_path == old?.policy_path && (s.user_agent ?? '') == (old?.user_agent ?? '')) continue;
      outputs[target] = fetch(s.policy_path, s.user_agent, s.id);
      uci.set('hako', s['.name'], 'last_update', '' + time());
      updated = true;
    }
    if (action == 'update' && !updated) die('策略组没有启用订阅');
  }
  if (text !== source) outputs[path] = text;
  if (!uci.commit('hako')) die('暂存设置失败');
  outputs[indexFile] = readfile(work + '/hako');
  replace_file(work + '/sing-box.json', siteText);
  replace_file(`${work}/profiles/${name}.json`, text);
  preflight(oldItems);
  if (updated || action == 'copy') {
    ensure_dir(SUBSCRIPTION_DIR);
    ensure_dir(SUBSCRIPTION_DIR + '/' + name);
  }
  if (source !== readfile(path) || siteSource !== readfile(DEVICE_FILE)) die('文件已改动，请刷新重试');
  reload = action == 'use' || name == active;
  return install();
}

try {
  print(sprintf('%J\n', main()));
} catch (e) {
  print(sprintf('%J\n', { result: false, error: '' + e }));
  exit(1);
}
