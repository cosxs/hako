import { HakoError, request } from '@/api/client'

type Task = {
  task_id: string
  state: 'queued' | 'running' | 'downloading' | 'checking' | 'publishing' | 'applying' | 'settling'
    | 'succeeded' | 'failed' | 'timeout'
  name?: string
  changed?: boolean
  log?: string
}

export function taskStatus(task_id: string, signal?: AbortSignal) {
  return request<Task>('task_status', { task_id }, { signal })
}

export function finished(state: Task['state']) {
  return state === 'succeeded' || state === 'failed' || state === 'timeout'
}

export function pollDelay(attempt: number) {
  return Math.min(400 * 2 ** Math.floor(attempt / 4), 2000)
}

export async function download(method: string, params: object) {
  const { task_id } = await request<Task>(method, params)
  if (!task_id) throw new Error('未能创建下载任务')
  // A timed out observer must not enqueue a second download.
  const deadline = Date.now() + 60_000
  for (let i = 0; Date.now() < deadline; i++) {
    await new Promise(resolve => setTimeout(resolve, pollDelay(i)))
    const task = await taskStatus(task_id)
    if (task.state === 'succeeded') return task
    if (finished(task.state)) throw new HakoError(task.state, { message: task.state === 'timeout' ? '下载超时' : '更新失败' })
  }
  throw new Error('后台任务仍在运行，请稍后刷新')
}
