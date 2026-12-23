import { call, type RequestOptions } from '@/api/ubus'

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

export class HakoError extends Error {
  readonly code: string
  readonly field?: string
  readonly revision?: string

  constructor(code: string, detail: { field?: string; revision?: string; message?: string } = {}) {
    super(detail.message || messages[code] || code)
    this.name = 'HakoError'
    this.code = code
    this.field = detail.field
    this.revision = detail.revision
  }
}

export type Reply = {
  revision?: string; name?: string; error?: string; message?: string
  task_id?: string; state?: string; changed?: boolean | string[]; saved?: boolean; desired_generation?: number; apply_state?: string
}

// The status API also has a structured error for a failed application.
// Only a string error denotes a failed RPC.
export async function request<T>(method: string, params: object = {}, options?: RequestOptions): Promise<T> {
  const result = await call<T & { error?: unknown; field?: string; revision?: string; message?: string }>('luci.hako', method, params, options)
  if (typeof result.error === 'string') throw new HakoError(result.error, result)
  return result
}

export async function save(method: string, params: object) {
  // Mutations are never replayed after an ambiguous transport failure.
  const result = await request<Reply>(method, params).catch((error: unknown) => {
    if (error instanceof HakoError) throw error
    throw new HakoError('write_unknown', { message: '未能确认写入结果，请重新读取配置后再操作。' })
  })
  if (!result.saved) throw new Error('无法确认保存结果，请重新读取配置')
  return result
}
