'use strict';
'require baseclass';
'require rpc';
'require poll';
'require ui';

const messages = {
  revision_conflict: '配置已更新，请刷新页面后重新编辑。',
  invalid_scope: '配置范围无效', invalid_request: '配置修改请求无效', invalid_file: '配置内容无效',
  read_only: '远程配置只读，请先复制为本地配置。', in_use: '配置仍在使用中',
  exists: '名称已存在', not_found: '未找到配置', invalid_title: '请填写有效的配置名',
  source_changed: '订阅来源已更改，已保留上次有效内容。', download_failed: '下载失败，已保留上次有效内容。',
  empty_subscription: '订阅没有可用节点', apply_failed: '更新未能生效，已保留原缓存。',
  document_invalid: '配置内容无效',
  not_running: '此配置当前未在内核运行', check_failed: '配置未通过 sing-box 检查',
  busy: '后台任务繁忙，请稍后重试。', invalid_field: '请检查字段值', storage_error: '配置存储异常',
  release_changed: '版本信息已变更，请重新检查更新。', upgrade_failed: '无法启动插件升级，请稍后重试。',
  no_clash_api: 'Clash API 未启用', unreachable: '无法连接到内核', timeout: '任务超时'
};

async function call(method, args = {}) {
  const send = rpc.declare({ object: 'luci.hako', method, params: args, reject: true });
  const result = await send(args);
  if (result == null || typeof result !== 'object') throw new Error('后台响应不完整，请刷新页面。');
  if (typeof result.error === 'string') {
    const error = new Error(result.message || messages[result.error] || result.error);
    error.code = result.error;
    error.revision = result.revision;
    throw error;
  }
  return result;
}

// Remember only the pending generation across a LuCI page reload. Do not poll
// on ordinary visits or report failures for a different, newer configuration.
const pendingKey = 'hako.pending';
let pending, attempts;
async function checkApply() {
  const target = pending;
  const state = await L.resolveDefault(call('apply_status'), null);
  if (target !== pending) return;
  if (state?.desired_generation === target && state.apply_state === 'failed') {
    const code = state.error?.code;
    const reason = messages[code] || code;
    ui.addNotification(null, E('p', {}, ['配置已保存，但应用失败。', reason ? reason + '。' : '', '请在「概览」页查看并重试。']), 'error');
  } else if (++attempts < 60 && (!state || (state.desired_generation === target &&
      !['stopped', 'applied'].includes(state.apply_state)))) return;
  poll.remove(checkApply);
  pending = null;
  try { sessionStorage.removeItem(pendingKey); } catch {}
}

function watch(generation) {
  if (!Number.isInteger(generation) || generation <= 0) return;
  pending = generation;
  attempts = 0;
  poll.add(checkApply, 2);
}

if (typeof window !== 'undefined') {
  try { watch(Number(sessionStorage.getItem(pendingKey))); } catch {}
}

async function write(method, args, reload = true) {
  const result = await call(method, args);
  if (!result.saved) throw new Error('未能确认保存结果，请刷新页面后再操作。');
  if (result.enabled && result.desired_generation > (result.applied_generation ?? 0)) {
    // poll.add may run synchronously. On full refresh, only the new page
    // should consume the result and display the notification.
    if (reload) {
      try { sessionStorage.setItem(pendingKey, String(result.desired_generation)); } catch {}
    } else watch(result.desired_generation);
  }
  return result;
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

return baseclass.extend({ call, write, download, messages });
