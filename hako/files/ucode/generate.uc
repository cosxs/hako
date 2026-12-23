#!/usr/bin/ucode
// Build a disposable runtime document. Never round-trip JSON through forms.
'use strict';

import { cursor } from 'uci';
import { readfile, writefile } from 'fs';
import { current_profile, subscription_file, subscription_prefix, subscription_node } from 'hako.profile';
import { dns_listener, router_users, bypass_ids, tun_mac_filter, tun_route } from 'hako.config';
import { array, GROUPS, DEVICE_FILE, profile_file, load_document, read_items, assemble, has_api_listener, state_path } from 'hako.native';

const uci = cursor(getenv('HAKO_CONFDIR'), getenv('HAKO_SAVEDIR'));
uci.load('hako');
const profile = current_profile(uci);
const config = load_document(profile_file(profile));
const device = load_document(DEVICE_FILE);
const deviceItems = read_items(uci, '@device', device);
const profileItems = read_items(uci, profile, config);
const disabled = map(filter(profileItems, (i) => i.kind in [ 'outbound', 'endpoint' ] && i.extra.enabled == '0'), (i) => i.value.tag);
const items = filter(profileItems, (i) => i.extra.enabled != '0');
assemble(config, items, false);
assemble(device, filter(deviceItems, (i) => i.extra.enabled != '0'), true);

if (device.log) config.log = device.log;
config.inbounds = device.inbounds ?? [];
config.experimental = { ...(config.experimental ?? {}) };
for (let name in [ 'clash_api', 'cache_file' ]) {
  if (device.experimental?.[name]) config.experimental[name] = device.experimental[name];
  else delete config.experimental[name];
}
const services = filter(config.services ?? [], (s) => s.type != 'api');
for (let service in device.services ?? [])
  if (has_api_listener(service)) push(services, service);
if (length(services) || config.services != null) config.services = services;

const users = bypass_ids(uci.get('hako', 'router', 'bypass_user'), router_users());
for (let inbound in config.inbounds) {
  if (inbound.type != 'tun') continue;
  if (length(inbound.include_interface) && length(inbound.exclude_interface))
    die('include_interface 和 exclude_interface 不能同时使用');
  const mac = tun_mac_filter(inbound);
  if (mac) inbound[mac.key] = mac.addresses;
  if (inbound.auto_route && length(users))
    inbound.exclude_uid = uniq([ ...array(inbound.exclude_uid), ...users ]);
}

// The gateway and loopback DNS redirects need a local destination. Only
// materialize it in the running TUN configuration, never in a user's file.
const tun = tun_route(config);
if (tun && tun.dns_mode != 'disabled' && !dns_listener(config))
  push(config.inbounds, { type: 'direct', tag: 'dns-in', listen: '::', listen_port: 1053 });

function bool(value) {
  return value in [ '1', 'true', 'yes', 'on' ];
}

function tag(item) {
  return item.value.tag || item.id;
}

const outboundItems = filter(items, (item) => item.kind == 'outbound');
let groups = filter(outboundItems, (item) => item.value.type in GROUPS);
const proxies = filter(outboundItems, (item) => !(item.value.type in GROUPS));
// A policy_path owns its download. Stage changed downloads
// under a private directory, falling back to the current cache for others.
const staged = getenv('HAKO_STAGED_SOURCES');
const report = getenv('HAKO_GROUP_REPORT');
const draftFile = getenv('HAKO_GROUP_DRAFT');
const draft = report && draftFile ? json(readfile(draftFile)) : null;
const draftNodes = [];
const issues = [];
function group_issue(message) {
  push(issues, message);
  warn(`hako: ${message}\n`);
}

const subNodes = [];
const external = {};
const sourceNodes = {};
const hasMembers = {};
const taken = {};
// Disabled nodes still own their tags but are never expanded as members.
for (let item in profileItems) {
  if (!(item.kind in [ 'outbound', 'endpoint' ])) continue;
  const name = item.value.tag;
  if (!name) continue;
  if (taken[name]) group_issue('重复的出站标签：' + name);
  taken[name] = true;
}

for (let group in groups) {
  const id = group.id;
  const activeSource = group.extra.subscription.enabled;
  // A paused cache is visible only to the editor while re-enabling this
  // particular group. It must not register any names in the running profile.
  if (!activeSource && (draft?.source != id || !group.extra.subscription.policy_path || group.extra.last_update === '0'))
    continue;
  const path = subscription_file(profile, id);
  const prefix = subscription_prefix(group.extra.subscription);
  let sub = null;
  try {
    if (path)
      sub = json((staged ? readfile(`${staged}/${id}.json`) : null) ?? readfile(path) ?? '');
  }
  catch (e) {}
  const nodes = [];
  const named = {};
  for (let kind in [ 'outbounds', 'endpoints' ]) {
    if (type(sub?.[kind]) != 'array')
      continue;
    for (let node in sub[kind]) {
      if (type(node) != 'object' || type(node.tag) != 'string' || !length(node.tag) ||
          node.type in [ 'direct', 'block', 'dns', 'selector', 'urltest' ])
        continue;
      const nodeTag = subscription_node(prefix, node.tag);
      if (!activeSource) {
        push(draftNodes, { type: node.type, original: node.tag, tag: nodeTag });
        continue;
      }
      if (taken[nodeTag]) {
        group_issue(`${tag(group)} 的节点「${nodeTag}」重名，请调整节点前缀`);
        continue;
      }
      taken[nodeTag] = true;
      named[node.tag] = nodeTag;
      const n = { tag: nodeTag, original: node.tag, type: node.type, node: node, endpoint: kind == 'endpoints' };
      push(nodes, n);
      push(subNodes, n);
      external[nodeTag] = n;
      node.tag = nodeTag;
    }
  }

  if (!activeSource) continue;
  for (let n in nodes) {
    if (n.node.detour == null)
      continue;
    if (named[n.node.detour])
      n.node.detour = named[n.node.detour];
    else
      delete n.node.detour;
  }
  sourceNodes[id] = nodes;
  hasMembers[id] = length(filter(nodes, (n) => n.type != 'shadowtls')) > 0;
  if (!hasMembers[id]) {
    const message = tag(group) + ' 的订阅没有可用节点';
    if (staged && !readfile(staged + '/' + id + '.json') && !sub)
      warn(message + '\n');
    else
      group_issue(message);
  }
}

// Check the final subscription overlay, including the staged download.
// A paused local endpoint still owns its label and identity directory.
function check_endpoints() {
  const inbound = { 'dns-in': true }, targets = {}, directories = {}, dns = {};
  for (let item in deviceItems)
    if (item.kind == 'inbound' && item.value.tag) inbound[item.value.tag] = true;

  function register(v, enabled) {
    if (v.tag && exists(inbound, v.tag)) group_issue('端点标签已被入站使用：' + v.tag);
    if (v.type == 'tailscale') {
      const dir = state_path(v.state_directory);
      if (exists(directories, dir)) group_issue('Tailscale 端点必须使用独立的 state_directory');
      directories[dir] = true;
    }
    if (enabled && v.tag) targets[v.tag] = v.type;
  }
  for (let item in profileItems)
    if (item.kind == 'endpoint') register(item.value, item.extra.enabled != '0');
  for (let entry in subNodes)
    if (entry.endpoint) register(entry.node, true);

  function check_rule(rule) {
    for (let tag in array(rule.preferred_by))
      if (!exists(targets, tag)) group_issue('路由规则 preferred_by 引用的端点 ' + tag + ' 不存在或已停用');
    for (let child in rule.rules ?? []) check_rule(child);
  }
  for (let rule in config.route?.rules ?? []) check_rule(rule);
  for (let server in config.dns?.servers ?? []) {
    if (server.type != 'tailscale') continue;
    const tag = server.endpoint;
    if (!tag || targets[tag] != 'tailscale') group_issue('DNS 服务器 ' + server.tag + ' 需要一个已启用的 Tailscale 端点');
    else if (exists(dns, tag)) group_issue('Tailscale 端点 ' + tag + ' 只能绑定一个 DNS 服务器');
    else dns[tag] = true;
  }
}
check_endpoints();

// A paused source can be the group's only member source. Keep the group in
// the editable profile but omit it from the runtime if no members remain.
function paused(group) {
  return !!group.extra.subscription?.policy_path && !group.extra.subscription.enabled;
}

// A legacy subscription may not have completed its first download yet.
groups = filter(groups, (g) => !g.extra.subscription.enabled || hasMembers[g.id] ||
  length(array(g.value.outbounds)) || length(g.extra.members.include_other_group) || g.extra.members.include_all_proxies);

function find(candidates, ref) {
  for (let o in candidates)
    if (o.value.tag == ref) return o;
  return null;
}

function resolve(ref) {
  return find(groups, ref) || find(proxies, ref) || external[ref] || length(filter(config.endpoints ?? [], (v) => v.tag == ref)) ? ref : null;
}

function global_group(group) {
  return group.id == 'global';
}

function global_members() {
  return filter(groups, (g) => !global_group(g) && !bool(g.extra.hidden));
}

function group_refs(group) {
  const refs = [];
  for (let ref in [ ...array(group.value.outbounds), ...array(group.extra.members.include_other_group) ]) {
    const member = find(groups, ref);
    if (member)
      push(refs, member);
  }
  return global_group(group) ? [ ...refs, ...global_members() ] : refs;
}


const groupRefs = {};
for (let group in groups)
  groupRefs[group.id] = group_refs(group);

// the way from a group to another through the groups they take, or null
function group_path(from, to, seen) {
  if (from == to)
    return [ from ];

  seen ??= {};
  if (seen[from.id])
    return null;

  seen[from.id] = true;
  for (let next in groupRefs[from.id]) {
    const rest = group_path(next, to, seen);
    if (rest)
      return [ from, ...rest ];
  }

  return null;
}

// Cache expanded members by section ID. Explicit group references stay
// nested; include_other_group copies the referenced group's resolved list.
const expanded = {};
function group_members(group) {
  const id = group.id;
  if (expanded[id] != null)
    return expanded[id];

  const members = [];
  const seen = {};
  let pattern = null;
  if (group.extra.members.policy_regex_filter) {
    try {
      pattern = regexp(group.extra.members.policy_regex_filter, 'i');
    }
    catch (e) {
      if (id == '@draft') group.filter_error = '正则表达式无效';
      else group_issue(`${tag(group)} 的 policy_regex_filter 正则表达式无效`);
      pattern = false;
    }
  }
  function add(name, dynamic, original) {
    if (seen[name] || (dynamic && (pattern === false || (pattern && !match(original ?? external[name]?.original ?? name, pattern)))))
      return;
    seen[name] = true;
    push(members, name);
  }
  function loop(other) {
    if (!other || !group_path(other, group))
      return false;
    group_issue(`策略组循环引用：${tag(group)} → ${tag(other)}`);
    return true;
  }

  for (let ref in array(group.value.outbounds)) {
    if (ref in disabled) continue;
    const other = find(groups, ref);
    if (loop(other) || (other && paused(other) && !length(group_members(other))))
      continue;
    const name = resolve(ref);
    if (name)
      add(name, false);
    else
      group_issue(`${tag(group)} 引用了不可用的出站：${ref}`);
  }
  for (let ref in array(group.extra.members.include_other_group)) {
    if (ref in disabled) continue;
    const other = find(groups, ref);
    if (!other) {
      group_issue(`${tag(group)} 引用了不可用的策略组：${ref}`);
      continue;
    }
    if (!loop(other))
      for (let name in group_members(other))
        add(name, true);
  }
  if (group.extra.members.include_all_proxies || global_group(group))
    for (let proxy in proxies)
      if (!(proxy.value.type in [ 'direct', 'shadowtls' ]))
        add(tag(proxy), true);
  for (let n in sourceNodes[id] ?? [])
    if (n.type != 'shadowtls') add(n.tag, true, n.original);
  if (global_group(group)) {
    for (let proxy in proxies)
      if (proxy.value.type == 'direct')
        add(tag(proxy), false);
    for (let other in global_members())
      if (!paused(other) || length(group_members(other))) add(tag(other), false);
  }

  if (!length(members) && paused(group)) {
    push(disabled, tag(group));
    return members;
  }
  if (!length(members) && id != '@draft')
    group_issue(`策略组「${tag(group)}」没有可用成员，请检查来源和筛选条件`);
  expanded[id] = members;
  return members;
}
// Group references are native tags. Do not move the first outbound when
// adding a subscription to a profile with an implicit route.final.
const outbounds = [];
for (let item in items) {
  if (item.kind != 'outbound') continue;
  const node = item.value;
  if (node.type in GROUPS) {
    const group = find(groups, node.tag);
    if (!group) continue;
    node.outbounds = group_members(group);
    if (!length(node.outbounds) && paused(group)) continue;
    if (node.default && !(node.default in node.outbounds)) {
      if (!(node.default in disabled) && !paused(group)) group_issue(`${node.tag} 的默认出站不是当前成员`);
      delete node.default;
    }
  }
  push(outbounds, node);
}

// A selector draft reads only the existing cache. It never fetches a URL
// or participates in the generated config or other groups' expansion.
if (draft) {
  const group = { id: '@draft', value: { outbounds: draft.outbounds }, extra: { members: draft.members ?? {} } };
  const prefix = subscription_prefix(draft);
  sourceNodes[group.id] = map(sourceNodes[draft.source] ?? draftNodes, (n) =>
    ({ type: n.type, original: n.original, tag: subscription_node(prefix, n.original) }));
  const choices = group_members(group);
  const cached = map(draftNodes, (n) => ({ tag: n.tag, name: n.original }));
  writefile(report, sprintf('%J', { choices, cached, filter_error: group.filter_error }));
} else if (report) {
  const nodes = {};
  for (let id, entries in sourceNodes)
    nodes[id] = map(entries, (n) => n.endpoint
      ? { tag: n.tag, name: n.original, endpoint: n.type } : n.type == 'shadowtls'
      ? { tag: n.tag, name: n.original, hidden: true } : { tag: n.tag, name: n.original });
  writefile(report, sprintf('%J', { members: expanded, nodes: nodes, issues: issues }));
}

// a node of a subscription resolves its server with the DNS servers of the
// profile: one of the subscription's own is dropped, so the default resolver
// of the route does it
const dnsServerTags = map(config.dns?.servers ?? [], (server) => server.tag);
for (let n in subNodes) {
  const resolver = n.node.domain_resolver;
  const server = (type(resolver) == 'object') ? resolver.server : resolver;
  if (server != null && !(server in dnsServerTags))
    delete n.node.domain_resolver;
}
let at = length(outbounds);
while (at > 1 && outbounds[at - 1].type in GROUPS) at--;
for (let n in subNodes) {
  if (n.endpoint) {
    config.endpoints ??= [];
    push(config.endpoints, n.node);
  } else splice(outbounds, at++, 0, n.node);
}
if (length(outbounds) || config.outbounds != null) config.outbounds = outbounds;
printf('%.J\n', config);
