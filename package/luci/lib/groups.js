'use strict';
'require baseclass';
'require form';
'require hako.form as fields';
'require hako.outbound as outbound';
'require hako.client as client';
'require hako.api as api';
'require hako.config as config';
'require hako.ui as controls';

const { list, same } = fields;
const { button } = controls;
const { ref, label, isGroup } = outbound;
const testUrl = 'https://www.gstatic.com/generate_204';

function available(profile, group) {
  const outbounds = profile.items.filter(s => s.kind === 'outbound');
  const blocked = new Set(group ? [group.value.tag] : []);
  for (let more = true; more;) {
    more = false;
    for (const { value, extra } of outbounds) {
      if (!isGroup(value) || blocked.has(value.tag)) continue;
      const links = [...list(value.outbounds).map(ref), ...list(extra.members?.include_other_group)];
      if (links.some(name => blocked.has(name))) {
        blocked.add(value.tag);
        more = true;
      }
    }
  }
  return outbounds.filter(s => s.id !== 'global' && s.extra.enabled && s.value.type !== 'shadowtls' &&
    !blocked.has(s.value.tag) && (!s.extra.subscription?.policy_path || !profile.groups || Object.hasOwn(profile.groups.members, s.id)));
}

// Preserve explicit member order, including distinct peers of a single endpoint.
function memberList(b, name, items, names, endpoints, changed) {
  const rows = E('div');
  const select = E('select', { class: 'cbi-input-select', 'aria-label': '添加 ' + name });
  fields.slot(b, 'members', name, name, E('div', {}, [rows, select]));
  const current = list(items).slice();
  function draw() {
    const used = new Set(current.map(ref));
    select.replaceChildren(E('option', { value: '' }, '添加成员…'));
    for (const tag of names) {
      if (!used.has(tag) || endpoints.has(tag)) select.append(E('option', { value: tag }, [tag]));
    }
    rows.replaceChildren();
    current.forEach((member, i) => {
      const tag = ref(member);
      const endpoint = endpoints.get(tag);
      const node = E('p', {}, [E('strong', {}, [tag]), ' ']);
      const change = (key, v) => {
        const previous = current[i];
        current[i] = v ? { tag, [key]: v } : tag;
        changed(previous, current[i]);
      };
      if (endpoint?.type === 'tailscale' || member.exit_node) {
        const input = E('input', { class: 'cbi-input-text', placeholder: 'exit_node', value: member.exit_node || '', 'aria-label': tag + ' exit_node' });
        input.addEventListener('change', () => change('exit_node', input.value.trim()));
        node.append(input, ' ');
      } else if (endpoint?.peers?.length || member.peer) {
        const input = E('select', { class: 'cbi-input-select', 'aria-label': tag + ' peer' }, [E('option', { value: '' }, '第一个对等方')]);
        const tags = (endpoint?.peers || []).map(p => typeof p === 'string' ? p : p.tag);
        for (const peer of new Set([...tags, member.peer]))
          if (peer) input.append(E('option', { value: peer }, [peer]));
        input.value = member.peer || '';
        input.addEventListener('change', () => change('peer', input.value));
        node.append(input, ' ');
      }
      function move(offset) {
        const [item] = current.splice(i, 1);
        current.splice(i + offset, 0, item);
        draw();
        changed();
      }
      if (i > 0) node.append(button('上移', () => move(-1), 'neutral'), ' ');
      if (i + 1 < current.length) node.append(button('下移', () => move(1), 'neutral'), ' ');
      node.append(button('移除', () => {
        const [removed] = current.splice(i, 1);
        draw();
        changed(removed, '');
      }, 'remove'));
      rows.append(node);
    });
  }
  select.addEventListener('change', () => {
    if (!select.value) return;
    current.push(select.value);
    draw();
    changed();
  });
  draw();
  return current;
}

function key(v) {
  if (!v) return '';
  return JSON.stringify([ref(v), v.peer || '', v.exit_node || '']);
}

function open(profile, item, copy = false) {
  const editing = copy ? null : item;
  const old = item?.value || { type: 'selector' };
  const extra = item?.extra || {};
  const saved = extra.subscription || {};
  const sub = {
    enabled: !!saved.enabled, policy_path: saved.policy_path || '',
    update_interval: saved.update_interval || '24h',
    external_policy_name_prefix: saved.external_policy_name_prefix || '', user_agent: saved.user_agent || ''
  };
  const oldMembers = {
    include_other_group: list(extra.members?.include_other_group),
    include_all_proxies: !!extra.members?.include_all_proxies,
    policy_regex_filter: extra.members?.policy_regex_filter || ''
  };
  const source = { ...old, hidden: !!extra.hidden, ...oldMembers, ...sub };
  if (copy) source.tag = config.nextTag(profile.items, old.tag);
  const b = fields.editor('group', source, { basic: '基础', members: '成员', subscription: '订阅' });
  const { add, get } = b;
  add('basic', 'type', form.ListValue, { choices: { selector: 'selector', urltest: 'urltest' }, empty: false });
  outbound.name(b, profile, editing);
  const testing = { type: 'urltest' };
  add('basic', 'url', form.Value, { when: testing, fallback: testUrl });
  b.timing('basic', 'interval', 'm', { fallback: '3', when: testing });
  b.number('basic', 'tolerance', { when: testing, fallback: '50', max: 65535 });
  b.timing('basic', 'idle_timeout', 'm', { fallback: '30', when: testing });
  let selected = old.default || '';
  const defaults = E('select', { class: 'cbi-input-select', 'aria-label': 'default' });
  const choices = new Map();
  function updateChoices(values) {
    choices.clear();
    defaults.replaceChildren(E('option', { value: '' }, '第一个成员'));
    for (const value of [...values, selected]) {
      if (!value || choices.has(key(value))) continue;
      choices.set(key(value), value);
      defaults.append(E('option', { value: key(value) }, [label(value)]));
    }
    defaults.value = key(selected);
  }
  defaults.addEventListener('change', () => { selected = choices.get(defaults.value) || ''; });
  fields.slot(b, 'basic', 'default', 'default', defaults, { type: 'selector' });
  add('basic', 'interrupt_exist_connections', form.Flag);
  add('basic', 'hidden', form.Flag);

  const candidates = available(profile, editing);
  const endpoints = new Map(client.endpoints(profile).map(e => [e.tag, e]));
  const options = candidates.map(s => s.value.tag).concat([...endpoints.keys()]);
  let timer, sequence = 0;
  let prefix = sub.external_policy_name_prefix;
  const outbounds = memberList(b, 'outbounds', old.outbounds, options, endpoints, changed);
  const groups = memberList(b, 'include_other_group', oldMembers.include_other_group,
    candidates.filter(s => isGroup(s.value)).map(s => s.value.tag), new Map(), changed);
  add('members', 'include_all_proxies', form.Flag).onchange = () => changed();
  add('members', 'policy_regex_filter').onchange = () => changed();
  add('subscription', 'enabled', form.Flag).onchange = () => changed();
  add('subscription', 'policy_path').onchange = () => changed();
  const interval = b.timing('subscription', 'update_interval', 'h', { fallback: '24', allowZero: true });
  interval.description = '小时，0 表示仅手动更新';
  add('subscription', 'external_policy_name_prefix').onchange = () => changed();
  add('subscription', 'user_agent').onchange = () => changed();
  if (Number(extra.last_update) > 0 && !copy) {
    const last = new Date(Number(extra.last_update) * 1000);
    fields.slot(b, 'subscription', 'last_update', '上次更新', E('span', {}, [last.toLocaleString()]));
  }

  function members() {
    return { include_other_group: groups, include_all_proxies: get('include_all_proxies') === '1',
      policy_regex_filter: get('policy_regex_filter').trim() };
  }
  function draft() {
    const current = get('enabled') === '1' && item && extra.last_update !== '0' &&
      get('policy_path').trim() === sub.policy_path && get('user_agent').trim() === sub.user_agent;
    return { outbounds, members: members(), source: current ? item.id : '',
      external_policy_name_prefix: current ? get('external_policy_name_prefix').trim() : '' };
  }
  async function report() {
    const params = draft();
    if (!params.source && !groups.length && !params.members.include_all_proxies && !params.members.policy_regex_filter)
      return { choices: outbounds };
    return api.call('group_state', { profile: profile.name, draft: JSON.stringify(params) });
  }
  function updatePrefix(result) {
    const next = get('external_policy_name_prefix').trim();
    const cached = profile.groups?.nodes?.[item?.id] || result.cached || [];
    const node = cached.find(n => ref(selected) === (prefix ? prefix + ' · ' : '') + n.name);
    if (node && prefix !== next) {
      const tag = (next ? next + ' · ' : '') + node.name;
      selected = typeof selected === 'string' ? tag : { ...selected, tag };
    }
    prefix = next;
  }
  function changed(was, now) {
    if (was && key(selected) === key(was)) selected = now;
    clearTimeout(timer);
    const token = ++sequence;
    timer = setTimeout(async () => {
      if (!defaults.isConnected) return;
      try {
        const result = await report();
        if (token !== sequence || !defaults.isConnected) return;
        updatePrefix(result);
        updateChoices(result.choices || []);
      } catch { /* Validation is repeated on save with the final draft. */ }
    }, 220);
  }

  updateChoices(profile.groups?.members?.[item?.id] || outbounds);
  return b.open(copy ? '复制策略组' : item ? '编辑策略组' : '添加策略组', async () => {
    clearTimeout(timer);
    sequence++;
    const tag = get('tag').trim();
    const next = { ...old, tag, type: get('type'), outbounds, interrupt_exist_connections: get('interrupt_exist_connections') === '1' };
    if (editing && same(outbounds, list(old.outbounds))) {
      if (old.outbounds == null) delete next.outbounds;
      else next.outbounds = old.outbounds;
    }
    if (!next.interrupt_exist_connections && !Object.hasOwn(old, 'interrupt_exist_connections')) delete next.interrupt_exist_connections;
    if (next.type === 'urltest') {
      delete next.default;
      const url = get('url').trim();
      if (url && !/^https?:\/\/[^/\s?#]+\S*$/i.test(url)) throw new Error('请填写有效测速地址');
      const creating = old.type !== 'urltest';
      if (creating || url !== (old.url ?? testUrl)) {
        if (url) next.url = url;
        else delete next.url;
      }
      const minutes = get('interval').trim() || '3', idle = get('idle_timeout').trim() || '30';
      if (!(+minutes > 0 && +idle > 0 && Number(minutes) <= Number(idle))) throw new Error('interval 必须大于 0 且不能超过 idle_timeout');
      for (const [key, value] of [['interval', minutes], ['idle_timeout', idle]]) {
        if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) || !Number.isFinite(Number(value))) throw new Error('请填写有效分钟数');
        const initial = old[key] == null ? (key === 'interval' ? '3' : '30') : fields.amount(old[key], 'm');
        if (creating || initial !== value) next[key] = value + 'm';
      }
      const tolerance = Number(get('tolerance') || '50');
      if (creating || tolerance !== (old.tolerance ?? 50)) next.tolerance = tolerance;
    } else {
      for (const key of ['url', 'interval', 'idle_timeout', 'tolerance']) delete next[key];
    }
    const hours = get('update_interval').trim() || '24';
    const seconds = Math.round(Number(hours) * 3600);
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(hours) || !Number.isSafeInteger(seconds) || (+hours > 0 && seconds < 60))
      throw new Error('更新间隔至少为 1 分钟，0 表示仅手动更新');
    const subscription = { enabled: get('enabled') === '1', policy_path: get('policy_path').trim(),
      update_interval: fields.amount(sub.update_interval, 'h') === hours ? sub.update_interval :
        !seconds ? '0' : seconds % 3600 === 0 ? seconds / 3600 + 'h' : seconds + 's',
      external_policy_name_prefix: get('external_policy_name_prefix').trim(), user_agent: get('user_agent').trim() };
    if (subscription.enabled && !/^https?:\/\/[^/\s?#]+\S*$/i.test(subscription.policy_path))
      throw new Error('请填写有效的 HTTP 或 HTTPS 订阅地址');
    if (/[=\r\n]/.test(subscription.external_policy_name_prefix)) throw new Error('节点前缀不能包含等号或换行');
    const membership = members();
    if (!subscription.policy_path && !outbounds.length && !groups.length && !membership.include_all_proxies)
      throw new Error('请添加成员、引入策略组、本地节点或配置订阅');
    if (new Set(outbounds.map(key)).size !== outbounds.length) throw new Error('请为重复的端点选择不同的对等方或出口节点');
    const result = await report();
    if (result.filter_error) throw new Error(result.filter_error);
    // Saving can beat the delayed membership lookup after a prefix change.
    if (next.type === 'selector') {
      updatePrefix(result);
      if (selected) next.default = selected;
      else delete next.default;
    }
    if (subscription.enabled && draft().source) {
      const used = new Set(profile.items.filter(s => s !== editing && ['endpoint','outbound'].includes(s.kind)).map(s => s.value.tag));
      used.add(tag);
      for (const [id, nodes] of Object.entries(profile.groups?.nodes || {}))
        if (id !== editing?.id) nodes.forEach(n => used.add(n.tag));
      const prefix = subscription.external_policy_name_prefix;
      for (const node of profile.groups?.nodes?.[item.id] || result.cached || []) {
        const name = (prefix ? prefix + ' · ' : '') + node.name;
        if (used.has(name)) throw new Error('订阅节点「' + name + '」重名，请调整前缀');
      }
    }
    const op = config.edit('outbound', editing, next, 'outbound_' + Date.now()) ||
      { action: 'set', kind: 'outbound', id: editing.id };
    const updates = {};
    const hidden = get('hidden') === '1';
    if (!editing || hidden !== !!extra.hidden) updates.hidden = hidden;
    if (!editing || !same(oldMembers, membership)) updates.members = membership;
    if (!editing || !same(sub, subscription)) updates.subscription = subscription;
    if (Object.keys(updates).length) op.extra = updates;
    if (!op.extra && !op.value) return false;
    return config.save(profile, op);
  });
}

return baseclass.extend({ open });
