'use strict';
'require view';
'require form';
'require ui';
'require hako.form as fields';
'require hako.api as api';
'require hako.config as config';

return view.extend({
  load() {
    return Promise.all([config.read('settings'),
      L.resolveDefault(api.call('router_options'), null)]);
  },
  render([snapshot, options]) {
    const { router, latency, logs, update } = snapshot.settings;
    const original = { bypass_user: fields.list(router.bypass_user) };
    const map = new form.JSONMap({ router: {}, latency: {}, logs: {}, update: {} });
    const local = map.section(form.NamedSection, 'router', 'router', '路由器自身');
    const r = fields.bind(map, local, original);
    const users = Object.fromEntries(Object.entries(options?.users || {}).map(([name, uid]) => [name, name + ' (' + uid + ')']));
    r.add(null, 'bypass_user', form.MultiValue, { choices: users, title: '绕过用户' });
    if (!options) ui.addNotification(null, E('p', {}, '无法读取路由器用户列表。'), 'error');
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

    const schedule = { enabled: update?.enabled !== '0', interval: update?.interval || '24' };
    const u = fields.bind(map, map.section(form.NamedSection, 'update', 'update', '插件更新'), schedule);
    u.add(null, 'enabled', form.Flag, { title: '自动检查更新' });
    const interval = u.add(null, 'interval', form.Value, { title: '检查间隔' });
    interval.rmempty = false;
    interval.validate = (_, value) => /^[1-9][0-9]*$/.test(value) || '请输入正整数小时';
    interval.description = '小时';

    this.handleSave = () => fields.submit(map, null, () => {
      const next = r.read(original), speed = l.read(test), log = cleanup.read(retention);
      const changes = { router: {}, latency: {}, logs: {}, update: {} };
      if (!fields.same(original.bypass_user, next.bypass_user))
        changes.router.bypass_user = next.bypass_user || [];
      if (speed.url !== test.url) changes.latency.url = speed.url || '';
      if (speed.timeout !== test.timeout) changes.latency.timeout = /^\d+$/.test(speed.timeout)
        ? (Number(speed.timeout) ? speed.timeout + 's' : '') : speed.timeout || '';
      if (log.auto_clean !== retention.auto_clean) changes.logs.auto_clean = log.auto_clean ? '1' : '0';
      if (log.retention_days !== retention.retention_days) changes.logs.retention_days = log.retention_days;
      const check = u.read(schedule);
      if (check.enabled !== schedule.enabled) changes.update.enabled = check.enabled ? '1' : '0';
      if (check.interval !== schedule.interval) changes.update.interval = check.interval;
      return config.settings(snapshot, changes);
    });
    return map.render();
  },
  handleSaveApply: null,
  handleReset() { window.location.reload(); }
});
