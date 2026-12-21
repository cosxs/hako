import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { defaultChoices, groupErrors, groupFields, groupOptions, groupTypes, type GroupFields } from '@/lib/group-fields'
import { groupAction, type GroupState } from '@/lib/groups'
import { effectToast, untilApplied } from '@/lib/hako'
import { copyName, groupContainers } from '@/lib/outbounds'
import { ago, isGroup, label, type Profile } from '@/lib/policy'
import type { ConfigSection } from '@/lib/config'
import { OptionField, SingBoxDocs } from '@/pages/core/fields'
import { MemberList } from '@/pages/policy/group-members'
import { FieldSection } from '@/pages/rules/form'

const units: Partial<Record<keyof GroupFields, string>> = {
  interval: '分钟', idle_timeout: '分钟', tolerance: '毫秒', update_interval: '小时',
}

const fieldWidth = 'w-full @min-[20rem]:w-[calc(100%-7rem)]'
const sourceWidth = 'w-full @min-[22rem]:w-[calc(100%-14.25rem)]'
const widths: Partial<Record<keyof GroupFields, string>> = {
  url: 'w-full @min-[27.5rem]:w-[calc(100%-7rem)]',
  policy_regex_filter: 'w-full @min-[20rem]:w-[calc(100%-11rem)]',
  policy_path: 'w-full',
  update_interval: sourceWidth,
  external_policy_name_prefix: sourceWidth,
  user_agent: sourceWidth,
}

export function GroupDialog({ profile, state, section, copy = false, onOpenChange }: {
  profile: Profile
  state?: GroupState
  section: ConfigSection | null
  copy?: boolean
  onOpenChange: (open: boolean) => void
}) {
  const client = useQueryClient()
  const editing = copy ? null : section
  const [id] = useState(() => editing?.['.name'] ?? `group_${Date.now()}`)
  const [value, setValue] = useState(() => groupFields(section, copy && section ? copyName(profile, label(section)) : section ? label(section) : ''))
  const [submitted, setSubmitted] = useState(false)
  const others = profile.outbounds.filter((other) => other['.name'] !== id)
  const taken = others.map(label)
  const errors = submitted ? groupErrors(value, taken) : {}
  const containers = groupContainers(profile, editing?.['.name'] ?? null)
  const available = others.filter((other) => other.enabled !== '0' && other['.name'] !== 'global' && other.type !== 'shadowtls' && !containers.has(other))
  const source = value.policy_path.trim()
  const savedSource = !!editing && !!source && source === editing.policy_path && value.user_agent.trim() === (editing.user_agent || '') &&
    value.external_policy_name_prefix.trim() === (editing.external_policy_name_prefix || '')
  const auto = value.type === 'urltest'

  const mutation = useMutation({
    mutationFn: async () => {
      const options = groupOptions(value, section)
      const { effect } = await untilApplied(() => groupAction('save', profile.config, id, options))
      effectToast(`${editing ? '已保存' : '已添加'} ${value.tag.trim()}`, effect)
      client.invalidateQueries({ queryKey: ['hako'] })
      onOpenChange(false)
    },
    onError: (error: Error) => toast.error(error.message),
  })
  const busy = mutation.isPending
  function submit() {
    if (busy) return
    setSubmitted(true)
    const first = Object.keys(groupErrors(value, taken))[0]
    if (first) {
      requestAnimationFrame(() => {
        const input = document.getElementById(`group-${first}`)
        input?.focus({ preventScroll: true })
        input?.scrollIntoView({ block: 'nearest' })
      })
      return
    }
    mutation.mutate()
  }
  function change(name: keyof GroupFields, next: string | boolean | string[]) {
    setValue((current) => ({ ...current, [name]: next }))
    if (mutation.isError) mutation.reset()
  }

  const option = (name: keyof GroupFields, choices?: Record<string, string>) => (
    <OptionField key={name} id={`group-${name}`} label={name} value={value[name]} choices={choices}
      width={widths[name] ?? fieldWidth}
      unit={units[name]} inputType={units[name] ? 'number' : undefined}
      invalid={!!errors[name]} error={errors[name]} onChange={(next) => change(name, next)} />
  )

  return (
    <Dialog open onOpenChange={(open) => !busy && onOpenChange(open)}>
      <DialogContent className="flex max-h-[min(50rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(1080px,calc(100%-2rem))]">
        <form noValidate className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); submit() }}>
          <DialogHeader className="border-b px-6 pt-5 pb-4">
            <DialogTitle>{editing ? '编辑策略组' : '新增策略组'}</DialogTitle>
            <DialogDescription className="sr-only">保存后立即生效。</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto">
            <fieldset disabled={busy} className="grid min-w-0 grid-cols-1 items-start gap-5 px-5 py-5 sm:px-6 md:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] md:gap-6">
              <FieldSection title="基本信息" action={<SingBoxDocs page={`outbound/${value.type}`} />}>
                {option('type', groupTypes)}
                {option('tag')}
                {auto ? (
                  <>
                    {option('url')}
                    {option('interval')}
                    {option('tolerance')}
                    {option('idle_timeout')}
                  </>
                ) : option('default', defaultChoices(profile, state, section, value))}
                {option('interrupt_exist_connections')}
                {option('hidden')}
              </FieldSection>
              <div className="flex min-w-0 flex-col gap-5">
                <FieldSection title="成员">
                  <MemberList profile={profile} name="outbounds" items={value.outbounds} available={available}
                    error={errors.outbounds} onChange={(items) => change('outbounds', items)} />
                  <MemberList profile={profile} name="include_other_group" items={value.include_other_group} available={available.filter(isGroup)}
                    onChange={(items) => change('include_other_group', items)} />
                  {option('include_all_proxies')}
                  {option('policy_regex_filter')}
                </FieldSection>

                <FieldSection title="订阅">
                  {option('policy_path')}
                  {source && (
                    <>
                      {option('update_interval')}
                      {option('external_policy_name_prefix')}
                      {option('user_agent')}
                      {savedSource && (editing.last_update || editing.last_error) && (
                        <div className="py-2.5 text-xs leading-5 text-muted-foreground">
                          {editing.last_update && <p>上次更新 {ago(Number(editing.last_update))}</p>}
                          {editing.last_error && <p className="text-destructive">{String(editing.last_error)}</p>}
                        </div>
                      )}
                    </>
                  )}
                </FieldSection>
              </div>
            </fieldset>
          </div>
          {mutation.isError && <p role="alert" className="px-6 pb-3 text-sm text-destructive">{mutation.error.message}</p>}
          <DialogFooter className="flex-row items-center justify-end gap-2 border-t px-6 py-3.5">
            <DialogClose render={<Button disabled={busy} type="button" variant="outline" />}>取消</DialogClose>
            <Button type="submit" disabled={busy}>{busy && <Spinner />}保存</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
