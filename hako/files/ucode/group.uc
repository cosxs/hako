#!/usr/bin/ucode
// One locked operation on a profile. Validate the generated configuration
// against a private UCI copy and staged downloads. No provider credentials or
// raw downloaded configuration are returned to the browser.
'use strict';

import { cursor } from 'uci';
import { readfile, writefile, stat, mkdir, rename, unlink, access } from 'fs';
import { SUBSCRIPTION_DIR, profile_package, subscription_file } from 'hako.profile';

const action = ARGV[0], profile = ARGV[1], id = ARGV[2], work = ARGV[3];
const pkg = profile_package(profile);
const base = getenv('HAKO_CONFDIR') || '/etc/config';
const app = getenv('HAKO_APP') || '/usr/share/hako';
const file = `${base}/${pkg}`;
const before = readfile(file);
const cache = `${SUBSCRIPTION_DIR}/${profile}`;
const uci = cursor(work, `${work}/delta`);
const reload = action != 'prepare';
const downloaded = [];
const types = [ 'selector', 'urltest' ];
const node_types = [ 'shadowsocks', 'vmess', 'vless', 'trojan', 'hysteria2', 'tuic',
                     'anytls', 'naive', 'snell', 'ssh', 'socks', 'http' ];

function fail(message) {
  print(sprintf('%J\n', { result: false, error: message }));
  exit(1);
}

function valid_url(url) {
  return type(url) == 'string' && match(url, /^https?:\/\/[^[:space:]\/]+[^[:space:]]*$/i);
}

if (!pkg || !before || !subscription_file(profile, id) || !match(work, /^\/[A-Za-z0-9_\/.-]+$/))
  fail('配置文件或策略组无效');

mkdir(`${work}/delta`);
mkdir(`${work}/sources`);
if (!writefile(`${work}/hako`, readfile(`${base}/hako`)) || !writefile(`${work}/${pkg}`, before) || !uci.load(pkg))
  fail('无法读取配置文件');

const old = uci.get_all(pkg, id);
if (action != 'prepare') {
  if (id in [ 'global', 'direct' ] || (old && old['.type'] != 'outbound'))
    fail('不能修改该出站');
  if (old && action != 'delete' && !(old.type in (action == 'node' ? node_types : types)))
    fail('不能修改该出站');
}

function set_option(key, value) {
  if (value == null || !length(value)) {
    if (uci.get(pkg, id, key) != null)
      uci.delete(pkg, id, key);
  }
  else if (!uci.set(pkg, id, key, value))
    fail(`无法写入 ${key}`);
}

// Run manual edits under the same lock and against the same generated tags
// as subscription updates. Only the options sent by the editor are changed.
function edit_node() {
  const data = json(readfile(`${work}/request`));
  if (type(data) != 'object' || !(data.type in node_types) || type(data.tag) != 'string')
    fail('节点名称或类型无效');
  data.tag = trim(data.tag);
  if (!length(data.tag) || data.tag == 'GLOBAL' || match(data.tag, /[\r\n]/))
    fail('节点名称无效');
  if (!old && !uci.set(pkg, id, 'outbound'))
    fail('无法创建节点');
  for (let key, value in data) {
    if (!match(key, /^[a-z][a-z0-9_]*$/) || key in [ 'policy_path', 'enabled', 'hidden' ])
      fail('节点字段无效');
    for (let item in (type(value) == 'array' ? value : [ value ]))
      if (type(item) != 'string')
        fail(`${key} 无效`);
    set_option(key, value);
  }
}

function edit() {
  const data = json(readfile(`${work}/request`));
  if (type(data) != 'object' || !(data.type in types) || !length(trim(data.tag ?? '')) || data.tag == 'GLOBAL')
    fail('策略组名称或类型无效');
  if (!old && !uci.set(pkg, id, 'outbound'))
    fail('无法创建策略组');
  for (let key in [ 'type', 'tag', 'outbounds', 'include_other_group', 'include_all_proxies', 'policy_regex_filter',
                     'hidden', 'default', 'url', 'interval', 'idle_timeout', 'tolerance', 'interrupt_exist_connections',
                     'policy_path', 'update_interval', 'user_agent', 'external_policy_name_prefix' ]) {
    const value = data[key] ?? '';
    const items = type(value) == 'array' && key in [ 'outbounds', 'include_other_group' ] ? value : [ value ];
    for (let item in items)
      if (type(item) != 'string' || match(item, /[\r\n]/))
        fail(`${key} 无效`);
    set_option(key, value);
  }
  if (match(data.external_policy_name_prefix ?? '', /=/))
    fail('节点前缀不能包含等号');
  if (data.policy_path && !valid_url(data.policy_path))
    fail('请输入 HTTP 或 HTTPS 订阅地址');
  if (data.update_interval && !match(data.update_interval, /^(0|([0-9]+[smhd])+)$/))
    fail('订阅更新间隔无效');
  if (data.url && !valid_url(data.url))
    fail('测速地址无效');
  if (data.tolerance && (!match(data.tolerance, /^[0-9]+$/) || +data.tolerance > 65535))
    fail('tolerance 必须是 0 到 65535 之间的整数');
  if (!data.policy_path) {
    set_option('last_update', '');
    set_option('last_error', '');
  }
}

function references(remove) {
  function refers(ref) {
    return ref == id || (old.tag && ref == old.tag);
  }
  for (let key, section in uci.get_all(pkg)) {
    if (key == id)
      continue;
    for (let field in [ 'outbounds', 'include_other_group', 'default', 'outbound', 'final', 'detour' ]) {
      const raw = section[field];
      if (raw == null)
        continue;
      if ((field in [ 'outbounds', 'include_other_group', 'default' ]) && !(section.type in types))
        continue;
      const refs = type(raw) == 'array' ? raw : [ raw ];
      if (!length(filter(refs, refers)))
        continue;
      if (remove && !(field in [ 'outbounds', 'include_other_group', 'default' ]))
        fail('仍有配置引用该策略组，请先修改引用');
      const values = remove ? filter(refs, (ref) => !refers(ref)) : map(refs, (ref) => refers(ref) ? id : ref);
      if (!length(values))
        uci.delete(pkg, key, field);
      else
        uci.set(pkg, key, field, type(raw) == 'array' ? values : values[0]);
    }
  }
}

function download(key, section) {
  if (!subscription_file(profile, key) || !valid_url(section.policy_path) || match(section.user_agent ?? '', /[\r\n]/))
    fail('订阅地址或 User-Agent 无效');
  // The shell reads user-supplied values as data, never as part of a command.
  writefile(`${work}/url`, section.policy_path);
  writefile(`${work}/agent`, section.user_agent ?? '');
  if (system(`${app}/subscription.sh fetch ${work} ${key}`) != 0)
    fail(`${section.tag || key} 下载失败，请检查订阅地址和网络`);
  const content = readfile(`${work}/sources/${key}.json`);
  try {
    if (type(json(content)) != 'object')
      fail('订阅内容不是 sing-box JSON 配置');
  }
  catch (e) {
    fail('无法解析订阅，请提供 sing-box JSON 配置');
  }
  if (content != readfile(subscription_file(profile, key)))
    push(downloaded, key);
  uci.set(pkg, key, 'last_update', `${time()}`);
  uci.delete(pkg, key, 'last_error');
}

if (action == 'node')
  edit_node();
else if (action == 'save')
  edit();
else if (action == 'delete' && old) {
  references(true);
  uci.delete(pkg, id);
}
else if (action == 'update') {
  if (!old?.policy_path || old.enabled == '0')
    fail('策略组没有启用订阅');
}
else if (action != 'prepare')
  fail('无法操作该策略组');

const current = uci.get_all(pkg, id);
// Older profiles may still reference an outbound by its display tag.
if (action in [ 'save', 'node' ] && old?.tag && old.tag != current.tag)
  references(false);

if (action == 'prepare') {
  // Imported profiles do not carry their downloaded files.
  for (let key, section in uci.get_all(pkg))
    if (section['.type'] == 'outbound' && section.type in types && section.policy_path && section.enabled != '0' &&
        !stat(subscription_file(profile, key)))
      download(key, section);
}
else if (action != 'node' && current?.policy_path && (action == 'update' || old?.policy_path != current.policy_path ||
         old?.user_agent != current.user_agent || !stat(subscription_file(profile, id))))
  download(id, current);

if (!uci.save(pkg) || !uci.commit(pkg))
  fail('无法暂存出站配置');

const env = `HAKO_PROFILE=${profile} HAKO_CONFDIR=${work} HAKO_SAVEDIR=${work}/delta HAKO_STAGED_SOURCES=${work}/sources HAKO_GROUP_REPORT=${work}/report`;
if (system(`${env} ucode ${app}/ucode/generate.uc >${work}/config.json 2>${work}/generate.log`) != 0)
  fail('无法生成配置，请检查策略组引用');
const report = json(readfile(`${work}/report`));
if (length(report.issues))
  fail(report.issues[0]);
if (action == 'save' && current?.type == 'selector' && current.default) {
  const members = report.members[id] ?? [];
  const section = uci.get_all(pkg, current.default);
  if (!((section?.tag ?? current.default) in members))
    fail('default 必须是当前策略组的成员');
}
if (access('/usr/bin/sing-box', 'x') &&
    system(`/usr/bin/sing-box check -c ${work}/config.json -D ${work} >${work}/check.log 2>&1`) != 0)
  fail('sing-box 配置检查失败，已保留原配置');

if (readfile(file) != before)
  fail('配置已发生变化，请刷新后重试');
const candidate = readfile(`${work}/${pkg}`);
function replace_file(path, content) {
  if (writefile(`${path}.new`, content) == length(content) && rename(`${path}.new`, path))
    return true;
  unlink(`${path}.new`);
  return false;
}

const backups = {};
function rollback() {
  for (let path, content in backups) {
    if (content == null)
      unlink(path);
    else
      replace_file(path, content);
  }
  fail('写入失败，已保留原配置');
}
if (length(downloaded)) {
  mkdir(SUBSCRIPTION_DIR);
  mkdir(cache);
  for (let key in downloaded) {
    const target = subscription_file(profile, key);
    backups[target] = readfile(target);
    if (!replace_file(target, readfile(`${work}/sources/${key}.json`)))
      rollback();
  }
}
if (candidate != before && !replace_file(file, candidate))
  rollback();
if (action != 'prepare' && old?.policy_path && !current?.policy_path)
  unlink(subscription_file(profile, id));

const changed = reload && (action != 'update' || length(downloaded) > 0);
print(sprintf('%J\n', { result: true, changed: changed }));
