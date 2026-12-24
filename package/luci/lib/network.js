'use strict';
'require baseclass';
'require rpc';
'require form';
'require validation';
'require hako.form as fields';

function ip(value) {
  if (!value) return;
  const address = validation.parseIPv4(value) || validation.parseIPv6(value);
  return address?.join('.');
}

function prefixes(values, required) {
  const entries = fields.list(values);
  const seen = new Set();
  if (required && !entries.length) throw new Error('请至少填写一个 IP 地址及前缀长度');
  for (const value of entries) {
    const [host, bits, extra] = value.split('/');
    const address = ip(host);
    if (!address || extra != null || !/^\d+$/.test(bits) || +bits > (host.includes(':') ? 128 : 32))
      throw new Error('请填写有效的 CIDR 地址段：' + value);
    if (required && seen.has(address)) throw new Error('该 IP 地址已填写：' + host);
    seen.add(address);
  }
}

function interfaceName(name) {
  if (name && (new TextEncoder().encode(name).length > 15 || /[\s/:]/.test(name) || name === '.' || name === '..'))
    throw new Error('接口名最多 15 字节，不能包含空白、斜杠、冒号或单独的 . 和 ..');
}

function mac(value) {
  const s = value.trim().toLowerCase();
  if (!/^(?:[a-f\d]{12}|(?:[a-f\d]{2}:){5}[a-f\d]{2}|(?:[a-f\d]{2}-){5}[a-f\d]{2}|(?:[a-f\d]{4}\.){2}[a-f\d]{4})$/.test(s)) return;
  return s.replace(/[:.-]/g, '').match(/../g).join(':');
}

async function devices() {
  const read = (method, object = 'luci-rpc') => L.resolveDefault(rpc.declare({ object, method, reject: true })(), {});
  const [local, hints, network] = await Promise.all([
    read('getNetworkDevices'), read('getHostHints'), read('dump', 'network.interface')
  ]);
  const interfaces = network.interface || [];
  const own = new Set(Object.values(local).map(d => mac(d.mac || '')));
  const gateways = new Set(interfaces.flatMap(i => (i.route || []).filter(r => r.mask === 0).map(r => r.nexthop)));
  const names = {};
  for (const name of Object.keys(local)) names[name] = name;
  for (const i of interfaces) {
    const dev = i.l3_device || i.device;
    if (dev) names[dev] = dev + ' (' + i.interface + ')';
  }
  const clients = {};
  for (const [id, hint] of Object.entries(hints)) {
    const address = mac(id);
    const ips = [...(hint.ipaddrs || []), ...(hint.ip6addrs || [])];
    if (!address || own.has(address) || ips.some(v => gateways.has(v)) ||
        address === '00:00:00:00:00:00' || address === 'ff:ff:ff:ff:ff:ff') continue;
    clients[address] = [address, hint.name !== '*' && hint.name, ips[0]].filter(Boolean).join(' · ');
  }
  return { names, clients };
}

function listener(binding, seconds = false) {
  const { add, timing } = binding;
  add('listen', 'detour');
  add('listen', 'bind_interface');
  add('listen', 'routing_mark', form.Value, { parse: fields.mark });
  add('listen', 'netns');
  add('listen', 'reuse_addr', form.Flag);
  add('listen', 'disable_tcp_keep_alive', form.Flag);
  add('listen', 'tcp_keep_alive', form.Value, { parse: fields.time });
  add('listen', 'tcp_keep_alive_interval', form.Value, { parse: fields.time });
  for (const key of ['tcp_fast_open', 'tcp_multi_path', 'udp_fragment']) add('listen', key, form.Flag);
  if (seconds) timing('listen', 'udp_timeout', 's', { fallback: '300' });
  else add('listen', 'udp_timeout', form.Value, { parse: fields.time });
}

function udpNat(binding, timeout = true) {
  const names = ['endpoint_independent', 'address_dependent', 'address_and_port_dependent'];
  if (timeout) binding.timing('udp', 'udp_timeout', 's', { fallback: '300' });
  for (const key of ['udp_mapping', 'udp_filtering'])
    binding.add('udp', key, form.ListValue, { choices: fields.choices(names), fallback: names[0] });
  binding.number('udp', 'udp_nat_max');
}

return baseclass.extend({ ip, prefixes, interfaceName, mac, devices, listener, udpNat });
