'use strict';
'require baseclass';
'require form';
'require validation';
'require hako.form as fields';
'require hako.network as net';
'require hako.api as api';
'require hako.ui as controls';

const { list, choices } = fields;
const { button } = controls;
const protocols = ['http','tls','quic','stun','wireguard','tailscale-disco','dns','bittorrent','dtls','ssh','rdp','ntp'];
const flags = ['query_dnssec', 'ip_accept_any', 'ip_is_private', 'source_ip_is_private'];
const maps = ['interface_address', 'dns_server_address', 'dns_search_domain'];
const dnsKeys = [
  'query_type', 'query_client_subnet', 'query_dnssec', 'preferred_by', 'dns_server_address', 'dns_search_domain',
  'match_response', 'response_rcode', 'response_answer', 'response_ns', 'response_extra', 'ip_accept_any',
  'domain', 'domain_suffix', 'domain_keyword', 'domain_regex', 'ip_cidr', 'ip_is_private', 'source_ip_cidr',
  'source_ip_is_private', 'source_mac_address', 'source_hostname', 'port', 'port_range', 'source_port', 'source_port_range',
  'network', 'protocol', 'ip_version', 'inbound', 'auth_user', 'interface_address', 'default_interface_address',
  'gateway_mac_address', 'process_name', 'process_path', 'process_path_regex', 'user', 'user_id', 'rule_set', 'clash_mode'
];
const rcodes = 'NOERROR FORMERR SERVFAIL NXDOMAIN NOTIMP REFUSED YXDOMAIN YXRRSET NXRRSET NOTAUTH NOTZONE DSOTYPENI BADSIG BADKEY BADTIME BADMODE BADNAME BADALG BADTRUNC BADCOOKIE'.split(' ');
const routeKeys = [...dnsKeys.slice(dnsKeys.indexOf('domain')), 'client', 'preferred_by', 'dns_server_address', 'dns_search_domain'];
const headlessKeys = ['domain', 'domain_suffix', 'domain_keyword', 'domain_regex', 'ip_cidr', 'source_ip_cidr',
  'port', 'port_range', 'source_port', 'source_port_range', 'network', 'query_type', 'process_name', 'process_path',
  'process_path_regex', 'default_interface_address'];
const sourceMatch = 'rule_set_ip_cidr_match_source';

function rcode(input) {
  const code = String(input).toUpperCase();
  if (rcodes.includes(code)) return code;
  if (code === 'NOTIMPL') return 'NOTIMP';
  if (/^\d+$/.test(code) && Number(code) <= 4095) return Number(code);
  throw new Error('请填写响应码名称或 0 到 4095 的整数');
}

function formatMap(raw) {
  return Object.entries(raw || {}).flatMap(([key, values]) => list(values).map(v => key + ' = ' + v));
}

function address(value) {
  const [ip, prefix, extra] = value.split('/');
  const bits = validation.parseIPv4(ip) ? 32 : validation.parseIPv6(ip) ? 128 : 0;
  return bits && extra == null && (prefix == null || (/^\d+$/.test(prefix) && Number(prefix) <= bits));
}

function values(key, rows, refs) {
  if (!rows.length) throw new Error('请填写 ' + key);
  if (maps.includes(key)) {
    const result = Object.create(null);
    for (const line of rows) {
      const i = line.indexOf('=');
      const name = line.slice(0, i).trim();
      const value = line.slice(i + 1).trim();
      if (i < 1 || !name || !value) throw new Error(key + ' 请使用名称 = 值的格式');
      if (key === 'interface_address' ? /[\s/]/.test(name) : !refs.config.has(name))
        throw new Error(key + ' 名称无效：' + name);
      if (key === 'dns_search_domain' ? /[\s/]/.test(value) : !address(value))
        throw new Error(key + ' 的值无效：' + value);
      (result[name] ??= []).push(value);
    }
    return result;
  }
  if (key === 'query_type') return rows.map(v => {
    if (/^\d+$/.test(v) && +v <= 65535) return Number(v);
    if (!/^[a-z][a-z0-9-]*$/i.test(v)) throw new Error('无效的查询类型：' + v);
    return v.toUpperCase();
  });
  if (['port', 'source_port', 'user_id'].includes(key)) return rows.map(v => {
    if (!/^\d+$/.test(v) || +v > (key === 'user_id' ? 2147483647 : 65535)) throw new Error(key + ' 数值无效');
    return Number(v);
  });
  if (key.endsWith('port_range') && rows.some(v => !/^\d*:\d*$/.test(v) || v === ':' || v.split(':').some(n => +n > 65535)))
    throw new Error(key + ' 请填写有效端口范围');
  if (key.endsWith('mac_address') && rows.some(v => !/^([a-f\d]{2}[:-]){5}[a-f\d]{2}$/i.test(v)))
    throw new Error(key + ' 请填写 MAC 地址');
  if (['ip_cidr', 'source_ip_cidr', 'default_interface_address', 'query_client_subnet'].includes(key) && !rows.every(address))
    throw new Error(key + ' 请填写 IP 地址或 CIDR 前缀');
  return rows;
}

function references(profile) {
  const active = profile.items.filter(s => s.extra.enabled);
  const servers = active.filter(s => s.kind === 'dns_server');
  return {
    servers: servers.map(s => s.value.tag),
    config: new Set(servers.filter(s => ['local', 'tailscale'].includes(s.value.type)).map(s => s.value.tag)),
    sets: active.filter(s => s.kind === 'rule_set').map(s => s.value.tag)
  };
}

async function context(profile, kind) {
  const refs = references(profile);
  refs.kind = kind;
  if (kind === 'inline') return refs;
  const [info, devices] = await Promise.all([L.resolveDefault(api.call('status'), {}), net.devices()]);
  refs.clients = devices.clients;
  refs.endpoints = profile.items.filter(s => s.kind === 'endpoint' && s.extra.enabled).map(s => s.value.tag)
    .concat((profile.subscription_endpoints || []).map(e => e.tag));
  const inbounds = profile.items.filter(s => s.kind === 'inbound');
  refs.inbound = inbounds.filter(s => s.extra.enabled && s.value.tag).map(s => s.value.tag);
  const dns = info.takeover?.dns?.tag;
  if (dns && !inbounds.some(s => s.value.tag === dns)) refs.inbound.push(dns);
  refs.inbound.push(...refs.endpoints);
  refs.modes = info.clash_api?.modes || ['Rule', 'Direct', 'Global'];
  return refs;
}

function conditions(binding, source, refs, tab) {
  const { add } = binding;
  const matches = refs.kind === 'dns' ? dnsKeys : refs.kind === 'route' ? routeKeys : headlessKeys;
  const multi = {
    network: refs.kind === 'dns' ? ['tcp', 'udp'] : ['tcp', 'udp', 'icmp'], protocol: protocols,
    rule_set: refs.sets, preferred_by: refs.kind === 'route' ? refs.endpoints : [...refs.config], inbound: refs.inbound
  };
  const select = { ip_version: choices(['4', '6']), clash_mode: choices(refs.modes || []), match_response: refs.responses };
  source.conditions = matches.filter(k => source[k] != null && source[k] !== false);
  add(tab, 'conditions', form.MultiValue, { choices: choices(matches), title: '匹配条件' });
  if (source.match_response != null) source.match_response = source.match_response === true ? 'true' : 'tag:' + source.match_response;
  for (const key of matches) {
    if (flags.includes(key)) continue;
    const when = { conditions: key, '!contains': true };
    if (maps.includes(key)) source[key] = formatMap(source[key]);
    if (key === 'response_rcode') {
      const opt = add(tab, key, form.Value, { when });
      for (const code of rcodes) opt.value(code);
    } else if (select[key]) add(tab, key, form.ListValue, { when, choices: select[key] });
    else if (multi[key]) add(tab, key, form.MultiValue, { when, choices: choices(multi[key]) });
    else {
      const opt = add(tab, key, form.DynamicList, { when, literal: key.endsWith('_regex') || key === 'auth_user' });
      if (key === 'source_mac_address') {
        opt.datatype = 'macaddr';
        for (const [mac, label] of Object.entries(refs.clients)) opt.value(mac, label);
      }
      if (maps.includes(key)) opt.description = key === 'interface_address' ? '每行填写 接口 = 地址段' : '每行填写 DNS 服务器名称 = 值';
    }
  }
  if (refs.kind !== 'inline') add(tab, sourceMatch, form.Flag, { when: { conditions: 'rule_set', '!contains': true } });
  return next => {
    const selected = list(binding.get('conditions'));
    delete next.conditions;
    for (const key of matches) {
      if (!selected.includes(key)) {
        delete next[key];
        continue;
      }
      if (flags.includes(key)) {
        next[key] = true;
        continue;
      }
      const raw = binding.get(key);
      if (!list(raw).some(v => String(v).trim())) throw new Error('请填写 ' + key);
      if (key === 'match_response') next[key] = raw === 'true' ? true : raw.slice(4);
      else if (key === 'ip_version') next[key] = Number(raw);
      else if (key === 'response_rcode') next[key] = rcode(raw);
      else if (key === 'clash_mode') next[key] = raw;
      else {
        const entries = list(raw).map(String).filter(s => s.trim())
          .map(s => key.endsWith('_regex') || key === 'auth_user' ? s : s.trim());
        if (!fields.same(entries, list(source[key]).map(String))) next[key] = values(key, entries, refs);
        else if (maps.includes(key) && !entries.length) delete next[key];
      }
    }
    if (!next.rule_set) delete next[sourceMatch];
  };
}

// Inline rule sets and logical rules share the same list of editable drafts.
async function ruleList(part, initial, container, kind = 'inline') {
  const node = container || E('div', { class: 'cbi-section' });
  const rules = new Set();
  const suffix = container ? '子规则' : '规则';
  const toolbar = controls.actions(
    button('添加普通' + suffix, () => append({}), 'add'),
    button('添加逻辑' + suffix, () => append({ type: 'logical', mode: 'and', rules: [] }), 'add')
  );
  node.append(toolbar);

  // Renumber headings without changing the form IDs or losing unsaved values.
  let prefix = '';
  function renumber(path = prefix) {
    prefix = path;
    let index = 0;
    for (const rule of rules) rule.number?.(prefix + ++index);
  }

  async function append(value) {
    const rule = await part(value, false);
    rules.add(rule);
    const remove = button(kind === 'inline' ? '删除' : '移除此子规则', () => {
      rules.delete(rule);
      rule.node.remove();
      renumber();
    }, 'remove');
    if (kind === 'inline') {
      const label = E('span');
      const title = (value.type === 'logical' ? '逻辑' : '普通') + suffix;
      remove.classList.add('pull-right');
      rule.node.querySelector('h3').replaceChildren(remove, label);
      rule.number = id => {
        label.textContent = title + ' ' + id;
        remove.setAttribute('aria-label', '删除' + label.textContent);
        rule.children?.renumber(id + '.');
      };
      rule.number(prefix + rules.size);
    } else rule.node.append(remove);

    if (kind === 'inline' && container) node.append(rule.node);
    else toolbar.before(rule.node);
  }

  for (const rule of initial) await append(rule);
  return { node, renumber, read: () => Promise.all([...rules].map(rule => rule.read())) };
}

// One tree editor for DNS rules, route rules and inline rule sets.
function tree(refs, actionFields) {
  let sequence = 0;
  async function part(old, root) {
    const id = 'rule_' + sequence++;
    const source = { ...old };
    const map = new form.JSONMap({ [id]: {} });
    const group = old.type === 'logical';
    const section = map.section(form.NamedSection, id, id, root ? null : group ? '逻辑子规则' : '普通子规则');
    const binding = fields.bind(map, section, source);
    const tab = root ? 'match' : null;
    let action;
    if (root) {
      section.tab('match', '匹配条件');
      section.tab('action', '动作');
      action = actionFields(binding, old);
    }
    const apply = group ? null : conditions(binding, source, refs, tab);
    if (group) binding.add(tab, 'mode', form.ListValue, { choices: { and: 'AND', or: 'OR' }, fallback: 'and', empty: false });
    binding.add(tab, 'invert', form.Flag);
    const node = await map.render();
    let children;
    if (group) {
      const container = root ? node.querySelector('[data-tab-title][data-tab="match"]') : node;
      children = await ruleList(part, old.rules || [], container, refs.kind);
    }
    return { node, children, async read() {
      await fields.parse(map);
      const next = binding.read(old, name => name === 'action');
      if (action) action(next);
      if (apply) apply(next);
      if (group) {
        next.rules = await children.read();
        if (!next.rules.length) throw new Error('逻辑规则至少需要一条子规则');
      } else if (!root && !Object.keys(next).some(k => !['invert', 'type'].includes(k))) {
        throw new Error('普通子规则至少需要一个匹配条件');
      }
      return next;
    } };
  }

  return part;
}

function entries(rule, route = false) {
  if (rule.type === 'logical')
    return [[(rule.mode || 'and').toUpperCase(), (rule.rules || []).length + ' 条子规则']];
  const matches = route ? routeKeys : dnsKeys;
  const keys = matches.filter(key => rule[key] != null && rule[key] !== false);
  if (!keys.length) return [['ALL', null]];
  return keys.map(key => {
    const label = route && key === 'rule_set' ? 'rule_set ' + (rule[sourceMatch] ? '来源地址' : '目标地址') : key;
    const value = rule[key];
    return [label, value === true ? true : (maps.includes(key) ? formatMap(value) : list(value)).join(', ')];
  });
}

function tableRow(row) {
  const matches = entries(row.value, row.kind === 'route_rule');
  if (row.value.invert) matches[0][0] = 'NOT ' + matches[0][0];
  return { ...row, matches };
}

const columns = ['匹配条件', '值'].map((title, index) => [
  title, row => E('span', {}, row.matches.flatMap((pair, i) => [
    i ? E('br') : '', String(pair[index] ?? '—')
  ]))
]);

function summary(rule, route = false) {
  return (rule.invert ? 'NOT ' : '') + entries(rule, route).map(([label, value]) => {
    if (value == null || value === true) return label;
    return label + (rule.type === 'logical' || label.startsWith('rule_set ') ? ' · ' : ' ') + value;
  }).join(' · ');
}

return baseclass.extend({ references, context, tree, ruleList, entries, tableRow, columns, summary, rcode, rcodes, protocols });
