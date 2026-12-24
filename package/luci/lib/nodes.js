'use strict';
'require baseclass';
'require form';
'require hako.form as fields';
'require hako.client as client';
'require hako.transport as transport';
'require hako.outbound as outbound';
'require hako.config as config';
'require hako.ui as controls';

const types = {
  shadowsocks: 'Shadowsocks', vmess: 'VMess', vless: 'VLESS', trojan: 'Trojan',
  hysteria2: 'Hysteria2', tuic: 'TUIC', anytls: 'AnyTLS', naive: 'NaiveProxy',
  snell: 'Snell', ssh: 'SSH', socks: 'SOCKS', http: 'HTTP'
};
const methods = ['none', 'aes-128-gcm', 'aes-192-gcm', 'aes-256-gcm', 'chacha20-ietf-poly1305', 'xchacha20-ietf-poly1305',
  '2022-blake3-aes-128-gcm', '2022-blake3-aes-256-gcm', '2022-blake3-chacha20-poly1305'];
const security = ['auto', 'none', 'zero', 'aes-128-gcm', 'chacha20-poly1305', 'aes-128-cfb'];
const v2ray = ['vmess', 'vless', 'trojan'];
const quic = ['hysteria2', 'tuic'];
const mandatory = [...quic, 'anytls', 'naive'];
const multiplex = ['shadowsocks', ...v2ray];
const uot = ['shadowsocks', 'socks', 'naive'];
const initialized = {
  shadowsocks: { method: methods[0] }, ssh: { user: 'root', server_port: 22 }, socks: { version: '5' },
  snell: { version: 4 }, vmess: { security: 'auto', alter_id: 0 }
};

function address({ type, server, server_port, server_ports, realm }) {
  if (!server) return realm?.server_url || '—';
  const ranges = fields.list(server_ports).map(range => String(range).replace(':', '-'));
  const port = ranges.join(', ') || server_port || initialized[type]?.server_port;
  if (!port) return server;
  const host = server.includes(':') && !server.startsWith('[') ? '[' + server + ']' : server;
  return host + ':' + port;
}

function tabs(type) {
  const result = { basic: '基础' };
  if (uot.includes(type)) result.uot = 'UoT';
  if (type === 'hysteria2') Object.assign(result, { obfs: '混淆', realm: 'Realm' });
  if (type === 'ssh') Object.assign(result, { key: '密钥', advanced: '高级配置' });
  if (v2ray.includes(type) || mandatory.includes(type) || type === 'http') result.tls = 'TLS';
  if (type === 'http') result.http2 = 'HTTP/2';
  if (quic.includes(type) || type === 'http') result.quic = 'QUIC';
  if (v2ray.includes(type)) result.transport = 'V2Ray 传输层';
  if (multiplex.includes(type)) result.mux = '多路复用';
  result.dial = '拨号字段';
  return result;
}

function basics(b, type) {
  const { add, number } = b;
  add('basic', 'server');
  number('basic', 'server_port', { fallback: type === 'ssh' ? '22' : '', min: 1, max: 65535 });
  if (['naive', 'socks', 'http'].includes(type)) add('basic', 'username');
  if (type === 'ssh') add('basic', 'user', form.Value, { fallback: 'root' });
  if (['vmess', 'vless', 'tuic'].includes(type)) add('basic', 'uuid').rmempty = false;
  if (type === 'shadowsocks') {
    add('basic', 'method', form.ListValue, { choices: fields.choices(methods), fallback: methods[0], empty: false }).rmempty = false;
    add('basic', 'plugin', form.ListValue, { choices: { '': '未设置', ...fields.choices(['obfs-local', 'v2ray-plugin']) } });
    add('basic', 'plugin_opts', form.Value, { when: { plugin: /.+/ } });
  }
  if (type === 'socks') {
    add('basic', 'version', form.ListValue, { choices: fields.choices(['4', '4a', '5']), fallback: '5', empty: false });
  }
  if (!['vmess', 'vless', 'snell'].includes(type))
    add('basic', 'password', form.Value, { when: type === 'socks' ? { version: '5' } : null }).password = true;

  if ([...v2ray, ...quic, 'shadowsocks', 'snell', 'socks'].includes(type))
    add('basic', 'network', form.ListValue, { choices: { '': 'TCP 和 UDP', tcp: 'TCP', udp: 'UDP' } });
  if (uot.includes(type)) {
    add('uot', 'udp_over_tcp.enabled', form.Flag, { title: 'enabled' });
    add('uot', 'udp_over_tcp.version', form.ListValue, {
      title: 'version', choices: fields.choices(['1', '2']), empty: false, fallback: '2', parse: fields.uint
    });
  }
  if (type === 'vmess') {
    add('basic', 'security', form.ListValue, { choices: fields.choices(security), fallback: 'auto', empty: false }).rmempty = false;
    number('basic', 'alter_id', { fallback: '0' });
    add('basic', 'global_padding', form.Flag);
    add('basic', 'authenticated_length', form.Flag);
  }
  if (type === 'vless')
    add('basic', 'flow', form.ListValue, { choices: { '': '无', 'xtls-rprx-vision': 'xtls-rprx-vision' } });
  if (type === 'vmess' || type === 'vless') {
    const encoding = type === 'vmess' ? { '': '禁用' } : { '': '默认（xudp）', disabled: '禁用' };
    add('basic', 'packet_encoding', form.ListValue, { choices: { ...encoding, packetaddr: 'packetaddr', xudp: 'xudp' } });
  }
  if (type === 'anytls') {
    for (const name of ['idle_session_check_interval', 'idle_session_timeout']) {
      b.timing('basic', name, 's', { fallback: '30', allowZero: true });
    }
    number('basic', 'min_idle_session', { fallback: '0' });
    add('basic', 'client_metadata');
  }
  if (type === 'snell') {
    add('basic', 'version', form.ListValue, { choices: { '4': '4', '6': '6' }, fallback: '4', empty: false, parse: fields.uint });
    const psk = add('basic', 'psk');
    psk.password = true;
    psk.rmempty = false;
    add('basic', 'userkey').password = true;
    add('basic', 'reuse', form.Flag);
    transport.select(b, 'basic', 'obfs_mode', ['none', 'http', 'tls'], 'none', { version: '4' });
    add('basic', 'obfs_host', form.Value, { when: { version: '4', obfs_mode: /^(http|tls)$/ } });
    transport.select(b, 'basic', 'mode', ['default', 'unshaped', 'unsafe-raw'], 'default', { version: '6' });
  }
  if (type === 'ssh') {
    add('key', 'private_key', form.TextValue);
    add('key', 'private_key_path');
    add('key', 'private_key_passphrase').password = true;
    add('advanced', 'client_version');
    for (const key of ['host_key', 'host_key_algorithms', 'cipher', 'mac', 'kex_algorithm'])
      add('advanced', key, form.DynamicList);
  }
  if (type === 'http') {
    add('basic', 'version', form.ListValue, { choices: { '0': '自动', '1': 'HTTP/1.1', '2': 'HTTP/2', '3': 'HTTP/3' }, fallback: '0', empty: false, parse: fields.uint });
    add('basic', 'disable_version_fallback', form.Flag);
    add('basic', 'path');
    add('basic', 'headers', form.DynamicList, client.headers);
  }
}

function naive(b) {
  b.number('basic', 'insecure_concurrency', { fallback: '0' });
  b.add('basic', 'extra_headers', form.DynamicList, client.headers);
  b.add('basic', 'quic', form.Flag);
  transport.select(b, 'basic', 'quic_congestion_control', ['cubic', 'bbr', 'bbr2', 'reno'], 'cubic');
  for (const key of ['stream_receive_window', 'connection_receive_window', 'connection_rotation_interval'])
    b.add('basic', key, form.Value, { parse: key.endsWith('_window') ? fields.size : fields.time });
  b.add('tls', 'tls.enabled', form.Flag, { fallback: true, title: 'enabled' }).readonly = true;
  for (const key of ['server_name', 'certificate', 'certificate_path', 'ech.enabled', 'ech.config', 'ech.config_path', 'ech.query_server_name'])
    b.add('tls', 'tls.' + key, key === 'ech.enabled' ? form.Flag : ['certificate','ech.config'].includes(key) ? form.TextValue : form.Value, { title: key });
}

function validate(next, b) {
  const type = next.type;
  if (!next.realm?.server_url) {
    if (!next.server || /[\s/]/.test(next.server)) throw new Error('请填写有效的服务器地址');
    if (!next.server_port && !fields.list(next.server_ports).length && type !== 'ssh') throw new Error('请填写 1 到 65535 之间的端口');
  }
  if (type === 'tuic') {
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(next.uuid)) throw new Error('请填写有效的 UUID');
    if (next.udp_over_stream) delete next.udp_relay_mode;
  }
  if (type === 'socks' && b.get('version') !== '5') delete next.password;
  if (type === 'snell' && Number(next.version) === 6) {
    const size = new TextEncoder().encode(next.psk || '').length;
    if (size < 12 || size > 255) throw new Error('Snell v6 的 psk 必须为 12 到 255 字节');
  }
  if (type === 'vless' && next.packet_encoding === 'disabled') next.packet_encoding = '';
  if ((['anytls', 'trojan'].includes(type) || (type === 'shadowsocks' && next.method !== 'none')) && !next.password)
    throw new Error('请填写密码');
  if (type === 'ssh' && typeof next.private_key === 'string' && next.private_key !== b.original.private_key)
    next.private_key = next.private_key.split(/\r?\n/);
  if (type === 'http' && next.version === 0) delete next.version;
  if (next.udp_over_tcp?.enabled && !b.original.udp_over_tcp?.enabled)
    next.udp_over_tcp.version ??= 2;
  if (mandatory.includes(type) || (type === 'http' && (next.version === 3 || (next.version === 2 && next.disable_version_fallback))))
    next.tls = { ...next.tls, enabled: true };
  if (next.tls?.enabled) client.checkTls(next, quic.includes(type) || next.version === 3, b.original.tls);
}

function open(profile, item, switched) {
  const selected = switched?.type || item?.value.type || 'shadowsocks';
  const sameType = selected === item?.value.type;
  const old = sameType ? item.value : { type: selected, ...initialized[selected] };
  const base = { ...old, ...switched };
  if (Array.isArray(base.network)) base.network = base.network.length === 1 ? base.network[0] : '';
  if (selected === 'vless' && base.packet_encoding === '') base.packet_encoding = 'disabled';
  if (typeof base.udp_over_tcp === 'boolean') base.udp_over_tcp = { enabled: base.udp_over_tcp, version: 2 };
  if (mandatory.includes(selected)) base.tls = { ...base.tls, enabled: true };
  const b = fields.editor('node', base, tabs(selected));
  b.original = old;
  const type = b.add('basic', 'type', form.ListValue, { choices: types, empty: false });
  outbound.name(b, profile, item);
  basics(b, selected);
  const finish = [];
  if (selected === 'naive') naive(b);
  else if (tabs(selected).tls) client.tlsFields(b, mandatory.includes(selected), quic.includes(selected) ? 'quic' : selected === 'http' ? 'http' : 'stream');
  if (v2ray.includes(selected)) finish.push(transport.v2ray(b));
  if (multiplex.includes(selected)) finish.push(transport.multiplex(b));
  if (selected === 'http') finish.push(client.httpFields(b, 'node'));
  if (selected === 'hysteria2') finish.push(transport.hysteria(b, profile));
  if (selected === 'tuic') transport.tuic(b);
  const dial = client.dialFields(b, profile, item);

  type.onchange = async (_, sid, next) => {
    if (next === selected) return;
    try {
      const shared = { type: next, tag: b.get('tag').trim(), server: b.get('server').trim() };
      const port = b.get('server_port');
      if (port && !(selected === 'ssh' && port === '22' && !item?.value.server_port)) shared.server_port = Number(port);
      else if (!port && item?.value.server_port != null) shared.server_port = undefined;
      const draft = b.read(base, () => false, 'dial');
      dial(draft);
      // Carry cleared keys too, so returning to the original protocol cannot revive them.
      for (const [path, field] of Object.entries(b.fields)) {
        if (field.tab === 'dial' && !path.includes('.')) shared[path] = draft[path];
      }
      await open(profile, item, shared);
    } catch (error) {
      type.getUIElement(sid).setValue(selected);
      controls.notify(error);
    }
  };

  return b.open(item ? '编辑节点' : '添加节点', () => {
    if (b.get('type') !== selected) throw new Error('正在切换协议，请稍后保存');
    const initial = { ...old, ...switched };
    if (typeof initial.udp_over_tcp === 'boolean') initial.udp_over_tcp = base.udp_over_tcp;
    const next = b.read(initial, tab => ['basic', 'uot', 'http2', 'quic'].includes(tab));
    if (typeof old.udp_over_tcp === 'boolean' && fields.same(next.udp_over_tcp, base.udp_over_tcp))
      next.udp_over_tcp = old.udp_over_tcp;
    for (const apply of finish) apply(next);
    validate(next, b);
    dial(next);
    return config.save(profile, config.edit('outbound', item, next, 'outbound_' + Date.now()));
  });
}

return baseclass.extend({ types, address, open });
