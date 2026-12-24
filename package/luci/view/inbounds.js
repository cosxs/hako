'use strict';
'require view';
'require form';
'require hako.form as fields';
'require hako.network as net';
'require hako.config as config';
'require hako.ui as controls';

const { list } = fields;
const { grid, button, actions } = controls;
const names = { tun: 'TUN', mixed: 'Mixed', tproxy: 'TProxy' };

function checkTun(value) {
  net.interfaceName(value.interface_name);
  for (const key of ['address', 'route_address', 'route_exclude_address'])
    net.prefixes(value[key], key === 'address');
  for (const key of ['interface', 'mac_address']) {
    if (list(value['include_' + key]).length && list(value['exclude_' + key]).length)
      throw new Error('include_' + key + ' 和 exclude_' + key + ' 不能同时使用');
  }
}

function checkListener(items, row, value) {
  const { tag, listen, listen_port: port } = value;
  if (!tag || tag === 'dns-in' || items.some(s => s !== row && (s.value.tag || s.id) === tag))
    throw new Error('请填写未使用的入站标签');
  if (!net.ip(listen) || !port || port < 1 || port > 65535) throw new Error('请填写有效的监听 IP 和端口');
  const protocols = inbound => inbound.type === 'mixed' ? ['tcp'] : inbound.network ? list(inbound.network) : ['tcp', 'udp'];
  const active = items.filter(s => s.extra.enabled && s !== row).map(s => s.value);
  if (port === 1053 && !value.netns && active.some(v => v.type === 'tun' && v.auto_route && v.dns_mode !== 'disabled') &&
      !active.some(v => v.tag === 'dns-in')) throw new Error('监听端口与 TUN 的 DNS 监听冲突');
  for (const other of active) {
    if (other.listen_port !== port || (other.netns || '') !== (value.netns || '')) continue;
    if (other.bind_interface && value.bind_interface && other.bind_interface !== value.bind_interface) continue;
    if (!protocols(other).some(n => protocols(value).includes(n))) continue;
    const host = other.listen || '::';
    const bothV4 = !host.includes(':') && !listen.includes(':');
    if (net.ip(host) === net.ip(listen) || [host, listen].some(ip => net.ip(ip) === net.ip('::') || (bothV4 && ip === '0.0.0.0')))
      throw new Error('监听端口与 ' + (other.tag || other.type) + ' 冲突');
  }
}

async function editTun(device, profile, item) {
  const source = item.value;
  const binding = fields.editor('tun', source, { basic: '基础', routes: '路由地址', devices: '接口与设备', udp: 'UDP NAT' });
  const { add } = binding;
  add('basic', 'interface_name');
  add('basic', 'address', form.DynamicList).rmempty = false;
  binding.number('basic', 'mtu', { min: 1280, max: 65535 });
  for (const key of ['exclude_mptcp', 'strict_route', 'multi_queue']) add('basic', key, form.Flag);
  const sets = fields.choices(profile.items.filter(s => s.kind === 'rule_set').map(s => s.value.tag));
  for (const field of ['route_address', 'route_exclude_address']) {
    add('routes', field, form.DynamicList);
    add('routes', field + '_set', form.MultiValue, { choices: sets });
  }
  const { names, clients } = await net.devices();
  names.lo = 'lo (loopback)';
  for (const key of ['include_interface', 'exclude_interface']) add('devices', key, form.MultiValue, { choices: names }).create = true;
  for (const key of ['include_mac_address', 'exclude_mac_address'])
    add('devices', key, form.MultiValue, { choices: clients }).create = true;
  net.udpNat(binding);
  return binding.open('编辑 TUN 入站', () => {
    const next = binding.read(source);
    for (const key of ['include_mac_address', 'exclude_mac_address']) {
      if (fields.same(next[key], source[key])) continue;
      const addresses = list(next[key]).map(net.mac);
      if (addresses.some(mac => !mac)) throw new Error('请填写有效的 MAC 地址');
      if (addresses.length) next[key] = [...new Set(addresses)];
    }
    checkTun(next);
    return config.save(device, config.edit('inbound', item, next));
  });
}

function defaults(items, type) {
  let port = type === 'mixed' ? 7890 : 7893;
  while (items.some(s => s.value.listen_port === port)) port++;
  let tag = type + '-in';
  for (let i = 2; items.some(s => s.value.tag === tag); i++) tag = type + '-in-' + i;
  return { type, tag, listen: '::', listen_port: port };
}

function mixedUsers({ map, section }, users) {
  if (!Array.isArray(users)) throw new Error('请先在本机配置中检查 users 的格式');
  const table = section.taboption('basic', form.SectionValue, '_users', form.TableSection, 'users', '用户').subsection;
  table.anonymous = true;
  table.addremove = true;
  table.option(form.Value, 'username', 'username').rmempty = false;
  const password = table.option(form.Value, 'password', 'password');
  password.password = true;
  password.rmempty = false;

  const originals = new Map();
  function append(user) {
    const id = map.data.add('json', 'users', 'listener_users_' + originals.size);
    originals.set(id, user);
    for (const key of ['username', 'password']) map.data.set('json', id, key, user[key]);
  }
  users.forEach(append);

  // LuCI's default add/remove reloads the entire map, losing other tabs' drafts.
  async function redraw(remove) {
    if (remove) map.data.remove('json', remove);
    for (const id of table.cfgsections())
      for (const option of table.children) option.cfgvalue(id, option.formvalue(id));
    if (!remove) append({});
    map.findElement('#cbi-json-users').replaceWith(await table.render());
  }
  table.handleAdd = () => redraw();
  table.handleRemove = redraw;
  return () => table.cfgsections().map(id => {
    const user = originals.get(id);
    const { username, password } = table.formvalue(id);
    return { ...user, username: username === user.username ? username : username.trim(), password };
  });
}

async function editListener(device, profile, type, item, draft) {
  const old = item?.value || defaults(device.items, type);
  if (draft) Object.assign(old, draft);
  const mixed = type === 'mixed';
  const tabs = { basic: '基础', listen: '监听字段' };
  if (!mixed) tabs.udp = 'UDP NAT';
  const source = { ...old, listen: old.listen || '::' };
  if (Array.isArray(old.network)) source.network = old.network.length > 1 ? '' : old.network[0];
  const binding = fields.editor('listener', source, tabs);
  if (!item) fields.typeOption(binding, { mixed: names.mixed, tproxy: names.tproxy }, (next, tag) => {
    const initial = defaults(device.items, type);
    const shared = { listen: binding.get('listen') };
    if (tag !== initial.tag) shared.tag = tag;
    const port = binding.get('listen_port');
    if (port && Number(port) !== initial.listen_port) shared.listen_port = Number(port);
    return editListener(device, profile, next, null, shared);
  });
  fields.nameOption(binding, 'basic', device.items, item);
  let users;
  if (mixed) {
    users = mixedUsers(binding, old.users ?? []);
  } else {
    const network = binding.add('basic', 'network', form.ListValue, { choices: { '': '全部', tcp: 'TCP', udp: 'UDP' } });
    network.description = 'TProxy 仅监听端口，需自行配置防火墙和策略路由。';
    net.udpNat(binding, false);
  }
  binding.add('listen', 'listen').rmempty = false;
  binding.number('listen', 'listen_port', { min: 1, max: 65535 }).rmempty = false;
  net.listener(binding, !mixed);
  return binding.open(item ? '编辑 ' + names[type] + ' 入站' : '添加入站', () => {
    const next = binding.read(old);
    next.listen = binding.get('listen').trim();
    if (profile.items.some(s => s.kind === 'endpoint' && s.value.tag === next.tag) ||
        profile.subscription_endpoints?.some(e => e.tag === next.tag)) throw new Error('入站标签已被端点使用');
    checkListener(device.items, item, next);
    if (users) {
      const rows = users();
      if (rows.some(u => !u.username?.trim() || !u.password)) throw new Error('请填写完整的用户名和密码');
      if (new Set(rows.map(u => u.username)).size !== rows.length) throw new Error('用户名重复');
      if (rows.length) next.users = rows;
      else delete next.users;
    }
    const op = config.edit('inbound', item, next, type + '_' + Date.now());
    if (!item) op.extra = { enabled: false };
    return config.save(device, op);
  });
}

return view.extend({
  load() { return config.read(); },
  render(profile) {
    const device = { revision: profile.revision, items: profile.inbounds };
    const map = new form.JSONMap({});
    const tun = s => s.id === 'tun' && s.value.type === 'tun';
    const custom = s => !s.extra.hidden && !s.extra.builtin && ['mixed', 'tproxy'].includes(s.value.type);
    const address = ({ value }) => {
      if (value.type === 'tun') return list(value.address).join(', ') || '—';
      const host = value.listen || '::';
      return (host.includes(':') ? '[' + host + ']' : host) + ':' + (value.listen_port || '—');
    };
    const columns = [['名称', s => s.value.tag || s.id], ['类型', s => names[s.value.type] || s.value.type],
      ['地址', address], ['状态', s => s.extra.enabled ? '启用' : '停用']];
    async function toggle(row) {
      if (!row.extra.enabled) {
        if (tun(row)) {
          checkTun(row.value);
          if (row.value.auto_route && row.value.dns_mode !== 'disabled' &&
              !device.items.some(s => s.extra.enabled && s.value.tag === 'dns-in') &&
              device.items.some(s => s.extra.enabled && !s.value.netns && s.value.listen_port === 1053))
            throw new Error('TUN 的 DNS 监听端口 1053 已被占用');
        } else checkListener(device.items, row, { ...row.value, listen: row.value.listen || '::' });
      }
      await config.save(device, { kind: 'inbound', id: row.id, action: 'set', extra: { enabled: !row.extra.enabled } });
      window.location.reload();
    }
    async function remove(row) {
      await config.checkReferences(profile, row);
      controls.show('删除入站', E('p', {}, ['确定删除「' + row.value.tag + '」吗？此入站由所有配置共享。']),
        () => config.save(device, { kind: 'inbound', id: row.id, action: 'delete' }), '删除');
    }
    const buttons = s => !custom(s) && (!tun(s) || s.extra.hidden) ? [] : [
      button('编辑', () => tun(s) ? editTun(device, profile, s) : editListener(device, profile, s.value.type, s)),
      button(s.extra.enabled ? '停用' : '启用', () => toggle(s), 'neutral'),
      custom(s) && button('删除', () => remove(s), 'remove')
    ];
    const pinned = device.items.filter(s => !custom(s)).sort((a, b) => +tun(b) - +tun(a));
    grid(map, 'inbounds', '入站', [...pinned, ...device.items.filter(custom)], columns, buttons, () => actions(
      button(_('Add'), () => editListener(device, profile, 'mixed'), 'add')
    ), rows => config.save(device, { kind: 'inbound', action: 'order', ids: rows.map(s => s.id) }), pinned.length);
    return map.render();
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
