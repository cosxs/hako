'use strict';
'require view';
'require form';
'require ui';
'require poll';
'require hako.form as fields';
'require hako.api as api';
'require hako.config as config';
'require hako.ui as controls';

function excludesRouter(device) {
  const tun = device.items.find(s => s.id === 'tun' && s.value.type === 'tun');
  if (!tun?.extra.enabled || !tun.value.auto_route) return true;
  const include = fields.list(tun.value.include_interface);
  return (include.length && !include.includes('lo')) || fields.list(tun.value.exclude_interface).includes('lo');
}

function kernel(initial) {
  const version = E('span'), arch = E('span'), state = E('span');
  let installing = false;
  const install = controls.button('重试安装', async () => {
    if (installing) return;
    await api.call('core_install');
    installing = true;
    state.textContent = '正在安装';
  });
  const failed = { download_failed: '下载或校验失败', check_failed: '当前配置未通过检查',
    storage_error: '内核写入失败', no_space: '存储空间不足', busy: '安装任务未结束' };
  function update(core) {
    const ready = core.installed && core.supported !== false;
    version.textContent = core.version || '—';
    arch.textContent = core.arch || '—';
    installing = !!core.installing;
    state.textContent = installing ? '正在安装' : core.install_error ? (failed[core.install_error] || '安装失败')
      : ready ? '已安装' : core.installed ? '版本过低' : '未安装';
    install.textContent = ready && !core.install_error ? '重新安装' : '重试安装';
    install.disabled = installing;
  }
  update(initial);
  poll.add(async () => {
    const status = await L.resolveDefault(api.call('status'), {});
    if (status.core) update(status.core);
  }, 5);
  const rows = [['版本', version], ['架构', arch], ['状态', E('span', {}, [state, ' ', install])]];
  return E('div', { class: 'cbi-section' }, [E('h3', {}, 'sing-box'),
    E('table', { class: 'table' }, rows.map(([name, value]) =>
      E('tr', { class: 'tr' }, [E('td', { class: 'td left' }, [name]), E('td', { class: 'td left' }, [value])])
    ))
  ]);
}

return view.extend({
  load() {
    return Promise.all([config.read('settings'), config.read('inbound'), api.call('status'),
      L.resolveDefault(api.call('router_options'), null)]);
  },
  render([snapshot, device, status, options]) {
    const { router, latency } = snapshot.settings;
    const blocked = excludesRouter(device);
    const original = {
      proxy: !blocked && router?.proxy !== '0',
      dns: !blocked && router?.dns !== '0',
      bypass_user: router ? fields.list(router.bypass_user) : ['dnsmasq'],
      bypass_group: fields.list(router?.bypass_group),
      bypass_service: fields.list(router?.bypass_service)
    };
    const map = new form.JSONMap({ router: {}, latency: {} });
    controls.header(map, kernel(status.core));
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
    this.handleSave = () => fields.submit(map, null, () => {
      const next = r.read(original), speed = l.read(test);
      const changes = { router: {}, latency: {} };
      for (const key of Object.keys(original)) {
        if (fields.same(original[key], next[key])) continue;
        changes.router[key] = typeof original[key] === 'boolean' ? (next[key] ? '1' : '0') : next[key] || [];
      }
      if (speed.url !== test.url) changes.latency.url = speed.url || '';
      if (speed.timeout !== test.timeout) changes.latency.timeout = /^\d+$/.test(speed.timeout)
        ? (Number(speed.timeout) ? speed.timeout + 's' : '') : speed.timeout || '';
      return config.settings(snapshot, changes);
    });
    return map.render();
  },
  handleSaveApply: null,
  handleReset() { window.location.reload(); }
});
