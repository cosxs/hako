import { useMemo, useState } from 'react'

import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { useSave } from '@/hooks/use-save'
import { copyName, groupContainers, subscriptionTags } from '@/lib/outbounds'
import { isGroup, label } from '@/lib/policy'
import type { OutboundEditorProps } from '@/pages/policy/dialogs'
import { defaultChoices, groupErrors, groupFields, groupTypes, memberDraft, prefixChange, prefixError, saveGroup, type GroupFields } from '@/pages/policy/groups/config'
import { MemberList } from '@/pages/policy/groups/member-list'
import { ago } from '@/pages/policy/groups/subscription'
import { useMemberChoices } from '@/pages/policy/groups/use-member-choices'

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

export function GroupDialog({ profile: initialProfile, state, section, copy, onOpenChange }: OutboundEditorProps) {
  const [profile] = useState(initialProfile)
  const editing = copy ? null : section
  const subscribed = useMemo(() => subscriptionTags(state, editing?.id), [state, editing?.id])
  const [value, setValue] = useState(() => groupFields(section, copy && section ? copyName(profile, label(section), subscribed) : section ? label(section) : ''))
  const [submitted, setSubmitted] = useState(false)
  const others = profile.outbounds.filter((other) => other.id !== editing?.id)
  const taken = others.map(label)
  const draft = memberDraft(value, section)
  const nodes = state?.nodes[draft.source] ?? []
  const preview = useMemberChoices(profile, draft, value.type)
  const duplicate = prefixError(value, nodes, taken, subscribed)
  const validation = groupErrors(value, taken, subscribed)
  if (duplicate) validation.external_policy_name_prefix = duplicate
  if (preview.data?.filter_error) validation.policy_regex_filter = preview.data.filter_error
  const errors = submitted ? validation : { external_policy_name_prefix: duplicate }
  const containers = groupContainers(profile, editing?.id ?? null)
  const available = others.filter((other) => other.extra.enabled && other.id !== 'global' && other.value.type !== 'shadowtls' && !containers.has(other))
  const source = value.policy_path.trim()
  const savedSource = !!editing && !!source && source === editing.extra.policy_path && value.user_agent.trim() === (editing.extra.user_agent || '') &&
    value.external_policy_name_prefix.trim() === (editing.extra.external_policy_name_prefix || '')
  const auto = value.type === 'urltest'

  const mutation = useSave(
    (draft: GroupFields) => saveGroup(profile, section, copy, draft),
    (draft) => (editing ? '已保存 ' : '已添加 ') + draft.tag.trim(),
    () => onOpenChange(false),
    { outbounds: true },
  )
  const busy = mutation.isPending
  function submit() {
    if (busy) return
    setSubmitted(true)
    const first = Object.keys(validation)[0]
    if (first) {
      requestAnimationFrame(() => {
        const input = document.getElementById(`group-${first}`)
        input?.focus({ preventScroll: true })
        input?.scrollIntoView({ block: 'nearest' })
      })
      return
    }
    mutation.mutate(value)
  }
  function change(name: keyof GroupFields, next: string | boolean | string[]) {
    setValue((current) => name === 'external_policy_name_prefix'
      ? prefixChange(current, String(next), nodes)
      : { ...current, [name]: next })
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
                ) : option('default', defaultChoices(preview.data?.choices ?? value.outbounds))}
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
                      {savedSource && editing.extra.last_update && (
                        <div className="py-2.5 text-xs leading-5 text-muted-foreground">
                          <p>上次更新 {ago(Number(editing.extra.last_update))}</p>
                        </div>
                      )}
                    </>
                  )}
                </FieldSection>
              </div>
            </fieldset>
          </div>
          {preview.error && <p role="alert" className="px-6 pb-3 text-sm text-destructive">{preview.error.message}</p>}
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
