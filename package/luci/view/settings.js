'use strict';
'require view';
'require form';
'require ui';
'require hako.form as fields';
'require hako.api as api';
'require hako.config as config';

function excludesRouter(device) {
  const tun = device.items.find(s => s.id === 'tun' && s.value.type === 'tun');
  if (!tun?.extra.enabled || !tun.value.auto_route) return true;
  const include = fields.list(tun.value.include_interface);
  return (include.length && !include.includes('lo')) || fields.list(tun.value.exclude_interface).includes('lo');
}

return view.extend({
  load() {
    return Promise.all([config.read('settings'), config.read('inbound'),
      L.resolveDefault(api.call('router_options'), null)]);
  },
  render([snapshot, device, options]) {
    const { router, latency, logs } = snapshot.settings;
    const blocked = excludesRouter(device);
    const original = {
      proxy: !blocked && router?.proxy !== '0',
      dns: !blocked && router?.dns !== '0',
      bypass_user: router ? fields.list(router.bypass_user) : ['dnsmasq'],
      bypass_group: fields.list(router?.bypass_group),
      bypass_service: fields.list(router?.bypass_service)
    };
    const map = new form.JSONMap({ router: {}, latency: {}, logs: {} });
    const local = map.section(form.NamedSection, 'router', 'router', '路由器自身',
      blocked ? '当前 TUN 未接管本机流量。恢复接管后将沿用原设置。' : null);
    const r = fields.bind(map, local, original);
    r.add(null, 'proxy', form.Flag, { fallback: false, title: '接管流量' }).readonly = blocked;
    r.add(null, 'dns', form.Flag, { fallback: false, title: '接管 DNS' }).readonly = blocked;
    const accounts = ids => Object.fromEntries(Object.entries(ids || {}).map(([name, id]) => [name, name + ' (' + id + ')']));
    r.add(null, 'bypass_user', form.MultiValue, { choices: accounts(options?.users), title: '绕过用户' });
    r.add(null, 'bypass_group', form.MultiValue, { choices: accounts(options?.groups), title: '绕过用户组' });
    r.add(null, 'bypass_service', form.MultiValue, { choices: fields.choices(options?.services || []), title: '绕过服务' });
    if (!options) ui.addNotification(null, E('p', {}, '无法读取路由器用户、用户组和服务列表。'), 'error');
    const test = {
      url: latency?.url || 'https://www.gstatic.com/generate_204',
      timeout: (latency?.timeout || '5').replace(/^(\d+)s$/, '$1')
    };
    const l = fields.bind(map, map.section(form.NamedSection, 'latency', 'latency', '测速'), test);
    l.add(null, 'url', form.Value, { title: '测速地址' }).validate = (_, value) => {
      if (!value.trim()) return true;
      try { if (new URL(value).protocol === 'https:') return true; } catch {}
      return '请使用有效的 HTTPS 地址';
    };
    const timeout = l.add(null, 'timeout', form.Value, { title: '测速超时' });
    timeout.description = '秒';
    timeout.validate = (_, value) => /^(\d*|(\d+(ms|s|m))+)$/.test(value.trim()) || '请填写秒数或带单位的时间';
    const retention = { auto_clean: logs?.auto_clean !== '0', retention_days: logs?.retention_days || '7' };
    const cleanup = fields.bind(map, map.section(form.NamedSection, 'logs', 'logs', '日志'), retention);
    cleanup.add(null, 'auto_clean', form.Flag, { title: '自动清理' });
    const days = cleanup.add(null, 'retention_days', form.Value, { title: '保留天数' });
    days.rmempty = false;
    days.datatype = 'range(1,365)';

    this.handleSave = () => fields.submit(map, null, () => {
      const next = r.read(original), speed = l.read(test), log = cleanup.read(retention);
      const changes = { router: {}, latency: {}, logs: {} };
      for (const key of Object.keys(original)) {
        if (fields.same(original[key], next[key])) continue;
        changes.router[key] = typeof original[key] === 'boolean' ? (next[key] ? '1' : '0') : next[key] || [];
      }
      if (speed.url !== test.url) changes.latency.url = speed.url || '';
      if (speed.timeout !== test.timeout) changes.latency.timeout = /^\d+$/.test(speed.timeout)
        ? (Number(speed.timeout) ? speed.timeout + 's' : '') : speed.timeout || '';
      if (log.auto_clean !== retention.auto_clean) changes.logs.auto_clean = log.auto_clean ? '1' : '0';
      if (log.retention_days !== retention.retention_days) changes.logs.retention_days = log.retention_days;
      return config.settings(snapshot, changes);
    });
    return map.render();
  },
  handleSaveApply: null,
  handleReset() { window.location.reload(); }
});
