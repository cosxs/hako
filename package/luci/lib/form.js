'use strict';
'require baseclass';
'require form';
'require hako.config as config';
'require hako.ui as controls';

const { button, actions, show } = controls;
const list = value => Array.isArray(value) ? value : value == null ? [] : [value];
const same = config.equal;
const choices = names => Object.fromEntries(names.filter(Boolean).map(name => [name, name]));
const duration = /^(?:0|[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:ns|us|µs|μs|ms|s|m|h|d))+)$/;
const units = { ns: 1e-9, us: 1e-6, µs: 1e-6, μs: 1e-6, ms: .001, s: 1, m: 60, h: 3600, d: 86400 };

function amount(value, unit) {
  value = String(value);
  if (!duration.test(value)) return value;
  let seconds = 0;
  for (const [, n, suffix] of value.matchAll(/([\d.]+)(ns|us|µs|μs|ms|s|m|h|d)/g))
    seconds += Number(n) * units[suffix];
  return String(Number(((value.startsWith('-') ? -seconds : seconds) / units[unit]).toPrecision(15)));
}

function time(value, path) {
  if (!duration.test(value)) throw new Error(path + ' 请填写带单位的时间，如 10s 或 500ms');
  return value;
}

function uint(value, path) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error(path + ' 需要非负整数');
  return Number(value);
}

function mark(value, path) {
  if (!/^(?:\d+|0x[\da-f]+)$/i.test(value) || Number(value) > 0xffffffff)
    throw new Error(path + ' 需要 32 位无符号整数');
  return /^\d+$/.test(value) ? Number(value) : value;
}

function size(value, path) {
  if (!/^\d+(?: *[kmgtpe]b?| *b)?$/i.test(value)) throw new Error(path + ' 请填写字节数或带单位的大小，如 1MB');
  return /^\d+$/.test(value) ? Number(value) : value;
}

function bind(map, section, source) {
  const sid = section.section;
  const fields = {};

  function group(tab, path) {
    const id = sid + '__' + path.replaceAll('.', '__');
    map.data.add('json', id, id);
    const title = path.split('.').at(-1);
    const option = section.taboption(tab, form.SectionValue, '_' + id, form.NamedSection, id, id, title);
    return { tab, path, section: option.subsection };
  }

  // JSONMap handles validation and staging. Keep the unflattened document
  // and the initial display value separate so defaults never dirty a draft.
  function add(target, name, widget = form.Value, options = {}) {
    const { title = name, when, choices, fallback, format, parse, member, literal, empty = true } = options;
    const tab = target?.tab ?? target;
    const path = target?.path ? target.path + '.' + name : name;
    const keys = path.split('.');
    const key = keys.join('__');
    const opt = target?.section ? target.section.option(widget, name, title)
      : tab ? section.taboption(tab, widget, key, title) : section.option(widget, key, title);
    const raw = keys.reduce((value, k) => value?.[k], source);
    const multiple = widget === form.DynamicList || widget === form.MultiValue;
    let value = raw == null ? fallback : format ? format(raw) : member ? raw[member] ?? raw : raw;
    if (multiple) value = list(value).map(String);
    else if (widget === form.Flag) value = value ? '1' : '0';
    else if (widget === form.TextValue) value = list(value).join('\n');
    else value = String(value ?? '');
    if (choices) {
      if (widget === form.ListValue && empty && !Object.hasOwn(choices, '')) opt.value('', '');
      for (const [id, text] of Object.entries(choices)) opt.value(id, text);
      for (const v of list(value)) if (v && !Object.hasOwn(choices, v)) opt.value(v, v);
      if (widget === form.MultiValue && !opt.keylist?.length) opt.transformChoices = () => ({});
    }
    if (widget === form.TextValue) opt.rows = 4;
    if (when && Object.keys(when).length) opt.depends(when);
    opt.load = () => value;
    opt.retain = true;
    // A retry after invalid input must also stage values reset to their initial state.
    opt.forcewrite = true;
    if (widget === form.Flag) opt.rmempty = false;
    fields[path] = { opt, sid: opt.section.section, keys, tab, multiple, widget, parse, member, literal };
    return opt;
  }

  const get = path => fields[path].opt.formvalue(fields[path].sid);

  function timing(tab, path, unit, { allowZero, ...options } = {}) {
    const opt = add(tab, path, form.Value, {
      ...options, format: v => amount(v, unit),
      parse(value) {
        const seconds = Number(value) * units[unit];
        if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) ||
            !(seconds >= 1e-9 && seconds < 2 ** 63 / 1e9 || seconds === 0 && allowZero))
          throw new Error(path + ' 需要大于 0 的有效时长');
        return value + unit;
      }
    });
    opt.description = { s: '秒', m: '分钟', h: '小时' }[unit];
    return opt;
  }

  function number(tab, path, { min = 0, max = 4294967295, ...options } = {}) {
    const opt = add(tab, path, form.Value, { ...options, parse: uint });
    opt.datatype = 'range(' + min + ',' + max + ')';
    return opt;
  }

  function read(old, discard = () => false, liveTab) {
    const next = JSON.parse(JSON.stringify(old));
    for (const [path, field] of Object.entries(fields)) {
      const { keys, opt, sid, tab, widget, multiple, parse, member, literal } = field;
      if (opt.readonly || (liveTab && tab !== liveTab)) continue;
      if (!opt.isActive(sid)) {
        if (discard(tab, path)) delete next[keys[0]];
        continue;
      }
      // A protocol switch only carries the current dial tab, before form submission.
      const raw = liveTab ? get(path) : map.data.get('json', sid, opt.option);
      let value = multiple ? list(raw).map(String) : raw ?? '';
      if (same(opt.cfgvalue(sid), value)) continue;
      if (multiple) value = value.filter(s => s.trim()).map(s => literal ? s : s.trim());
      else if (widget === form.Flag) value = value === '1';
      else if (widget !== form.TextValue && !opt.password && !literal) value = value.trim();

      let parent = next;
      for (const key of keys.slice(0, -1)) {
        const prop = fields[key]?.member;
        if (prop && typeof parent[key] === 'string') parent[key] = { [prop]: parent[key] };
        parent = parent[key] ??= {};
      }
      const key = keys.at(-1);
      if (value === '' || (multiple && !value.length)) delete parent[key];
      else if (member && typeof parent[key] === 'object' && parent[key]) parent[key][member] = value;
      else parent[key] = parse ? parse(value, path) : value;
    }
    return next;
  }
  return { add, group, get, read, timing, number, section, sid, fields, source };
}

async function parse(map) {
  map.checkDepends();
  await map.parse();
}

async function submit(map, profile, edits) {
  try {
    await parse(map);
    const result = edits();
    const changed = profile ? await config.save(profile, result) : await result;
    if (changed) window.location.reload();
  } catch (error) { controls.notify(error); }
}

function editor(sid, source, tabs = {}) {
  const map = new form.JSONMap({ [sid]: {} });
  const section = map.section(form.NamedSection, sid, sid);
  for (const [id, name] of Object.entries(tabs)) section.tab(id, name);
  const binding = bind(map, section, source);
  binding.map = map;
  binding.open = async (title, submit, confirm) => {
    show(title, await map.render(), async () => {
      await parse(map);
      return submit();
    }, confirm);
  };
  return binding;
}

// Own the child maps until the parent saves. No partial writes on Add or Remove.
async function collection(binding, tab, key, label, values, make, options = {}) {
  const container = options.title ? E('div', { class: 'cbi-section' }, E('h3', {}, [options.title])) : E('div');
  const group = binding.section.taboption(tab, form.DummyValue, key, options.title ? null : label);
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
        await parse(child.map);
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

// New records may switch protocols. Existing records keep their original type.
function typeOption(binding, types, change) {
  const initial = binding.source.type;
  const option = binding.add('basic', 'type', form.ListValue, { choices: types, empty: false });
  option.onchange = async (_, sid, type) => {
    if (type === initial) return;
    try { await change(type, binding.get('tag').trim()); }
    catch (error) {
      option.getUIElement(sid)?.setValue(initial);
      controls.notify(error);
    }
  };
}

return baseclass.extend({
  bind, parse, submit, list, choices, duration, time, amount, uint, mark, size, same, editor, collection, slot, nameOption, typeOption
});
