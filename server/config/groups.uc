// Expand configured members and downloaded nodes without touching the store.
'use strict';
import { reference_tag, reference_key } from './references.uc';
import { array, GROUPS } from './native.uc';

/**
 * @typedef {object} PolicyGroup
 * @property {string} id
 * @property {object} value
 * @property {object} extra
 */

/** @param {{external_policy_name_prefix: string}} section */
function subscription_prefix(section) {
  const prefix = section?.external_policy_name_prefix;
  return type(prefix) == 'string' ? trim(prefix) : '';
}

/**
 * @param {string} prefix
 * @param {string} tag
 */
function subscription_node(prefix, tag) {
  return length(prefix) ? prefix + ' · ' + tag : tag;
}

/**
 * @param {array} profileItems
 * @param {array} items
 * @param {{draft: object, quiet: boolean, sources: object}} options
 */
export function expand_groups(profileItems, items, options) {
  const disabled = map(filter(profileItems, (i) => i.kind in [ 'outbound', 'endpoint' ] && i.extra.enabled == '0'), (i) => i.value.tag);
  /** @param {string|boolean|integer|null} value */
  function bool(value) {
    return value in [ '1', 'true', 'yes', 'on' ];
  }

  /** @param {PolicyGroup} item */
  function tag(item) {
    return item.value.tag || item.id;
  }

  const outboundItems = filter(items, (item) => item.kind == 'outbound');
  let groups = filter(outboundItems, (item) => item.value.type in GROUPS);
  const proxies = filter(outboundItems, (item) => !(item.value.type in GROUPS));
  // A policy_path owns its download. Stage changed downloads
  // under a private directory, falling back to the current cache for others.
  const draft = options.draft;
  const draftNodes = [];
  const issues = [];
  /** @param {string} message */
  function group_issue(message) {
    push(issues, message);
    if (!options.quiet) warn('hako: ' + message + '\n');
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
    const prefix = subscription_prefix(group.extra.subscription);
    const sub = options.sources[id];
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
      for (let dial in [n.node, n.node.derp_dialer, n.node.wireguard_dialer]) {
        const ref = dial?.detour;
        if (ref == null) continue;
        const target = named[reference_tag(ref)];
        if (target) dial.detour = type(ref) == 'object' ? { ...ref, tag: target } : target;
        else delete dial.detour;
      }
    }
    sourceNodes[id] = nodes;
    hasMembers[id] = length(filter(nodes, (n) => n.type != 'shadowtls')) > 0;
    if (!hasMembers[id]) {
      const message = tag(group) + ' 的订阅没有可用节点';
      if (sub) group_issue(message);
    }
  }

  // A paused source can be the group's only member source. Keep the group in
  // the editable profile but omit it from the runtime if no members remain.
  /** @param {PolicyGroup} group */
  function paused(group) {
    return !!group.extra.subscription?.policy_path && !group.extra.subscription.enabled;
  }

  // A provider can still be waiting for its first successful download.
  groups = filter(groups, (g) => !g.extra.subscription.enabled || hasMembers[g.id] ||
    length(array(g.value.outbounds)) || length(array(g.extra.members.include_other_group)) || g.extra.members.include_all_proxies);

  /**
   * @param {array} candidates
   * @param {string} ref
   */
  function find(candidates, ref) {
    for (let o in candidates)
      if (o.value.tag == ref) return o;
    return null;
  }

  /** @param {string} ref */
  function resolve(ref) {
    return find(groups, ref) || find(proxies, ref) || external[ref] || length(filter(items, (v) => v.kind == 'endpoint' && v.value.tag == ref)) ? ref : null;
  }

  /** @param {PolicyGroup} group */
  function global_group(group) {
    return group.id == 'global';
  }

  function global_members() {
    return filter(groups, (g) => !global_group(g) && !bool(g.extra.hidden));
  }

  /** @param {PolicyGroup} group */
  function group_refs(group) {
    const refs = [];
    for (let ref in [ ...array(group.value.outbounds), ...array(group.extra.members.include_other_group) ]) {
      const member = find(groups, reference_tag(ref));
      if (member)
        push(refs, member);
    }
    return global_group(group) ? [ ...refs, ...global_members() ] : refs;
  }


  const groupRefs = {};
  for (let group in groups)
    groupRefs[group.id] = group_refs(group);

  // the way from a group to another through the groups they take, or null
  /**
   * @param {PolicyGroup} from
   * @param {PolicyGroup} to
   * @param {object} [seen]
   */
  function group_path(from, to, seen) {
    if (from.id === to.id)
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
  /** @param {PolicyGroup} group */
  function group_members(group) {
    const id = group.id;
    if (expanded[id] != null)
      return expanded[id];

    const members = [];
    const seen = {};
    let pattern = null;
    const expression = group.extra.members.policy_regex_filter;
    if (type(expression) == 'string' && length(expression)) {
      try {
        pattern = regexp(expression, 'i');
      }
      catch (e) {
        if (id == '@draft') group.filter_error = '正则表达式无效';
        else group_issue(`${tag(group)} 的 policy_regex_filter 正则表达式无效`);
        pattern = false;
      }
    }
    /**
     * @param {string|object} name
     * @param {boolean} [dynamic]
     * @param {string} [original]
     */
    function add(name, dynamic, original) {
      const key = reference_key(name);
      const destination = reference_tag(name);
      if (seen[key] || (dynamic && pattern === false)) return;
      if (dynamic && type(pattern) == 'regexp') {
        const label = original ?? external[destination]?.original ?? destination;
        if (type(label) != 'string' || !match(label, pattern)) return;
      }
      seen[key] = true;
      push(members, name);
    }
    /** @param {PolicyGroup} other */
    function loop(other) {
      if (!other || !group_path(other, group))
        return false;
      group_issue(`策略组循环引用：${tag(group)} → ${tag(other)}`);
      return true;
    }

    for (let value in array(group.value.outbounds)) {
      const ref = reference_tag(value);
      if (ref in disabled) continue;
      const other = find(groups, ref);
      if (loop(other) || (other && paused(other) && !length(group_members(other))))
        continue;
      const name = resolve(ref);
      if (name)
        add(value, false);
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
      if (node.default && !(reference_key(node.default) in map(node.outbounds, reference_key))) {
        if (!(reference_tag(node.default) in disabled) && !paused(group)) group_issue(`${node.tag} 的默认出站不是当前成员`);
        delete node.default;
      }
    }
    push(outbounds, node);
  }

  // A selector draft reads only the existing cache. It never fetches a URL
  // or participates in the generated config or other groups' expansion.
  let report;
  if (draft) {
    const group = { id: '@draft', value: { outbounds: draft.outbounds }, extra: { members: draft.members ?? {} } };
    const prefix = subscription_prefix(draft);
    sourceNodes[group.id] = map(array(sourceNodes[draft.source] ?? draftNodes), (n) =>
      ({ type: n.type, original: n.original, tag: subscription_node(prefix, n.original) }));
    const choices = group_members(group);
    const cached = map(draftNodes, (n) => ({ tag: n.tag, name: n.original }));
    report = { choices, cached, filter_error: group.filter_error };
  } else {
    const nodes = {};
    for (let id, entries in sourceNodes)
      nodes[id] = map(array(entries), (n) => n.endpoint
        ? { tag: n.tag, name: n.original, endpoint: n.type,
          ...(n.type == 'wireguard' ? { peers: map(filter(n.node.peers ?? [], p => p.tag), p => p.tag) } : {}) } : n.type == 'shadowtls'
        ? { tag: n.tag, name: n.original, hidden: true } : { tag: n.tag, name: n.original });
    report = { members: expanded, nodes, issues };
  }

  return { subNodes, outbounds, report, issues };
};
