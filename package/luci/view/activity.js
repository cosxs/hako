'use strict';
'require view';
'require poll';
'require hako.api as api';
'require hako.ui as controls';
'require hako.graph as graph';

const labels = { direct: '直接连接', rule: '规则判定', global: '全局代理' };
const installErrors = {
  download_failed: '下载或校验失败', check_failed: '当前配置未通过检查',
  storage_error: '内核写入失败', no_space: '存储空间不足', busy: '安装任务未结束'
};

return view.extend({
  load() {
    return Promise.all([L.resolveDefault(api.call('status'), null), L.resolveDefault(graph.load(), null)]);
  },

  render([initial, svg]) {
    const bandwidth = graph.bandwidth(svg);
    const service = E('span'), version = E('span'), core = E('span'), uptime = E('span'), profile = E('span');
    const mode = E('select', { class: 'cbi-input-select', 'aria-label': '出站模式', style: 'width:210px;max-width:100%' });
    const action = (name, text, variant) => E('button', {
      type: 'button', class: 'btn cbi-button cbi-button-' + variant, click: () => change(name)
    }, [text]);
    const start = action('start', '启动', 'positive');
    const stop = action('stop', '停止', 'negative');
    const reload = action('reload', '重载', 'action');
    const retry = action('retry', '重试', 'apply');
    const install = action('install', '重试安装', 'edit');
    const retryAction = E('span', {}, [' ', retry]);
    const buttons = E('span', {}, [start, ' ', stop, ' ', reload, retryAction]);
    const rows = [
      ['服务状态', service], ['插件版本', version], ['内核版本', core],
      ['已运行时长', uptime], ['当前配置', profile], ['出站模式', mode], ['服务控制', buttons]
    ];
    const readonly = !L.hasViewPermission();
    let status, busy = false, sequence = 0, refreshIn;

    async function change(action) {
      if (!status || busy || readonly) return;
      busy = true;
      for (const control of [mode, start, stop, reload, retry, install]) control.disabled = true;
      const { desired_generation, config } = status;
      try {
        if (action === 'mode')
          await api.write('mode_set', { revision: config.revision, mode: mode.value }, false);
        else if (action === 'retry')
          await api.call('apply_retry', { desired_generation });
        else if (action === 'install')
          await api.call('core_install');
        else
          await api.write('service_control', { action, desired_generation }, false);
      } catch (error) {
        controls.notify(error);
      } finally {
        busy = false;
        await refresh();
      }
    }
    mode.addEventListener('change', () => change('mode'));

    function update(next) {
      const { running, enabled, apply_state, clash_api, core: kernel } = next || {};
      if (!running || next.core_pid !== status?.core_pid) bandwidth.update(null);
      status = next;
      version.textContent = next?.version || '—';
      const usable = kernel?.installed && kernel.supported !== false && !kernel.installing;
      const problem = kernel?.install_error ? (installErrors[kernel.install_error] || '安装失败')
        : !kernel?.installed ? '未安装' : kernel.supported === false ? '版本过低' : '';
      core.textContent = kernel?.version ? ['sing-box', kernel.version, kernel.arch].filter(Boolean).join(' ') : '—';
      if (kernel?.installing) core.textContent = '正在安装';
      else if (kernel && problem) {
        core.textContent = kernel.version ? core.textContent + '（' + problem + '）' : problem;
        install.disabled = readonly || !!next.active_generation;
        core.append(' ', install);
      }
      uptime.textContent = running && next.uptime != null ? '%t'.format(next.uptime) : '—';
      profile.textContent = next?.profile_title || next?.profile || '—';

      const switching = ['pending', 'checking', 'applying', 'recovering', 'stopping'].includes(apply_state);
      refreshIn = switching ? 1 : 5;
      const modes = running ? clash_api?.modes || [] : [];
      const selected = modes.find(name => name.toLowerCase() === clash_api.mode?.toLowerCase());
      if (!modes.length) mode.replaceChildren(E('option', { value: '' }, '—'));
      else if (mode.length !== modes.length || modes.some((name, i) => mode.options[i].value !== name))
        mode.replaceChildren(...modes.map(name => E('option', { value: name }, [labels[name.toLowerCase()] || name])));
      if (!switching || !mode.disabled) mode.value = selected || '';
      const locked = readonly || switching || !next;
      mode.disabled = locked || !modes.length || !next?.config?.revision;

      const failed = apply_state === 'failed';
      const state = switching ? (enabled ? '正在应用' : '正在停止') : running ? '运行中' : '已停止';
      service.textContent = next ? state + (failed ? '（应用失败）' : '') : '—';
      start.disabled = locked || running || !usable;
      reload.disabled = locked || !running || !enabled || !usable;
      stop.disabled = locked || !running || !enabled;
      retryAction.hidden = !failed || !enabled;
      retry.disabled = locked || !usable;
    }

    async function refresh() {
      if (busy) return;
      const token = ++sequence;
      const next = await L.resolveDefault(api.call('status'), null);
      if (token === sequence && !busy) update(next);
    }

    update(initial);
    // LuCI polls immediately. Reuse the initial status and follow transitions more closely.
    poll.add(() => { if (--refreshIn <= 0) return refresh(); }, 1);
    poll.add(async () => {
      if (!status?.running) return;
      const pid = status.core_pid;
      const sample = await L.resolveDefault(api.call('traffic'), null);
      if (status?.running && pid === status.core_pid) bandwidth.update(sample);
    }, 1);

    return E('div', { class: 'cbi-map' }, [
      E('div', { class: 'cbi-section' }, [
        E('h3', {}, '运行信息'),
        E('table', { class: 'table' }, rows.map(([name, value]) =>
          E('tr', { class: 'tr' }, [E('td', { class: 'td left', width: '33%' }, [name]), E('td', { class: 'td left' }, value)])
        ))
      ]),
      bandwidth.node
    ]);
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
