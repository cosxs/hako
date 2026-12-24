'use strict';
'require baseclass';
'require hako.api as api';

async function read(scope = 'profile') {
  const source = await api.call('config_read', { scope });
  if (!source.revision || (scope === 'profile' && !source.name) ||
      (scope === 'settings' ? !source.settings : !Array.isArray(source.items)))
    throw new Error('无法读取当前配置');
  return source;
}

const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const untouched = (a, b, keys) => keys.every(k => equal(a?.[k], b?.[k]));

// A different row can invalidate an edit (e.g. another listener took the port).
// Only independent settings may be replayed against a fresh revision.
function retryable(params) {
  return params.scope === 'settings' || params.ops.every(op =>
    op.action === 'set' && !op.extra && ['log', 'cache_file'].includes(op.kind));
}

function canRebase(before, after, params) {
  if (before.name !== after.name || before.revision === after.revision || before.readonly !== after.readonly) return false;
  if (params.changes)
    return Object.entries(params.changes).every(([key, patch]) =>
      untouched(before.settings[key], after.settings[key], Object.keys(patch)));
  return params.ops.every(op => {
    const find = s => s.id === op.id && s.kind === op.kind;
    const a = before.items.find(find), b = after.items.find(find);
    return a && b && untouched(a.value, b.value, [...Object.keys(op.value || {}), ...(op.unset || [])]);
  });
}

async function commit(source, params, reload = true) {
  const send = revision => api.write('config_save', { ...params, revision }, reload);
  let previous = source.revision;
  let result;
  try {
    result = await send(previous);
  } catch (error) {
    if (error.code !== 'revision_conflict' || !error.revision || !retryable(params)) throw error;
    const fresh = await read(params.scope);
    if (!canRebase(source, fresh, params)) throw error;
    previous = fresh.revision;
    result = await send(previous);
  }
  if (!result.revision) throw new Error('无法确认配置版本，请刷新页面。');
  return { previous, revision: result.revision };
}

async function save(source, edits) {
  const ops = (Array.isArray(edits) ? edits : [edits]).filter(Boolean);
  if (!ops.length) return false;
  if (source.readonly && ops.some(op => !['log', 'service', 'cache_file', 'clash_api', 'inbound'].includes(op.kind)))
    throw new Error(api.messages.read_only);
  const scope = ops[0].kind === 'inbound' ? 'inbound' : 'profile';
  // Only an order-only transaction can keep using the same rows and tags.
  const reorder = ops.length === 1 && ops[0].action === 'order';
  const result = await commit(source, { scope, profile: source.name || '', ops }, !reorder && !source.onSaved);
  if (source.onSaved) {
    await source.onSaved(result, reorder);
    return false; // The page refreshed in place, no full reload needed.
  }
  if (reorder) source.revision = result.revision;
  return true;
}

async function settings(source, changes) {
  const patch = {};
  for (const [name, values] of Object.entries(changes)) {
    for (const [key, value] of Object.entries(values))
      if (!equal(source.settings[name]?.[key], value)) (patch[name] ??= {})[key] = value;
  }
  if (!Object.keys(patch).length) return false;
  await commit(source, { scope: 'settings', changes: patch });
  return true;
}

// A set operation patches just the edited keys. Objects are atomic in the service.
function edit(kind, row, next, id = kind) {
  if (!row) return { kind, id, action: 'add', value: next };
  const value = {}, unset = [];
  for (const key of Object.keys({ ...row.value, ...next })) {
    if (equal(row.value[key], next[key])) continue;
    if (next[key] === undefined) unset.push(key);
    else value[key] = next[key];
  }
  if (Object.keys(value).length || unset.length) return { kind, id: row.id, action: 'set', value, unset };
}

function nextTag(items, tag) {
  const names = new Set(items.map(s => s.value.tag));
  let name = tag + ' 副本';
  for (let i = 2; names.has(name); i++) name = tag + ' 副本 ' + i;
  return name;
}

// The server walks the rendered reference graph, including nested rules and
// device-wide references. Group membership is pruned by the editor on delete.
async function checkReferences(profile, item) {
  if (item.kind === 'inbound') {
    const { users } = await api.call('config_references', { inbound_id: item.id });
    if (users.length) throw new Error('请先修改引用此入站的配置：' + users.join('、'));
    return;
  }
  const kinds = item.kind === 'endpoint' ? ['outbound', 'endpoint', 'origin'] :
    item.kind === 'outbound' ? ['outbound', 'group'] : [item.kind];
  const params = { tag: item.value.tag };
  if (kinds.length === 1) params.kind = item.kind;
  const { references } = await api.call('config_references', params);
  const refs = references.filter(r => r.profile === profile.name && kinds.includes(r.kind) &&
    !['outbounds', 'include_other_group', 'default'].includes(r.field));
  if (refs.length) throw new Error('请先修改引用此标签的配置：' +
    [...new Set(refs.map(r => r.source + '.' + r.field))].join('、'));
}

return baseclass.extend({ read, save, edit, settings, nextTag, equal, checkReferences });
