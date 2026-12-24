'use strict';
'require baseclass';
'require form';
'require ui';
'require hako.profile as profiles';

const duration = /^(?:0|[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:ns|us|µs|μs|ms|s|m|h|d))+)$/;
const list = value => Array.isArray(value) ? value : value == null ? [] : [value];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function headers(rows) {
  const result = Object.create(null);
  for (const line of rows) {
    const colon = line.indexOf(':');
    const name = line.slice(0, colon).trim();
    if (colon < 1 || !name) throw new Error('headers 请使用 Name: value 格式');
    const value = line.slice(colon + 1).trim();
    result[name] = result[name] == null ? value : [...list(result[name]), value];
  }
  return result;
}

// Keep the modal open with the draft intact if validation or the RPC fails.
function show(title, body, submit, confirm = '保存') {
  const notice = E('div', { role: 'alert' });
  const cancel = E('button', { class: 'btn cbi-button', click: ui.hideModal }, submit ? '取消' : '关闭');
  const save = submit && E('button', {
    class: 'btn cbi-button ' + (['删除', '确认恢复'].includes(confirm) ? 'cbi-button-negative' : 'cbi-button-positive important'),
    click: ui.createHandlerFn(null, async () => {
      cancel.disabled = true;
      try {
        const changed = await submit();
        ui.hideModal();
        if (changed) window.location.reload();
      } catch (error) {
        notice.replaceChildren(E('p', { class: 'alert-message error' }, [error.message]));
      } finally {
        cancel.disabled = false;
      }
    })
  }, confirm);
  // A protocol switch replaces the open form. Deliver blur before LuCI
  // unregisters the outgoing widgets, while their validators can still run.
  const active = document.activeElement;
  if (active?.closest('#modal_overlay')) active.blur();
  ui.showModal(title, [body, notice, E('div', { class: 'button-row' }, save ? [cancel, ' ', save] : [cancel])], 'cbi-modal');
}

const units = { ns: 1e-9, us: 1e-6, µs: 1e-6, μs: 1e-6, ms: .001, s: 1, m: 60, h: 3600, d: 86400 };

function amount(value, unit) {
  value = String(value);
  if (!duration.test(value)) return value;
  let seconds = 0;
  for (const [, n, suffix] of value.matchAll(/([\d.]+)(ns|us|µs|μs|ms|s|m|h|d)/g))
    seconds += Number(n) * units[suffix];
  return String(Number((seconds / units[unit]).toPrecision(15)));
}

function bind(map, section, source, sid = section.section) {
  const fields = {};
  // LuCI option IDs are flat. Keep the native object path separate so that
  // unedited nested values, including fields unknown to this view, survive.
  function add(tab, path, widget = form.Value, when, choices, fallback, title) {
    const keys = path.split('.');
    const key = keys.join('__');
    const label = title || path.replace(/^tls\./, '');
    const opt = !tab ? section.option(widget, key, label) : section.taboption(tab, widget, key, label);
    const raw = keys.reduce((value, k) => value?.[k], source) ?? fallback;
    let value = raw;
    if (widget === form.MultiValue) value = list(raw).map(String);
    else if (path === 'domain_resolver' || path === 'default_domain_resolver') value = raw?.server ?? raw ?? '';
    else if (['detour', 'external_ui_download_detour', 'outbound', 'final'].includes(path)) value = raw?.tag ?? raw ?? '';
    else if (widget === form.Flag) value = raw ? '1' : '0';
    else if (['headers', 'extra_headers', 'transport.headers'].includes(path)) value = Object.entries(raw || {}).flatMap(([name, v]) => list(v).map(s => name + ': ' + s));
    else if (widget === form.DynamicList) value = list(raw).map(String);
    else if (widget === form.TextValue) value = list(raw).join('\n');
    else value = String(raw ?? '');
    if (widget === form.ListValue || widget === form.MultiValue) {
      if (widget === form.ListValue && choices[''] == null && !['type', 'version', 'action', 'mode', 'tls.utls.fingerprint'].includes(path)) opt.value('', '—');
      for (const [id, text] of Object.entries(choices)) opt.value(id, text);
      for (const v of list(value)) if (v && !Object.hasOwn(choices, v)) opt.value(v, v);
      // LuCI's multi-select expects a choice map even on an empty device.
      if (widget === form.MultiValue && !opt.keylist?.length) opt.transformChoices = () => ({});
    }
    if (widget === form.TextValue) opt.rows = 4;
    if (Array.isArray(when)) {
      for (const condition of when) opt.depends(condition);
    } else if (when && Object.keys(when).length) opt.depends(when);
    map.data.set('json', sid, key, value);
    fields[path] = { opt, keys, value, tab, widget };
    return opt;
  }

  const get = path => fields[path].opt.formvalue(sid);

  function timing(tab, path, unit, fallback = '', title = path, when) {
    const raw = path.split('.').reduce((v, k) => v?.[k], source);
    const value = raw ? amount(raw, unit) : fallback;
    const opt = add(tab, path, form.Value, when, null, value, title);
    map.data.set('json', sid, opt.option, value);
    fields[path].value = value;
    fields[path].unit = unit;
    opt.description = { s: '秒', m: '分钟', h: '小时' }[unit];
    return opt;
  }

  function number(tab, path, when, fallback, min = 0, max = 4294967295) {
    const option = add(tab, path, form.Value, when, null, fallback);
    option.datatype = 'range(' + min + ',' + max + ')';
    fields[path].number = true;
    return option;
  }

  function read(old, discard = () => false, onlyTab) {
    const next = JSON.parse(JSON.stringify(old));
    for (const [path, field] of Object.entries(fields)) {
      const { keys, opt, widget, tab } = field;
      if (opt.readonly || (onlyTab && tab !== onlyTab)) continue;
      if (!opt.isActive(sid)) {
        // Only remove options of a discarded transport, never hidden TLS subgroups.
        if (discard(tab, path)) delete next[keys[0]];
        continue;
      }
      let value = get(path);
      if (widget === form.DynamicList || widget === form.MultiValue) {
        const lines = list(value).map(String);
        if (same(field.value, lines)) continue;
        const literal = path.endsWith('_regex') || path === 'auth_user';
        value = lines.filter(s => s.trim()).map(s => literal ? s : s.trim());
      } else if (widget !== form.TextValue && !['secret', 'password', 'token', 'psk', 'userkey', 'private_key_passphrase'].includes(keys[keys.length - 1])) value = (value || '').trim();
      if (same(field.value, value)) continue;
      if (widget === form.Flag) value = value === '1';
      if (field.unit && value) {
        const seconds = Number(value) * units[field.unit];
        if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) || !(seconds >= 1e-9 && seconds < 2 ** 63 / 1e9 || seconds === 0 && field.allowZero))
          throw new Error(path + ' 需要大于 0 的有效时长');
        value += field.unit;
      }
      if (value && !field.string && (field.number || ['listen_port', 'server_port', 'version', 'rewrite_ttl', 'cache_capacity', 'initial_packet_size', 'max_concurrent_streams'].includes(path))) {
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error(path + ' 需要非负整数');
        value = Number(value);
      }
      if (value && (path.endsWith('_window') || path === 'buffer_size')) {
        if (!/^\d+(?: *[kmgtpe]b?| *b)?$/i.test(value)) throw new Error(path + ' 请填写字节数或带单位的大小，如 1MB');
        if (/^\d+$/.test(value)) value = Number(value);
      }
      if (['headers', 'extra_headers', 'transport.headers'].includes(path)) value = value.length ? headers(value) : null;
      if (['domain_resolver', 'default_domain_resolver'].includes(path) && value && typeof old[path] === 'object')
        value = { ...old[path], server: value };
      if (['domain_resolver.rewrite_ttl', 'default_domain_resolver.rewrite_ttl', 'routing_mark', 'default_mark'].includes(path)) {
        if (value && (!/^(?:\d+|0x[\da-f]+)$/i.test(value) || Number(value) > 0xffffffff))
          throw new Error(path + ' 需要 32 位无符号整数');
        if (value && /^\d+$/.test(value)) value = Number(value);
      }
      if (['connect_timeout', 'tcp_keep_alive', 'tcp_keep_alive_interval', 'domain_resolver.timeout', 'default_domain_resolver.timeout',
           'tls.handshake_timeout', 'tls.fragment_fallback_delay', 'udp_timeout', 'idle_timeout',
           'keep_alive_period', 'connection_rotation_interval', 'flush_interval'].includes(path) && value &&
          (!duration.test(value) || (path.endsWith('domain_resolver.timeout') && value.startsWith('-'))))
        throw new Error(path + ' 请填写带单位的时间，如 10s 或 500ms');

      if (['domain_resolver', 'default_domain_resolver'].includes(keys[0]) && keys.length > 1 && typeof next[keys[0]] === 'string')
        next[keys[0]] = { server: next[keys[0]] };
      let parent = next;
      for (const key of keys.slice(0, -1)) parent = parent[key] ??= {};
      const key = keys[keys.length - 1];
      if (value == null || value === '' || (Array.isArray(value) && !value.length)) delete parent[key];
      else parent[key] = value;
    }

    return next;
  }
  return { add, get, read, timing, number, section, sid, fields };
}

async function submit(map, profile, edits) {
  try {
    map.checkDepends();
    await map.parse();
    const ops = edits();
    if (ops && await profiles.save(profile, ops)) window.location.reload();
  } catch (error) {
    ui.addNotification(null, E('p', {}, [error.message]), 'error');
  }
}

function notify(error) {
  ui.addNotification(null, E('p', {}, [error.message || String(error)]), 'error');
}

function button(title, method, variant = 'edit', disabled = false) {
  return E('button', {
    type: 'button', class: 'btn cbi-button cbi-button-' + variant, disabled: disabled || null,
    click: ui.createHandlerFn(null, async ev => {
      try { await method(ev); }
      catch (error) { notify(error); }
    })
  }, [title]);
}

function actions(...nodes) {
  return E('div', { class: 'cbi-section-create' }, nodes.filter(Boolean).flatMap(node => [node, ' ']));
}

function editor(sid, source, tabs = {}) {
  const map = new form.JSONMap({ [sid]: {} });
  const section = map.section(form.NamedSection, sid, sid);
  for (const [id, name] of Object.entries(tabs)) section.tab(id, name);
  const binding = bind(map, section, source);
  binding.map = map;
  binding.open = async (title, submit, confirm) => {
    show(title, await map.render(), async () => {
      map.checkDepends();
      await map.parse();
      return submit();
    }, confirm);
  };
  return binding;
}

// Keep display values out of the configuration and of HTML interpolation.
function grid(map, key, title, items, columns, buttons, toolbar) {
  const section = map.section(form.GridSection, key, title);
  section.anonymous = true;
  const rows = new Map();
  for (const [i, item] of items.entries()) {
    const id = key + '_' + i;
    map.data.add('json', key, id);
    rows.set(id, item);
  }
  for (const [i, [name, render]] of columns.entries()) {
    const option = section.option(form.DummyValue, 'cell_' + i, name);
    option.textvalue = id => {
      const value = render(rows.get(id));
      return value instanceof Node ? value : E('span', {}, [value ?? '—']);
    };
  }
  section.renderRowActions = id => E('td', { class: 'td cbi-section-table-cell nowrap cbi-section-actions' },
    E('div', {}, buttons(rows.get(id)).filter(Boolean)));
  if (toolbar) section.renderSectionAdd = toolbar;
  return section;
}

// Own the child maps until the parent saves. No partial writes on Add or Remove.
async function collection(binding, tab, key, label, values, make, options = {}) {
  const container = E('div');
  const group = binding.section.taboption(tab, form.DummyValue, key, label);
  group.renderWidget = () => container;
  const children = new Map();
  let seq = 0;
  const create = button('添加' + label, () => append({}), 'add');
  if (!options.single) container.append(create);
  async function append(item, fresh = true) {
    const child = await make(binding.sid + '_' + key + '_' + seq++, item);
    const node = await child.map.render();
    const title = options.describe?.(item);
    const body = title || fresh && options.describe
      ? E('details', { open: fresh || null }, [E('summary', {}, [title || label]), node])
      : node;
    children.set(body, child);
    if (!options.single) {
      body.append(actions(button('移除' + label, () => { children.delete(body); body.remove(); }, 'remove')));
      create.before(body);
    } else container.append(body);
  }
  for (const item of values) await append(item, false);
  return async () => {
    const result = [];
    for (const [node, child] of children) {
      try {
        child.map.checkDepends();
        await child.map.parse();
        result.push(await child.value());
      } catch (error) {
        if (node.tagName === 'DETAILS') node.open = true;
        throw new Error(label + ' ' + (result.length + 1) + ' · ' + error.message);
      }
    }
    return result;
  };
}

function slot(binding, tab, key, title, node, when) {
  const row = binding.section.taboption(tab, form.DummyValue, key, title);
  if (when) row.depends(when);
  row.renderWidget = () => node;
  return row;
}

function nameOption(binding, tab, items, original) {
  const tag = binding.add(tab, 'tag');
  tag.rmempty = false;
  tag.validate = (_, value) => {
    const name = value.trim();
    if (!name) return '请填写名称';
    return !items.some(s => s !== original && s.value.tag === name) || '名称已被使用';
  };
  return tag;
}

return baseclass.extend({
  bind, submit, show, list, duration, amount, same, notify, button, actions, editor, grid, collection, slot, nameOption,
  choices: names => Object.fromEntries(names.filter(Boolean).map(name => [name, name]))
});
