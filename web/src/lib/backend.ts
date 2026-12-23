import { call } from '@/lib/ubus'

const messages: Record<string, string> = {
  revision_conflict: '配置已更新，请重新读取后再保存。草稿仍然保留。',
  invalid_scope: '配置范围无效', invalid_request: '配置修改请求无效', invalid_file: '配置文件格式无效',
  read_only: '远程配置只读，请先复制为本地配置', in_use: '当前配置仍在使用中',
  exists: '已有同名配置', not_found: '找不到配置', invalid_title: '请填写有效的配置名',
  source_changed: '订阅来源已更改或停用', download_failed: '下载失败，已保留上次有效内容',
  empty_subscription: '订阅中没有可用节点', apply_failed: '更新未能生效，已保留原缓存',
  document_invalid: '配置内容无效', remote_reference: '只读远程配置仍引用此入站，请先处理引用',
  not_running: '此配置当前未在内核运行', check_failed: '配置未通过 sing-box 检查',
  invalid_upload: '安装包不存在，请重新上传', takeover_failed: '未能停止系统 sing-box 服务',
  busy: '后台任务繁忙，请稍后重试', invalid_field: '请检查字段值', storage_error: '配置存储异常',
}

type Reply = {
  revision?: string; name?: string; error?: string; message?: string
  task_id?: string; state?: string; changed?: boolean; saved?: boolean
}

export async function request<T>(method: string, params: object = {}) {
  const result = await call<T & { error?: unknown; field?: string; message?: string }>('luci.hako', method, params)
  if (typeof result.error === 'string') throw new Error(result.message || messages[result.error] || result.error)
  return result
}

export async function save(method: string, params: object) {
  const result = await request<Reply>(method, params)
  if (!result.saved) throw new Error('无法确认保存结果，请重新读取配置')
  return result
}

export async function download(method: string, params: object) {
  const { task_id } = await request<Reply>(method, params)
  if (!task_id) throw new Error('未能创建下载任务')
  for (let i = 0; i < 150; i++) {
    await new Promise(resolve => setTimeout(resolve, 400))
    const state = await request<Reply>('task_status', { task_id })
    if (state.state === 'succeeded') return state
    if (state.state === 'failed') throw new Error('更新失败')
  }
  throw new Error('后台任务仍在运行，请稍后刷新')
}
