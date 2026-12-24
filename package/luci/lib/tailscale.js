'use strict';
'require baseclass';
'require form';
'require hako.form as fields';
'require hako.network as net';
'require hako.client as client';
'require hako.outbound as outbound';
'require hako.api as api';
'require hako.config as config';
'require hako.ui as controls';

function derpServer(id, value) {
  const old = typeof value === 'string' ? { server: value } : value;
  const b = fields.editor(id, old, { basic: '基础', tls: 'TLS' });
  const server = b.add('basic', 'server');
  server.rmempty = false;
  server.datatype = 'host';
  for (const key of ['server_port', 'stun_port']) b.number('basic', key, { max: 65535 });
  client.tlsFields(b, true, 'stream');
  b.value = () => {
    const next = b.read(old);
    client.checkTls(next, false, old.tls);
    return typeof value === 'string' && Object.keys(next).length === 1 ? next.server : next;
  };
  return b;
}

async function open(profile, item, draft) {
  const id = item?.id || 'endpoint_' + Date.now();
  const old = item?.value || { type: 'tailscale', tag: draft.tag, state_directory: profile.tailscale_base + id };
  const ssh = typeof old.ssh_server === 'object' ? old.ssh_server : { enabled: !!old.ssh_server };
  const source = { ...old, ssh_server: ssh };
  const b = fields.editor('tailscale', source, {
    basic: '基础', routes: '路由', network: '网络', derp: 'DERP', services: '服务', dial: '拨号字段'
  });
  const { add, number } = b;
  if (!item) fields.typeOption(b, draft.names, draft.change);
  outbound.name(b, profile, item, true);
  add('basic', 'hostname');
  add('basic', 'state_directory');
  add('basic', 'control_url').validate = (_, value) => !value || /^https?:\/\/[^/\s?#]+\S*$/i.test(value.trim()) || '请输入 HTTP 或 HTTPS 地址';
  add('basic', 'auth_key').password = true;
  add('basic', 'ephemeral', form.Flag);
  add('basic', 'on_demand', form.Flag);
  add('routes', 'accept_routes', form.Flag);
  add('routes', 'advertise_exit_node', form.Flag);
  add('routes', 'exit_node');
  add('routes', 'exit_node_allow_lan_access', form.Flag);
  add('routes', 'advertise_routes', form.DynamicList);
  add('routes', 'advertise_tags', form.DynamicList);
  number('network', 'listen_port', { max: 65535 });
  b.timing('network', 'udp_timeout', 's', { fallback: '300' });
  add('network', 'system_interface', form.Flag);
  add('network', 'system_interface_name');
  number('network', 'system_interface_mtu');
  number('network', 'relay_server_port', { max: 65535 });
  add('network', 'relay_server_static_endpoints', form.DynamicList);
  number('derp', 'derp_region', { max: 2147483647 });
  add('derp', 'disable_control_derp_servers', form.Flag);
  const servers = await fields.collection(b, 'derp', 'derp_servers', 'DERP 服务器', fields.list(old.derp_servers),
    derpServer, { describe: s => typeof s === 'string' ? s : s.server });
  for (const key of ['enabled', 'disable_pty', 'disable_sftp', 'disable_forwarding'])
    add('services', 'ssh_server.' + key, form.Flag);
  add('services', 'taildrop_directory');
  const update = client.dialFields(b, profile, item);
  const dialers = {};
  for (const [tab, key] of [['network', 'wireguard_dialer'], ['derp', 'derp_dialer']]) {
    dialers[key] = await fields.collection(b, tab, key, key, [old[key] || {}], (sid, initial) => {
      const child = fields.editor(sid, initial, { dial: '拨号字段' });
      const finish = client.dialFields(child, profile, item);
      child.value = () => {
        const next = child.read(initial);
        finish(next);
        return next;
      };
      return child;
    }, { single: true, describe: () => '拨号字段' });
  }
  return b.open(item ? '编辑 Tailscale 端点' : '添加端点', async () => {
    const next = b.read(source);
    update(next);
    if (fields.same(ssh, next.ssh_server)) {
      if ('ssh_server' in old) next.ssh_server = old.ssh_server;
      else delete next.ssh_server;
    } else if (typeof old.ssh_server !== 'object' && Object.keys(next.ssh_server).length === 1)
      next.ssh_server = next.ssh_server.enabled;

    const values = await servers();
    if (!fields.same(values, fields.list(old.derp_servers))) {
      if (values.length) next.derp_servers = values;
      else delete next.derp_servers;
    }
    for (const [key, read] of Object.entries(dialers)) {
      const [dialer] = await read();
      if (Object.keys(dialer).length) next[key] = dialer;
      else delete next[key];
    }
    if (next.state_directory && profile.items.some(s => s !== item && s.kind === 'endpoint' && s.value.state_directory === next.state_directory))
      throw new Error('此状态目录已被其他端点使用');
    net.prefixes(next.advertise_routes);
    if (fields.list(next.advertise_routes).some(s => s === '0.0.0.0/0' || s === '::/0'))
      throw new Error('通告默认路由请使用 advertise_exit_node');
    if (next.exit_node && next.advertise_exit_node) throw new Error('不能同时使用和通告出口节点');
    if (next.system_interface) net.interfaceName(next.system_interface_name);
    if (next.derp_region && (values.length || next.disable_control_derp_servers))
      throw new Error('derp_region 与 derp_servers、disable_control_derp_servers 互斥');
    if (!values.length && !next.derp_region && next.derp_dialer?.detour)
      throw new Error('设置 DERP detour 时需要指定 derp_region 或 derp_servers');
    if (!values.length && next.disable_control_derp_servers && next.derp_dialer)
      throw new Error('禁用控制服务器的 DERP 时需要指定 derp_servers');
    if (next.wireguard_dialer?.detour && (next.listen_port || next.relay_server_port != null))
      throw new Error('WireGuard detour 与 listen_port、relay_server_port 互斥');
    for (const v of fields.list(next.relay_server_static_endpoints)) {
      const m = /^(?:\[([^\]]+)\]|([^:]+)):(\d+)$/.exec(v);
      if (!m || Number(m[3]) > 65535 || !net.ip(m[1] || m[2])) throw new Error('请填写 IP 和端口，例如 192.0.2.1:40000');
    }
    return config.save(profile, config.edit('endpoint', item, next, id));
  });
}

const states = {
  NeedsLogin: '等待登录', NeedsMachineAuth: '等待设备审批', Running: '已连接', Starting: '正在连接',
  Stopped: '已停止', NoState: '正在初始化', InUseOtherUser: '其他用户正在使用'
};

function session(profile, item) {
  const args = { profile: profile.name, id: item.id };
  const body = E('div');
  let timer, request = 0;
  async function update() {
    clearTimeout(timer);
    const token = ++request;
    let interval = 3000;
    try {
      const s = await api.call('tailscale_status', args);
      if (!body.isConnected || token !== request) return;
      const active = s.state === 'Running';
      const key = s.key_auth || !!item.value.auth_key;
      const message = s.unavailable === 'api' ? '请先在「服务」页配置 sing-box API。本机使用 auth_key 登录无需开启 API。'
        : s.unavailable === 'stopped' ? '请先启动 Hako 服务。' : states[s.state] || s.state || '未获取到状态';
      const buttons = [controls.button('刷新', update, 'neutral')];
      if (s.state && !key && s.auth_url) {
        const url = new URL(s.auth_url);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('登录地址无效');
        buttons.push(E('a', { href: url.href, target: '_blank', rel: 'noopener noreferrer', class: 'btn cbi-button cbi-button-action' }, '登录 Tailscale'));
      } else if (s.state && !key && s.state !== 'NeedsMachineAuth') {
        buttons.push(controls.button(active ? '重新认证' : '获取登录链接', async () => {
          const result = await api.call('tailscale_auth', { ...args, action: 'reauthenticate' });
          if (!result.result && !result.pending) throw new Error('无法请求登录');
          await update();
        }));
      }
      if (active) {
        interval = 15000;
        buttons.push(controls.button('退出登录', () => {
          clearTimeout(timer);
          controls.show('退出 Tailscale 登录', E('p', {}, '此端点的连接将中断，保留端点配置和已有的 auth_key。'), async () => {
            const result = await api.call('tailscale_auth', { ...args, action: 'logout' });
            if (!result.result) throw new Error('退出失败');
            return true;
          }, '退出登录');
        }, 'remove'));
      }
      body.replaceChildren(E('p', {}, [message, s.network ? ' · ' + s.network : '']),
        E('p', {}, [key ? 'auth_key' : '浏览器登录']), controls.actions(...buttons));
    } catch (error) {
      body.replaceChildren(E('p', {}, [error.message]), controls.button('刷新', update));
    }
    if (body.isConnected && token === request)
      timer = setTimeout(() => { if (body.isConnected && body.getClientRects().length) update(); }, interval);
  }
  controls.show('Tailscale 登录与状态', body);
  return update();
}

return baseclass.extend({ open, session });
