'use strict';
'require baseclass';
'require form';
'require hako.form as fields';

const choices = (...names) => fields.choices(names);

function parseHeaders(rows) {
  const result = Object.create(null);
  for (const line of rows) {
    const colon = line.indexOf(':');
    const name = line.slice(0, colon).trim();
    if (colon < 1 || !name) throw new Error('headers 请使用 Name: value 格式');
    const value = line.slice(colon + 1).trim();
    result[name] = result[name] == null ? value : [...fields.list(result[name]), value];
  }
  return result;
}

const headers = {
  format: value => Object.entries(value).flatMap(([name, v]) => fields.list(v).map(s => name + ': ' + s)),
  parse: parseHeaders
};

function endpoints(profile) {
  return profile.items.filter(s => s.kind === 'endpoint' && s.extra.enabled).map(s => s.value)
    .concat(profile.subscription_endpoints || []);
}

function tlsFields({ add }, required, transport = required ? 'dns' : 'http') {
  const tls = (key, widget, when = {}, choices, fallback) => add('tls', 'tls.' + key, widget, {
    title: key, choices, fallback, empty: key !== 'utls.fingerprint',
    parse: ['handshake_timeout', 'fragment_fallback_delay'].includes(key) ? fields.time : null,
    when: transport === 'dns' ? { type: /^(tls|quic|https|h3)$/, ...when } : when
  });
  const versions = choices('1.0', '1.1', '1.2', '1.3');
  tls('enabled', form.Flag, {}, null, required).readonly = required;
  tls('engine', form.ListValue, {}, choices('go', 'apple', 'windows'));
  tls('server_name');
  tls('disable_sni', form.Flag);
  tls('insecure', form.Flag);
  tls('alpn', form.DynamicList);
  tls('min_version', form.ListValue, {}, versions);
  tls('max_version', form.ListValue, {}, versions);
  tls('handshake_timeout');
  for (const key of ['cipher_suites', 'curve_preferences']) tls(key, form.DynamicList);
  for (const key of ['kernel_tx', 'kernel_rx']) tls(key, form.Flag);
  tls('fragment', form.ListValue, {}, choices('segment', 'disorder', 'record'));
  tls('fragment_fallback_delay');
  tls('spoof');
  tls('spoof_method', form.ListValue, {}, choices('wrong-sequence', 'wrong-checksum', 'wrong-ack', 'wrong-md5', 'wrong-timestamp'));
  tls('ech.enabled', form.Flag);
  tls('ech.config', form.TextValue);
  tls('ech.config_path', form.Value);
  tls('ech.query_server_name', form.Value);
  if (transport !== 'quic') {
    const stream = transport === 'dns' ? { type: /^(tls|https)$/ } :
      transport === 'http' ? { version: /^[012]$/ } : {};
    const utls = tls('utls.enabled', form.Flag, stream);
    tls('utls.fingerprint', form.ListValue, stream,
      choices('chrome', 'firefox', 'edge', 'safari', '360', 'qq', 'ios', 'android', 'random', 'randomized',
        'chrome_psk', 'chrome_psk_shuffle', 'chrome_padding_psk_shuffle', 'chrome_pq', 'chrome_pq_psk'), 'chrome');
    const reality = tls('reality.enabled', form.Flag, stream);
    reality.onchange = (_, sid, value) => {
      if (value === '1') utls.getUIElement(sid).setValue('1');
    };
    for (const key of ['public_key', 'short_id'])
      tls('reality.' + key, form.Value, stream);
  }
  for (const key of ['certificate', 'client_certificate', 'client_key']) {
    tls(key + '_path');
    tls(key, form.TextValue);
  }
  for (const key of ['certificate_sha256', 'certificate_public_key_sha256']) tls(key, form.DynamicList);
}

function checkTls(next, quic, previous) {
  const tls = next.tls;
  if (!tls) return;
  if (Number(tls.min_version) > Number(tls.max_version)) throw new Error('最高 TLS 版本不能低于最低版本');
  if (tls.reality?.enabled && !tls.reality.public_key && !quic)
    throw new Error('请填写 Reality 公钥');
  if (fields.same(tls, previous)) return;
  if (tls.reality?.enabled && !tls.utls?.enabled)
    tls.utls = { ...tls.utls, enabled: true };
  if (tls.utls?.enabled && !previous?.utls?.enabled && !tls.utls.fingerprint)
    tls.utls.fingerprint = 'chrome';
  if (!Object.keys(tls).length) delete next.tls;
}

function outbound(binding, profile, old, tab, path, when = {}, options, fallback) {
  const { add, section, sid, get } = binding;
  const endpointsList = endpoints(profile).filter(e => path !== 'detour' || e.tag !== old.tag);
  const endpointOptions = new Map();
  const outbounds = profile.items.filter(s => s.kind === 'outbound' && (path === 'detour'
    ? s.extra.enabled && s.value.type !== 'direct' && s.id !== 'global' && s.value.tag !== old.tag
    : !s.extra.hidden || s.value.type === 'direct')).map(s => s.value.tag);
  const tags = options || choices(...outbounds, ...endpointsList.map(e => e.tag));
  add(tab, path, form.ListValue, { when, choices: tags, format: v => v.tag ?? v, empty: path !== 'final', fallback });
  for (const endpoint of endpointsList) {
    const peers = (endpoint.peers || []).map(peer => peer.tag || peer).filter(tag => typeof tag === 'string' && tag);
    const exit = endpoint.type === 'tailscale';
    if (!exit && !peers.length) continue;
    const key = exit ? 'exit_node' : 'peer';
    const args = [exit ? form.Value : form.ListValue, 'endpoint_' + endpointOptions.size, key];
    const opt = tab ? section.taboption(tab, ...args) : section.option(...args);
    opt.depends({ ...when, [path]: endpoint.tag });
    if (!exit) {
      opt.value('', '第一个对等方');
      for (const name of peers) opt.value(name);
    }
    const selected = binding.source[path];
    if (selected?.tag === endpoint.tag) opt.default = selected[key] || '';
    endpointOptions.set(endpoint.tag, { key, opt });
  }
  return next => {
    const tag = get(path);
    const option = endpointOptions.get(tag);
    if (!option || !option.opt.isActive(sid)) return;
    const value = (option.opt.formvalue(sid) || '').trim();
    if (value !== (next[path]?.[option.key] || ''))
      next[path] = value ? { tag, [option.key]: value } : tag;
  };
}

function dialFields(binding, profile, row, when = {}) {
  const active = profile.items.filter(s => s.extra.enabled);
  const dial = (key, widget, options = {}) =>
    binding.add('dial', key, widget, { ...options, when: { ...when, ...options.when } });
  const update = outbound(binding, profile, row?.value || {}, 'dial', 'detour', when);
  dial('bind_interface');
  const resolvers = active.filter(s => s.kind === 'dns_server' && s.value.type !== 'fakeip' && s !== row);
  dial('domain_resolver', form.ListValue, { choices: choices(...resolvers.map(s => s.value.tag)), member: 'server' });
  dial('connect_timeout', form.Value, { parse: fields.time });
  dial('inet4_bind_address').datatype = 'ip4addr';
  dial('inet6_bind_address').datatype = 'ip6addr';
  dial('routing_mark', form.Value, { parse: fields.mark });
  dial('netns');
  dial('reuse_addr', form.Flag);
  dial('disable_tcp_keep_alive', form.Flag);
  dial('tcp_keep_alive', form.Value, { parse: fields.time });
  dial('tcp_keep_alive_interval', form.Value, { parse: fields.time });
  for (const key of ['tcp_fast_open', 'tcp_multi_path', 'bind_address_no_port', 'udp_fragment'])
    dial(key, form.Flag);

  resolverFields(dial, 'domain_resolver');
  return update;
}

function resolverFields(dial, prefix) {
  const when = { [prefix]: /.+/ };
  dial(prefix + '.strategy', form.ListValue, { when, choices: {
    prefer_ipv4: '优先 IPv4', prefer_ipv6: '优先 IPv6', ipv4_only: '仅 IPv4', ipv6_only: '仅 IPv6'
  } });
  dial(prefix + '.timeout', form.Value, { when, parse(value, path) {
    if (value.startsWith('-')) throw new Error(path + ' 不能为负数');
    return fields.time(value, path);
  } });
  dial(prefix + '.disable_cache', form.Flag, { when });
  dial(prefix + '.disable_optimistic_cache', form.Flag, { when });
  dial(prefix + '.rewrite_ttl', form.Value, { when, parse: fields.uint }).datatype = 'range(0,4294967295)';
  dial(prefix + '.client_subnet', form.Value, { when }).datatype = 'ipaddr';
}

function httpFields(binding, mode) {
  const node = mode === 'node', quic = mode === 'quic';
  const h2 = quic ? null : { version: node ? /^(0|2|3)$/ : /^[23]$/ };
  const h3 = quic ? null : { version: '3' };
  const tab = node ? 'http2' : quic ? 'quic' : 'basic';
  const keys = ['idle_timeout', 'keep_alive_period', 'stream_receive_window', 'connection_receive_window'];
  if (!quic) keys.push('connection_rotation_interval');
  for (const key of keys) binding.add(tab, key, form.Value, { when: h2, parse: key.endsWith('_window') ? fields.size : fields.time });
  binding.number(tab, 'max_concurrent_streams', { when: h2 });
  binding.number(node ? 'quic' : tab, 'initial_packet_size', { when: h3 });
  binding.add(node ? 'quic' : tab, 'disable_path_mtu_discovery', form.Flag, { when: h3 });
  return next => {
    if (quic) return;
    const host = Object.keys(next.headers || {}).some(key => key.toLowerCase() === 'host');
    const version = Number(next.version) || (next.path || host ? 1 : 2);
    if (node && (host && next.path || version !== 1 && (next.path || host)))
      throw new Error('Host 请求头与 path 不能同时设置，且仅支持 HTTP/1');
    if (version === 1) for (const key of [...keys, 'max_concurrent_streams']) delete next[key];
    if (version !== 3) {
      delete next.initial_packet_size;
      delete next.disable_path_mtu_discovery;
    }
  };
}

return baseclass.extend({ headers, tlsFields, checkTls, httpFields, dialFields, resolverFields, outbound, endpoints });
