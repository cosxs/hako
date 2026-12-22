#!/usr/bin/ucode
// One-way import of v8. Install all documents before changing the UCI
// version. Retain a private, restorable copy outside /etc/config.
'use strict';
import { cursor } from 'uci';
import { lsdir, readfile, stat, unlink } from 'fs';
import { valid_name, current_profile } from 'hako.profile';
import { refs_for, import_item } from './legacy.uc';
import { ROOT, DEVICE_FILE, PROFILES, TEMPLATES, profile_file, ensure_dir, replace_file,
  load_document, read_items, save_extras, assemble, seed, set_profile, array } from 'hako.native';

const base = getenv('HAKO_CONFDIR') || '/etc/config';
const uci = cursor(getenv('HAKO_CONFDIR'), getenv('HAKO_SAVEDIR'));
if (!uci.load('hako')) die('无法读取 Hako 设置');
ensure_dir(ROOT);
ensure_dir(PROFILES);
const backup = ROOT + '/backup-v8';
const active = current_profile(uci);
const files = filter(lsdir(base) ?? [], (f) => match(f, /^hako_[a-z0-9_]+$/));
const upgrade = +(uci.get('hako', 'main', 'config_version') || 1) < 9;
function backup_file(name) {
  ensure_dir(backup);
  if (!stat(backup + '/' + name))
    replace_file(backup + '/' + name, readfile(base + '/' + name));
}

if (upgrade) {
  backup_file('hako');
  const device = [];
  uci.foreach('hako', null, (s) => {
    if (s['.type'] in [ 'inbound', 'experimental' ]) push(device, s);
  });
  for (let file in files) {
    const name = substr(file, 5);
    if (!valid_name(name) || !uci.load(file)) die(`无法迁移 ${file}`);
    backup_file(file);
    const rows = [];
    uci.foreach(file, null, (s) => push(rows, s));
    const refs = refs_for(rows);
    let items = [];
    for (let row in rows) {
      const k = row['.type'];
      if (k in [ 'profile', 'route_subrule' ]) continue;
      if (k in [ 'log', 'service' ]) {
        if (name == active && (k != 'service' || +row.listen_port > 0)) push(device, row);
        continue;
      }
      const item = import_item(row, refs, rows);
      if (k == 'dns_rule' && row.json && row.invert == '1') item.value.invert = true;
      if (k == 'route_rule' && !item.extra.builtin && row['.anonymous']) {
        const v = item.value;
        if (length(keys(v)) == 1 && v.action == 'sniff') item.extra.builtin = 'sniff';
        if (length(keys(v)) == 2 && v.action == 'hijack-dns' && join(',', array(v.protocol)) == 'dns')
          item.extra.builtin = 'hijack_dns';
        if (length(keys(v)) == 2 && v.clash_mode == v.outbound && v.clash_mode in [ 'Direct', 'Global' ])
          item.extra.builtin = 'mode_' + lc(v.clash_mode);
      }
      if (k == 'route_rule' && item.value.type == 'logical' && !length(item.value.rules)) {
        warn('hako: skipping legacy logical rule without conditions\n');
        continue;
      }
      push(items, item);
    }
    const legacy = uci.get(file, 'dns', 'custom_rules');
    if (legacy) {
      let at = length(items);
      for (let i, item in items)
        if (item.kind == 'dns_rule' && item.value.action == 'evaluate') { at = i; break; }
      for (let i, value in array(json(legacy)))
        splice(items, at++, 0, { kind: 'dns_rule', id: `legacy_${i}`, value, extra: {} });
    }
    // The v8 generator emitted nodes first, then groups.
    const ordered = filter(items, (i) => i.kind != 'outbound' || !(i.value.type in [ 'selector', 'urltest' ]));
    push(ordered, ...filter(items, (i) => i.kind == 'outbound' && i.value.type in [ 'selector', 'urltest' ]));
    for (let pin in [ 'hijack_dns', 'sniff' ]) {
      const pos = index(map(ordered, (i) => i.extra.builtin), pin);
      if (pos >= 0) {
        const item = ordered[pos];
        splice(ordered, pos, 1);
        unshift(ordered, item);
      }
    }
    const doc = assemble({ '$schema': 'https://sing-box.sagernet.org/schema.json' }, ordered, false);
    doc.http_clients ??= [];
    doc.dns ??= {};
    doc.dns.servers ??= [];
    doc.dns.rules ??= [];
    doc.route ??= {};
    doc.route.rules ??= [];
    doc.route.rule_set ??= [];
    for (let rule in doc.route.rule_set)
      if (rule.http_client && !(rule.http_client in map(doc.http_clients, (c) => c.tag)))
        delete rule.http_client;
    set_profile(uci, name, uci.get(file, 'profile', 'title') || name);
    save_extras(uci, name, ordered);
    replace_file(profile_file(name), sprintf('%.J\n', doc));
    if (name == active) {
      const local = map(device, (row) => import_item(row, refs, rows));
      save_extras(uci, '@device', local);
      replace_file(DEVICE_FILE, sprintf('%.J\n', assemble({}, local, true)));
    }
  }
  if (length(files) && !stat(profile_file(active))) die('当前配置不存在，已停止迁移');
  for (let row in device)
    if (row['.type'] in [ 'inbound', 'experimental' ]) uci.delete('hako', row['.name']);
  uci.set('hako', 'main', 'config_version', '9');
}

if (!stat(DEVICE_FILE)) {
  const site = load_document(TEMPLATES + '/sing-box.json');
  seed(uci, '@device', site);
  replace_file(DEVICE_FILE, sprintf('%.J\n', site));
}
if (!stat(profile_file(active))) {
  if (active != 'default') die('找不到当前配置');
  const doc = load_document(TEMPLATES + '/default.json');
  set_profile(uci, active, '默认配置');
  seed(uci, active, doc);
  replace_file(profile_file(active), sprintf('%.J\n', doc));
}
// v10: retire the built-in TProxy gateway. Drop only untouched, disabled
// placeholders. An enabled or customized listener becomes a user inbound.
if (+(uci.get('hako', 'main', 'config_version') || 1) < 10) {
  const dir = ROOT + '/backup-v9';
  if (!upgrade) {
    ensure_dir(dir);
    for (let name, path in { hako: base + '/hako', 'sing-box.json': DEVICE_FILE })
      if (!stat(dir + '/' + name)) replace_file(dir + '/' + name, readfile(path));
  }
  const device = load_document(DEVICE_FILE);
  const rows = read_items(uci, '@device', device);
  const kept = filter(rows, (item) => {
    const v = item.value;
    if (item.kind != 'inbound' || v.listen != '::' || length(keys(v)) != 4) return true;
    if (item.id == 'dns_in' && v.type == 'direct' && v.tag == 'dns-in' && v.listen_port == 1053)
      return item.extra.enabled == '0';
    if (item.extra.enabled != '0') return true;
    if (item.id == 'tproxy' && v.type == 'tproxy' && v.tag == 'tproxy-in' && v.listen_port == 7893) return false;
    if (item.id == 'mixed' && v.type == 'mixed' && v.tag == 'mixed-in' && v.listen_port == 7890) return false;
    return true;
  });
  if (length(kept) != length(rows)) {
    save_extras(uci, '@device', kept);
    replace_file(DEVICE_FILE, sprintf('%.J\n', assemble(device, kept, true)));
  }
  if (uci.get('hako', 'firewall') != null) uci.delete('hako', 'firewall');
  uci.set('hako', 'main', 'config_version', '10');
}
// v11: move the former device default into local profiles once. Explicit
// profile values win, and downloaded profiles remain byte-for-byte intact.
if (+(uci.get('hako', 'main', 'config_version') || 1) < 11) {
  const device = load_document(DEVICE_FILE);
  const detect = device.route?.auto_detect_interface ?? true;
  const dir = ROOT + '/backup-v10';
  function backup_v10(path, name) {
    if (upgrade) return; // the original UCI files are already backed up
    ensure_dir(dir);
    if (!stat(dir + '/' + name)) replace_file(dir + '/' + name, readfile(path));
  }
  backup_v10(base + '/hako', 'hako');
  uci.foreach('hako', 'profile', (s) => {
    if (s.type == 'remote') return;
    const name = substr(s['.name'], 8);
    const path = profile_file(name);
    if (!stat(path)) return;
    const doc = load_document(path);
    doc.route ??= {};
    if (exists(doc.route, 'auto_detect_interface')) return;
    backup_v10(path, name + '.json');
    doc.route.auto_detect_interface = detect;
    replace_file(path, sprintf('%.J\n', doc));
  });
  if (device.route) {
    backup_v10(DEVICE_FILE, 'sing-box.json');
    delete device.route.auto_detect_interface;
    if (!length(keys(device.route))) delete device.route;
    replace_file(DEVICE_FILE, sprintf('%.J\n', device));
  }
  uci.set('hako', 'main', 'config_version', '11');
}
// Keep the rule identity, order and enablement when retiring old annotations.
uci.foreach('hako', 'extension', (s) => {
  if (s.comment != null && match(s.key ?? '', /^(dns|route)_rule_/))
    uci.delete('hako', s['.name'], 'comment');
});
if (!uci.commit('hako')) die('Hako 设置保存失败');
if (upgrade)
  for (let file in files)
    unlink(base + '/' + file);
