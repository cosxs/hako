'use strict';
'require baseclass';
'require rpc';

const messages = {
  revision_conflict: '配置已更新，请刷新页面后重新编辑。',
  invalid_scope: '配置范围无效', invalid_request: '配置修改请求无效', invalid_file: '配置内容无效',
  read_only: '远程配置只读，请先复制为本地配置。', in_use: '配置仍在使用中',
  exists: '名称已存在', not_found: '未找到配置', invalid_title: '请填写有效的配置名',
  source_changed: '订阅来源已更改，已保留上次有效内容。', download_failed: '下载失败，已保留上次有效内容。',
  empty_subscription: '订阅没有可用节点', apply_failed: '更新未能生效，已保留原缓存。',
  document_invalid: '配置内容无效', remote_reference: '只读远程配置仍引用此入站',
  not_running: '此配置当前未在内核运行', check_failed: '配置未通过 sing-box 检查',
  busy: '后台任务繁忙，请稍后重试。', invalid_field: '请检查字段值', storage_error: '配置存储异常',
  no_clash_api: 'Clash API 未启用', unreachable: '无法连接到内核', timeout: '任务超时'
};

async function call(method, args = {}) {
  const keys = Object.keys(args);
  const send = rpc.declare({ object: 'luci.hako', method, params: keys, reject: true });
  const result = await send(...keys.map(k => args[k]));
  if (result == null || typeof result !== 'object') throw new Error('后台响应不完整，请刷新页面。');
  if (typeof result.error === 'string') {
    const error = new Error(result.message || messages[result.error] || result.error);
    error.code = result.error;
    error.revision = result.revision;
    throw error;
  }
  return result;
}

async function read(scope = 'profile') {
  const source = await call('config_read', { scope });
  if (!source.revision || (scope === 'profile' && !source.name) ||
      (scope === 'settings' ? !source.settings : !Array.isArray(source.items)))
    throw new Error('无法读取当前配置');
  return source;
}

async function write(method, args) {
  const result = await call(method, args);
  if (!result.saved) throw new Error('未能确认保存结果，请刷新页面后再操作。');
  return result;
}

const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const untouched = (a, b, keys) => keys.every(k => equal(a?.[k], b?.[k]));

// Retry only a confirmed conflict on disjoint keys. Never replay a timed-out write.
function canRebase(before, after, params) {
  if (before.name !== after.name || before.revision === after.revision) return false;
  if (params.changes)
    return Object.entries(params.changes).every(([key, patch]) =>
      untouched(before.settings[key], after.settings[key], Object.keys(patch)));
  return params.ops.every(op => {
    if (!before.items || op.action !== 'set') return false;
    const find = s => s.id === op.id && s.kind === op.kind;
    const a = before.items.find(find), b = after.items.find(find);
    return a && b && untouched(a.value, b.value, ['type', 'tag', ...Object.keys(op.value || {}), ...(op.unset || [])]) &&
      untouched(a.extra, b.extra, Object.keys(op.extra || {}));
  });
}

async function commit(source, params) {
  const send = revision => write('config_save', { ...params, revision });
  let result;
  try {
    result = await send(source.revision);
  } catch (error) {
    if (error.code !== 'revision_conflict' || !error.revision) throw error;
    const fresh = await read(params.scope);
    if (!canRebase(source, fresh, params)) throw error;
    result = await send(fresh.revision);
  }
  if (!result.revision) throw new Error('无法确认配置版本，请刷新页面。');
  return true;
}

async function save(source, edits) {
  const ops = (Array.isArray(edits) ? edits : [edits]).filter(Boolean);
  if (!ops.length) return false;
  const scope = ops[0].kind === 'inbound' ? 'inbound' : 'profile';
  return commit(source, { scope, profile: source.name || '', ops });
}

async function settings(source, changes) {
  const patch = {};
  for (const [name, values] of Object.entries(changes)) {
    for (const [key, value] of Object.entries(values))
      if (!equal(source.settings[name]?.[key], value)) (patch[name] ??= {})[key] = value;
  }
  if (!Object.keys(patch).length) return false;
  return commit(source, { scope: 'settings', changes: patch });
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

async function download(method, args) {
  const { task_id } = await call(method, args);
  if (!task_id) throw new Error('未能创建下载任务');
  const deadline = Date.now() + 60000;
  for (let i = 0; Date.now() < deadline; i++) {
    await new Promise(resolve => setTimeout(resolve, Math.min(400 * 2 ** Math.floor(i / 4), 2000)));
    const task = await call('task_status', { task_id });
    if (task.state === 'succeeded') return task;
    if (task.state === 'failed' || task.state === 'timeout') throw new Error(task.state === 'timeout' ? '下载超时' : '更新失败');
  }
  throw new Error('后台任务仍在运行，请稍后刷新。');
}

function nextTag(items, tag) {
  const names = new Set(items.map(s => s.value.tag));
  let name = tag + ' 副本';
  for (let i = 2; names.has(name); i++) name = tag + ' 副本 ' + i;
  return name;
}

return baseclass.extend({ call, read, write, save, edit, settings, download, nextTag, equal });
