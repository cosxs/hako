import { useMemo, useState } from 'react'

import { referenceKey, referenceLabel } from '@/lib/outbound-reference'
import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { useSave } from '@/hooks/use-save'
import { copyName, groupContainers, subscriptionTags } from '@/lib/outbounds'
import { activeOutbound, isGroup, label } from '@/lib/policy'
import type { OutboundEditorProps } from '@/pages/policy/dialogs'
import { defaultChoices, groupErrors, groupFields, groupTypes, memberDraft, prefixChange, prefixError, saveGroup, type GroupFieldKey, type GroupFields } from '@/pages/policy/groups/config'
import { MemberList } from '@/pages/policy/groups/member-list'
import { ago } from '@/pages/policy/groups/subscription'
import { useMemberChoices } from '@/pages/policy/groups/use-member-choices'

const units: Partial<Record<GroupFieldKey, string>> = {
  interval: '分钟', idle_timeout: '分钟', tolerance: '毫秒', update_interval: '小时',
}

const fieldWidth = 'w-full @min-[20rem]:w-[calc(100%-7rem)]'
const sourceWidth = 'w-full @min-[22rem]:w-[calc(100%-14.25rem)]'
const widths: Partial<Record<GroupFieldKey, string>> = {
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
  const others = profile.destinations.filter(other => other.id !== editing?.id &&
    !(editing && other.kind === 'endpoint' && other.subscriptionId === editing.id))
  const taken = others.map(label)
  const draft = memberDraft(value, section)
  const preview = useMemberChoices(profile, draft, value.type)
  const nodes = state?.nodes[draft.source] ?? preview.data?.cached ?? []
  const duplicate = prefixError(value, nodes, taken, subscribed)
  const validation = groupErrors(value, taken, subscribed)
  if (duplicate) validation.external_policy_name_prefix = duplicate
  if (preview.data?.filter_error) validation.policy_regex_filter = preview.data.filter_error
  const errors = submitted ? validation : { external_policy_name_prefix: duplicate }
  const containers = groupContainers(profile, editing?.id ?? null)
  const available = others.filter((other) => activeOutbound(other, state) && other.id !== 'global' && other.value.type !== 'shadowtls' && !containers.has(other.id))
  const { members, subscription } = value
  const choices = preview.data?.choices ?? value.outbounds
  const defaults: Record<string, string> = defaultChoices(choices)
  const inputs = { ...value, ...members, ...subscription, default: referenceKey(value.default) }
  // Retain the stored selection for resume without offering a paused node.
  if (!Object.hasOwn(defaults, inputs.default)) {
    if (!subscription.enabled && subscription.policy_path) inputs.default = ''
    else defaults[inputs.default] = referenceLabel(value.default)
  }
  const saved = editing?.extra.subscription
  const savedSource = saved && subscription.policy_path.trim() === saved.policy_path &&
    subscription.user_agent.trim() === saved.user_agent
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
  function change(name: GroupFieldKey, next: string | boolean | string[]) {
    setValue(current => {
      if (name === 'default') return { ...current, default: choices.find(ref => referenceKey(ref) === next) ?? '' }
      if (name === 'external_policy_name_prefix') return prefixChange(current, String(next), nodes)
      if (name in current.subscription) return { ...current, subscription: { ...current.subscription, [name]: next } }
      if (name in current.members) return { ...current, members: { ...current.members, [name]: next } }
      return { ...current, [name]: next }
    })
    if (mutation.isError) mutation.reset()
  }

  const option = (name: Exclude<GroupFieldKey, 'outbounds'>, choices?: Record<string, string>) => (
    <OptionField key={name} id={`group-${name}`} label={name} value={inputs[name]} choices={choices}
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
            <DialogDescription className="sr-only">保存后由后台检查并应用。</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto">
            <fieldset disabled={busy} className="grid min-w-0 grid-cols-1 items-start gap-5 px-5 py-5 sm:px-6 md:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] md:gap-6">
              <div className="flex min-w-0 flex-col gap-5">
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
                  ) : option('default', defaults)}
                  {option('interrupt_exist_connections')}
                  {option('hidden')}
                </FieldSection>
                <FieldSection title="订阅" action={
                  <Switch id="group-subscription-enabled" aria-label="启用订阅" checked={subscription.enabled}
                    onCheckedChange={enabled => change('enabled', enabled)} />
                }>
                  {subscription.enabled && (
                    <>
                      {option('policy_path')}
                      {option('update_interval')}
                      {option('external_policy_name_prefix')}
                      {option('user_agent')}
                      {savedSource && Number(editing?.extra.last_update) > 0 && (
                        <p className="py-2.5 text-xs leading-5 text-muted-foreground">上次更新 {ago(Number(editing?.extra.last_update))}</p>
                      )}
                    </>
                  )}
                </FieldSection>
              </div>
              <FieldSection title="成员">
                <MemberList profile={profile} name="outbounds" items={value.outbounds} available={available}
                  error={errors.outbounds} onChange={(outbounds, index) => {
                    const selected = referenceKey(value.default)
                    let member = value.default
                    if (index != null && referenceKey(value.outbounds[index]) === selected) member = outbounds[index]
                    else if (value.outbounds.some(v => referenceKey(v) === selected) && !outbounds.some(v => referenceKey(v) === selected)) member = ''
                    setValue({ ...value, outbounds, default: member })
                  }} />
                <MemberList profile={profile} name="include_other_group" items={members.include_other_group} available={available.filter(isGroup)}
                  onChange={(items) => change('include_other_group', items.map(referenceKey))} />
                {option('include_all_proxies')}
                {option('policy_regex_filter')}
              </FieldSection>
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
