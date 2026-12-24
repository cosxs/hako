'use strict';
'require view';
'require poll';
'require hako.nodes as nodes';
'require hako.groups as groups';
'require hako.outbound as outbound';
'require hako.api as api';
'require hako.config as config';
'require hako.ui as controls';

const { button, grid, actions, notify } = controls;

function runtime(initial) {
  let state = initial;
  let sequence = 0;
  let pending = 0;
  const queue = [];
  const testing = new Set();
  const measurements = new Map();
  const cells = new Map();
  const batchButtons = [];
  const group = name => state.available ? state.groups[name] : null;
  const ready = (tag, isGroup) => state.available && (isGroup ? group(tag) : state.names.includes(tag) && !group(tag));

  function delay(name) {
    if (!state.available) return '—';
    const seen = new Set();
    while (name && !seen.has(name)) {
      seen.add(name);
      const local = measurements.get(name);
      const n = state.delays[name];
      if (local && (!n || (n === local.previous && state.measuredAt?.[name] === local.measuredAt)))
        return local.delay ? local.delay + ' ms' : '超时';
      if (n > 0) return n + ' ms';
      name = group(name)?.now;
    }
    return '—';
  }

  function batch(title, run) {
    const node = controls.runtime(button(title, run, 'neutral', !state.available));
    batchButtons.push(node);
    return node;
  }
  function redraw() {
    for (const node of batchButtons) node.disabled = !state.available;
    for (const [tag, cell] of cells) {
      const g = group(tag);
      cell.rate.textContent = testing.has(tag) ? '测速中…' : delay(tag);
      cell.test.disabled = !ready(tag, cell.group) || testing.has(tag);
      if (!cell.group || cell.select === document.activeElement || cell.saving) continue;
      if (!g) {
        cell.snapshot = null;
        cell.select.replaceChildren(E('option', {}, [state.available ? '暂无成员' : '未运行']));
        cell.select.disabled = true;
        continue;
      }
      const labels = g.all.map(name => name + ' · ' + delay(name));
      const snapshot = JSON.stringify([g.all, labels]);
      if (snapshot !== cell.snapshot) {
        cell.select.replaceChildren(...g.all.map((name, i) => E('option', { value: name }, [labels[i]])));
        cell.snapshot = snapshot;
      }
      cell.select.value = g.now;
      cell.select.disabled = g.type !== 'selector';
    }
  }

  async function refresh() {
    if (testing.size) return;
    state = await L.resolveDefault(api.call('outbounds'), { available: false });
    redraw();
  }
  function pump() {
    while (pending < 4 && queue.length) {
      const job = queue.shift();
      pending++;
      job().finally(() => {
        pending--;
        pump();
        if (!pending && !queue.length) refresh();
      });
    }
  }
  function test(tag, isGroup) {
    if (testing.has(tag) || !ready(tag, isGroup)) return;
    const order = ++sequence;
    const members = isGroup ? group(tag).all : [tag];
    const previous = state;
    testing.add(tag);
    queue.push(async () => {
      try {
        const result = await api.call('delay', isGroup ? { group: tag } : { node: tag });
        if (!result.result) throw new Error('无法测试 ' + tag + ' 的延迟');
        for (const name of members) {
          if (measurements.get(name)?.order > order) continue;
          measurements.set(name, { order, delay: result.delays?.[name] || 0,
            previous: previous.delays[name], measuredAt: previous.measuredAt?.[name] });
        }
      } catch (error) { notify(error); }
      finally { testing.delete(tag); redraw(); }
    });
    redraw();
    pump();
  }
  function cell(row) {
    const tag = row.value.tag;
    if (cells.has(tag)) return cells.get(tag);
    const isGroup = outbound.isGroup(row.value);
    const data = {
      group: isGroup, rate: E('span'), test: controls.runtime(button('测速', () => test(tag, isGroup), 'neutral')),
      select: E('select', { class: 'cbi-input-select', 'aria-label': '当前成员 ' + tag })
    };
    if (isGroup) data.select.addEventListener('change', async () => {
      data.saving = true;
      data.select.disabled = true;
      try {
        const result = await api.call('select', { group: tag, outbound: data.select.value });
        if (!result.result) throw new Error('切换成员失败');
      } catch (error) { notify(error); }
      finally {
        data.saving = false;
        data.select.blur();
        await refresh();
      }
    });
    cells.set(tag, data);
    return data;
  }

  poll.add(refresh, 5);
  return { cell, test, redraw, group, batch };
}

async function refreshSources(profile, entries) {
  const failures = [];
  for (const item of entries) {
    try {
      await api.download('group_update', { profile: profile.name, id: item.id });
    } catch (error) {
      failures.push(item.value.tag + ' · ' + error.message);
    }
  }
  if (failures.length) throw new Error(failures.join('；'));
  window.location.reload();
}

return view.extend({
  load() {
    return Promise.all([config.read(), L.resolveDefault(api.call('outbounds'), { available: false }),
      L.resolveDefault(api.call('status'), {})]);
  },
  async render([profile, current, status]) {
    const map = controls.profileMap(profile, 'Hako · 出站策略');
    const data = profile.items.filter(s => s.kind === 'outbound');
    const proxies = data.filter(s => !outbound.isGroup(s.value) && !s.extra.hidden);
    const selectors = data.filter(s => outbound.isGroup(s.value));
    const providers = selectors.filter(s => s.extra.enabled && s.extra.subscription?.enabled);
    const global = selectors.find(s => s.id === 'global');
    const globalMode = (status.clash_api?.mode || profile.mode || '').toLowerCase() === 'global';
    const live = runtime(current);
    const toggle = row => [row.extra.enabled ? '停用' : '启用', () => outbound.toggle(profile, row)];
    const testAll = () => {
      if (global && live.group(global.value.tag)) live.test(global.value.tag, true);
      else for (const s of proxies) if (s.extra.enabled) live.test(s.value.tag, false);
    };

    grid(map, 'proxies', '节点', proxies, [
      ['名称', s => s.value.tag], ['类型', s => nodes.types[s.value.type] || s.value.type],
      ['服务器', s => s.value.server || s.value.realm?.server_url || '—'],
      ['延迟', s => s.extra.enabled ? live.cell(s).rate : '已停用']
    ], s => [
      nodes.types[s.value.type] && button('编辑', () => nodes.open(profile, s)),
      s.extra.enabled && live.cell(s).test,
      controls.menu('节点操作 ' + s.value.tag, [
        toggle(s), nodes.types[s.value.type] && ['复制', () => nodes.open(profile, s, true)],
        ['删除', () => outbound.remove(profile, s, '节点')]
      ])
    ], () => actions(button('添加节点', () => nodes.open(profile), 'add'),
      live.batch('测试全部节点', testAll)));

    function groupRows(key, title, items) {
      return grid(map, key, title, items, [
        ['名称', s => s.value.tag],
        ['类型', s => s.value.type === 'selector' ? '手动选择' : '自动测速'],
        ['订阅', s => s.extra.subscription?.enabled ? '启用' : s.extra.subscription?.policy_path ? '停用' : '—'],
        ['当前成员', s => live.cell(s).select],
        ['延迟', s => live.cell(s).rate]
      ], s => [
        s !== global && button('编辑', () => groups.open(profile, s)),
        live.cell(s).test,
        s !== global && controls.menu('策略组操作 ' + s.value.tag, [
          s.extra.subscription?.enabled && s.extra.enabled && ['更新订阅', () => refreshSources(profile, [s])],
          ['复制', () => groups.open(profile, s, true)], ['删除', () => outbound.remove(profile, s, '策略组')]
        ])
      ], key === 'groups' ? () => actions(
        button('添加策略组', () => groups.open(profile), 'add'),
        button('全部更新', () => refreshSources(profile, providers), 'neutral', !providers.length),
        live.batch('测试全部策略组', () => items.forEach(s => live.test(s.value.tag, true)))
      ) : null);
    }
    const visible = selectors.filter(s => s !== global && !s.extra.hidden);
    if (global && globalMode) visible.unshift(global);
    groupRows('groups', '策略组', visible);
    const hidden = selectors.filter(s => s !== global && s.extra.hidden);
    if (hidden.length) {
      const section = groupRows('hidden', '隐藏策略组', hidden);
      const render = section.render.bind(section);
      section.render = async () => E('details', {}, [
        E('summary', {}, ['隐藏策略组（' + hidden.length + '）']), await render()
      ]);
    }
    const root = await map.render();
    live.redraw();
    return root;
  },
  handleSave: null,
  handleSaveApply: null,
  handleReset: null
});
