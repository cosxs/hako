'use strict';
'require view';
'require poll';
'require hako.api as api';
'require hako.ui as controls';
'require hako.graph as graph';

const labels = { direct: '直接连接', rule: '规则判定', global: '全局代理' };

return view.extend({
  load() {
    return Promise.all([L.resolveDefault(api.call('status'), null), L.resolveDefault(graph.load(), null)]);
  },

  render([initial, svg]) {
    const bandwidth = graph.bandwidth(svg);
    const service = E('span'), version = E('span'), core = E('span'), uptime = E('span'), profile = E('span');
    const mode = E('select', { class: 'cbi-input-select', 'aria-label': '出站模式', style: 'width:210px;max-width:100%' });
    const rows = [
      ['服务状态', service], ['插件版本', version], ['内核版本', core],
      ['已运行时长', uptime], ['当前配置', profile], ['出站模式', mode]
    ];
    const readonly = !L.hasViewPermission();
    let status, busy = false, sequence = 0, lastService, refreshIn;

    async function change(action) {
      if (!status || busy || readonly) return;
      busy = true;
      mode.disabled = true;
      const { desired_generation, config } = status;
      try {
        if (action === 'mode')
          await api.write('mode_set', { revision: config.revision, mode: mode.value }, false);
        else if (action === 'retry')
          await api.call('apply_retry', { desired_generation });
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
      const { running, enabled, apply_state, clash_api } = next || {};
      if (!running || next.core_pid !== status?.core_pid) bandwidth.update(null);
      status = next;
      version.textContent = next?.version || '—';
      core.textContent = next?.core?.version || (next?.core?.installing ? '正在安装' : '—');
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
      mode.disabled = readonly || switching || !modes.length || !next?.config?.revision;

      const usable = next?.core?.installed && next.core.supported !== false && !next.core.installing;
      const signature = JSON.stringify([running, enabled, apply_state, usable]);
      if (signature === lastService) return;
      lastService = signature;
      const state = switching ? (enabled ? '正在应用' : '正在停止') : running ? '运行中' : '已停止';
      service.replaceChildren(E('strong', {}, next ? state : '—'));
      const action = (name, text, variant, disabled) =>
        service.append(' ', controls.button(text, () => change(name), variant, readonly || disabled));
      if (running) {
        action('reload', '重载', 'edit', switching);
        action('stop', '停止', 'negative', !enabled);
      } else if (next && !(enabled && apply_state === 'failed')) {
        action('start', enabled ? '启动' : '启用并启动', 'apply', switching || !usable);
      }
      if (apply_state === 'failed') {
        service.append('　应用失败');
        if (enabled) action('retry', '重试', 'apply', !usable);
      }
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
