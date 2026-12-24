'use strict';
'require baseclass';
'require form';
'require hako.form as fields';
'require hako.client as client';
'require hako.network as net';

function select(b, tab, path, options, fallback, when) {
  b.add(tab, path, form.ListValue, { when, choices: { '': '默认', ...fields.choices(options) }, fallback });
}

function v2ray(b) {
  const { add } = b;
  add('transport', 'transport.type', form.ListValue, { choices: { '': 'TCP（默认）', ...fields.choices(['http', 'ws', 'quic', 'grpc', 'httpupgrade']) } });
  const http = { transport__type: /^(http|httpupgrade)$/ };
  const headers = { transport__type: /^(http|ws|httpupgrade)$/ };
  const timeout = { transport__type: /^(http|grpc)$/ };
  const ws = { transport__type: 'ws' };
  add('transport', 'transport.host', form.DynamicList, { when: http }).datatype = 'host';
  add('transport', 'transport.path', form.Value, { when: headers });
  add('transport', 'transport.method', form.Value, { when: { transport__type: 'http' } });
  add('transport', 'transport.service_name', form.Value, { when: { transport__type: 'grpc' } });
  add('transport', 'transport.headers', form.DynamicList, { when: headers, ...client.headers });
  add('transport', 'transport.idle_timeout', form.Value, { when: timeout });
  add('transport', 'transport.ping_timeout', form.Value, { when: timeout });
  add('transport', 'transport.permit_without_stream', form.Flag, { when: { transport__type: 'grpc' } });
  b.number('transport', 'transport.max_early_data', { when: ws });
  add('transport', 'transport.early_data_header_name', form.Value, { when: ws });

  return next => {
    const t = next.transport;
    if (!t?.type) {
      delete next.transport;
      return;
    }
    for (const [path, field] of Object.entries(b.fields))
      if (field.tab === 'transport' && !field.opt.isActive(b.sid)) delete t[path.slice('transport.'.length)];
    if (t.type === 'httpupgrade' && Array.isArray(t.host)) {
      if (t.host.length > 1) throw new Error('HTTPUpgrade 仅支持一个 host');
      t.host = t.host[0];
    }
    for (const key of ['idle_timeout', 'ping_timeout'])
      if (t[key] && (!fields.duration.test(t[key]) || t[key].startsWith('-')))
        throw new Error(key + ' 请填写带单位的时间，如 30s');
  };
}

function multiplex(b) {
  const group = b.group('mux', 'multiplex');
  b.add(group, 'enabled', form.Flag);
  select(b, group, 'protocol', ['h2mux', 'smux', 'yamux'], 'h2mux');
  for (const key of ['max_connections', 'min_streams', 'max_streams']) b.number(group, key);
  b.add(group, 'padding', form.Flag);
  const brutal = b.group('mux', 'multiplex.brutal');
  b.add(brutal, 'enabled', form.Flag);
  for (const key of ['up_mbps', 'down_mbps']) b.number(brutal, key);
  return next => {
    const mux = next.multiplex;
    if (!mux) return;
    if (next.udp_over_tcp?.enabled && mux.enabled) mux.enabled = false;
    if (!mux.enabled) return;
    if (mux.max_streams && (mux.max_connections || mux.min_streams))
      throw new Error('max_streams 与 max_connections、min_streams 互斥');
    if (mux.brutal?.enabled && (!mux.brutal.up_mbps || !mux.brutal.down_mbps))
      throw new Error('请填写 Brutal 的上行和下行速率');
  };
}

function tuic(b) {
  select(b, 'basic', 'congestion_control', ['cubic', 'new_reno', 'bbr'], 'cubic');
  select(b, 'basic', 'udp_relay_mode', ['native', 'quic'], 'native');
  b.add('basic', 'udp_over_stream', form.Flag);
  b.add('basic', 'zero_rtt_handshake', form.Flag);
  b.timing('basic', 'heartbeat', 's', { fallback: '10' });
  client.httpFields(b, 'quic');
}

function stun(value) {
  if (value.includes(':') && net.ip(value)) return true;
  const match = /^(\[[^\]]+\]|[^\s:/?#@[\]]+)(?::(\d+))?$/.exec(value);
  return match && (!match[2] || (+match[2] >= 1 && +match[2] <= 65535)) &&
    (!match[1].startsWith('[') || net.ip(match[1].slice(1, -1)));
}

function hysteria(b, profile) {
  const { add, number, timing, get } = b;
  number('basic', 'up_mbps');
  number('basic', 'down_mbps');
  select(b, 'basic', 'bbr_profile', ['standard', 'conservative', 'aggressive'], 'standard');
  add('basic', 'brutal_debug', form.Flag);
  add('basic', 'disable_chrome_parrot', form.Flag);
  add('basic', 'server_ports', form.DynamicList).description = '端口跳跃，每行填写一个端口范围，例如 20000:30000。';
  timing('basic', 'hop_interval', 's', { fallback: '30' });
  timing('basic', 'hop_interval_max', 's');
  add('obfs', 'obfs.type', form.ListValue, { choices: { '': '未设置', salamander: 'salamander', gecko: 'gecko' } });
  add('obfs', 'obfs.password', form.Value, { when: { obfs__type: /.+/ } }).password = true;
  number('obfs', 'obfs.min_packet_size', { when: { obfs__type: 'gecko' }, fallback: '512', min: 1, max: 2048 });
  number('obfs', 'obfs.max_packet_size', { when: { obfs__type: 'gecko' }, fallback: '1200', min: 1, max: 2048 });

  const clients = profile.items.filter(s => s.kind === 'http_client' && s.extra.enabled).map(s => s.value.tag);
  add('realm', 'realm.server_url');
  add('realm', 'realm.token').password = true;
  add('realm', 'realm.realm_id');
  add('realm', 'realm.stun_servers', form.DynamicList);
  add('realm', 'realm.ip_version', form.ListValue, { choices: { '': 'IPv4 和 IPv6', 4: '4', 6: '6' } });
  add('realm', 'realm.http_client', form.ListValue, { choices: { '': '默认 HTTP 客户端', ...fields.choices(clients) } });
  const mapping = { realm__ip_version: /^(4|)$/ };
  add('realm', 'realm.port_mapping.enabled', form.Flag, { when: mapping });
  timing('realm', 'realm.port_mapping.timeout', 's', { fallback: '10', title: 'port_mapping.timeout', when: mapping });
  timing('realm', 'realm.port_mapping.lifetime', 'm', { fallback: '10', title: 'port_mapping.lifetime', when: mapping });
  client.httpFields(b, 'quic');

  return next => {
    const realm = next.realm;
    if (realm?.server_url) {
      if (!/^https?:\/\/[^/\s?#]+\S*$/i.test(realm.server_url)) throw new Error('请填写有效的 Realm 地址');
      if (!realm.realm_id) throw new Error('请填写 Realm ID');
      const servers = fields.list(realm.stun_servers);
      if (!servers.length || !servers.every(stun)) throw new Error('请填写 STUN 服务器，如 stun.example.com:3478');
      if (realm.ip_version) realm.ip_version = Number(realm.ip_version);
      if (realm.ip_version === 6) delete realm.port_mapping;
      delete next.server;
      delete next.server_port;
      delete next.server_ports;
    } else {
      if (realm && Object.keys(realm).length && !b.original.realm?.server_url)
        throw new Error('请填写 realm.server_url，或清空 Realm 选项');
      delete next.realm;
    }
    const ranges = fields.list(next.server_ports);
    if (ranges.length) {
      for (const range of ranges) {
        const m = /^(\d+):(\d+)$/.exec(range);
        if (!m || +m[1] < 1 || +m[1] > +m[2] || +m[2] > 65535)
          throw new Error('请填写有效的端口范围，例如 20000:30000');
      }
      if (get('hop_interval_max') && Number(get('hop_interval_max')) < Number(get('hop_interval') || 30))
        throw new Error('hop_interval_max 不能小于 hop_interval');
      delete next.server_port;
    } else {
      delete next.hop_interval;
      delete next.hop_interval_max;
    }
    if (!next.obfs?.type) delete next.obfs;
    else {
      if (!next.obfs.password) throw new Error('请填写混淆密码');
      if (next.obfs.type === 'gecko') {
        if (+get('obfs.min_packet_size') > +get('obfs.max_packet_size')) throw new Error('混淆最小包长不能大于最大包长');
      } else {
        delete next.obfs.min_packet_size;
        delete next.obfs.max_packet_size;
      }
    }
  };
}

return baseclass.extend({ v2ray, multiplex, tuic, hysteria, select });
