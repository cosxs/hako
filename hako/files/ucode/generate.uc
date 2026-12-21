#!/usr/bin/ucode
// Build a disposable runtime document. Never round-trip JSON through forms.
'use strict';

import { cursor } from 'uci';
import { readfile, writefile } from 'fs';
import { current_profile, subscription_file, subscription_prefix, subscription_node } from 'hako.profile';
import { router_users, bypass_ids, tun_mac_filter, tun_route } from 'hako.config';
import { array, GROUPS, DEVICE_FILE, profile_file, load_document, read_items, assemble } from 'hako.native';

const uci = cursor(getenv('HAKO_CONFDIR'), getenv('HAKO_SAVEDIR'));
uci.load('hako');
const profile = current_profile(uci);
const config = load_document(profile_file(profile));
const device = load_document(DEVICE_FILE);
const hasDnsListener = length(filter(device.inbounds ?? [], (v) => v.tag == 'dns-in'));
function active(owner, doc) {
  return filter(read_items(uci, owner, doc), (item) => item.extra.enabled != '0');
}
const profileItems = read_items(uci, profile, config);
const disabled = map(filter(profileItems, (i) => i.kind == 'outbound' && i.extra.enabled == '0'), (i) => i.value.tag);
const items = filter(profileItems, (i) => i.extra.enabled != '0');
assemble(config, items, false);
assemble(device, active('@device', device), true);

if (device.log) config.log = device.log;
config.inbounds = device.inbounds ?? [];
config.route = { ...(config.route ?? {}), auto_detect_interface: device.route?.auto_detect_interface ?? true };
config.experimental = { ...(config.experimental ?? {}) };
for (let name in [ 'clash_api', 'cache_file' ]) {
  if (device.experimental?.[name]) config.experimental[name] = device.experimental[name];
  else delete config.experimental[name];
}
const services = filter(config.services ?? [], (s) => s.type != 'api');
if (length(device.services)) push(services, ...device.services);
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
if (tun && tun.dns_mode != 'disabled' && !hasDnsListener)
  push(config.inbounds, { type: 'direct', tag: 'dns-in', listen: '::', listen_port: 1053 });

function bool(value) {
  return value in [ '1', 'true', 'yes', 'on' ];
}

function list(value) {
  if (type(value) == 'array')
    return value;

  return (value != null && value != '') ? [ value ] : [];
}

function tag(section) {
  return section.tag || section['.name'];
}
const sections = map(filter(items, (i) => i.kind == 'outbound'),
  (i) => ({ ...i.value, ...i.extra, '.name': i.id }));
let groups = filter(sections, (s) => s.type in GROUPS);
const proxies = filter(sections, (s) => !(s.type in GROUPS));
// A policy_path owns its download. Stage changed downloads
// under a private directory, falling back to the current cache for others.
const staged = getenv('HAKO_STAGED_SOURCES');
const report = getenv('HAKO_GROUP_REPORT');
const issues = [];
function group_issue(message) {
  push(issues, message);
  warn(`hako: ${message}\n`);
}

const subNodes = [];
const external = {};
const sourceNodes = {};
const taken = {};
for (let section in [ ...sections, ...(config.endpoints ?? []) ]) {
  if (!section.tag) continue;
  if (taken[tag(section)])
    group_issue(`重复的出站标签：${tag(section)}`);
  taken[tag(section)] = true;
}

for (let group in groups) {
  if (!group.policy_path)
    continue;
  const id = group['.name'];
  const path = subscription_file(profile, id);
  const prefix = subscription_prefix(group);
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

  for (let n in nodes) {
    if (n.node.detour == null)
      continue;
    if (named[n.node.detour])
      n.node.detour = named[n.node.detour];
    else
      delete n.node.detour;
  }
  sourceNodes[id] = filter(nodes, (n) => n.type != 'shadowtls');
  if (!length(sourceNodes[id])) {
    const message = tag(group) + ' 的订阅没有可用节点';
    if (staged && !readfile(staged + '/' + id + '.json') && !sub)
      warn(message + '\n');
    else
      group_issue(message);
  }
}

// A migrated, never downloaded source has no usable outbound yet. Keep it
// editable in UCI, but do not create a bogus empty group on startup.
groups = filter(groups, (g) => !g.policy_path || length(sourceNodes[g['.name']]) ||
  length(list(g.outbounds)) || length(list(g.include_other_group)) || bool(g.include_all_proxies));


function find(candidates, ref) {
  for (let o in candidates)
    if (o.tag == ref) return o;
  return null;
}

function resolve(ref) {
  return find(groups, ref) || find(proxies, ref) || external[ref] || find(config.endpoints ?? [], ref) ? ref : null;
}

function global_group(group) {
  return group['.name'] == 'global';
}

function global_members() {
  return filter(groups, (g) => !global_group(g) && !bool(g.hidden));
}

function group_refs(group) {
  const refs = [];
  for (let ref in [ ...list(group.outbounds), ...list(group.include_other_group) ]) {
    const member = find(groups, ref);
    if (member)
      push(refs, member);
  }
  return global_group(group) ? [ ...refs, ...global_members() ] : refs;
}


const groupRefs = {};
for (let group in groups)
  groupRefs[group['.name']] = group_refs(group);

// the way from a group to another through the groups they take, or null
function group_path(from, to, seen) {
  if (from == to)
    return [ from ];

  seen ??= {};
  if (seen[from['.name']])
    return null;

  seen[from['.name']] = true;
  for (let next in groupRefs[from['.name']]) {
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
  const id = group['.name'];
  if (expanded[id] != null)
    return expanded[id];

  const members = [];
  const seen = {};
  let pattern = null;
  if (group.policy_regex_filter) {
    try {
      pattern = regexp(group.policy_regex_filter, 'i');
    }
    catch (e) {
      group_issue(`${tag(group)} 的 policy_regex_filter 正则表达式无效`);
      pattern = false;
    }
  }
  function add(name, dynamic) {
    if (seen[name] || (dynamic && (pattern === false || (pattern && !match(external[name]?.original ?? name, pattern)))))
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

  for (let ref in list(group.outbounds)) {
    if (ref in disabled) continue;
    const other = find(groups, ref);
    if (loop(other))
      continue;
    const name = resolve(ref);
    if (name)
      add(name, false);
    else
      group_issue(`${tag(group)} 引用了不可用的出站：${ref}`);
  }
  for (let ref in list(group.include_other_group)) {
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
  if (bool(group.include_all_proxies) || global_group(group))
    for (let proxy in proxies)
      if (!(proxy.type in [ 'direct', 'shadowtls' ]))
        add(tag(proxy), true);
  for (let n in sourceNodes[id] ?? [])
    add(n.tag, true);
  if (global_group(group)) {
    for (let proxy in proxies)
      if (proxy.type == 'direct')
        add(tag(proxy), false);
    for (let other in global_members())
      add(tag(other), false);
  }

  if (!length(members))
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
    if (node.default && !(node.default in node.outbounds)) {
      if (!(node.default in disabled)) group_issue(`${node.tag} 的默认出站不是当前成员`);
      delete node.default;
    }
  }
  push(outbounds, node);
}

if (report) {
  const nodes = {};
  for (let id, entries in sourceNodes)
    nodes[id] = map(entries, (n) => ({ tag: n.tag, name: n.original }));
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
