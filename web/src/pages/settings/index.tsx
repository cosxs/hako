import { revalidateLogic, useForm, useStore } from '@tanstack/react-form'
import { useQuery } from '@tanstack/react-query'
import { PlusIcon, XIcon } from 'lucide-react'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'

import { FieldRow, FieldSection, SwitchRow } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/components/ui/input-group'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { routerOptionsQuery, saveSettings, settingsView, type Settings, type SettingsView } from '@/api/settings'
import { deviceQuery, settingsQuery } from '@/api/config'
import { useDraft, type DraftEvents } from '@/hooks/use-draft'
import { useSave } from '@/hooks/use-save'
import { SingBoxSection } from '@/pages/settings/sing-box'

const URL_PATTERN = /^https:\/\/[^/\s?#]+\S*$/

// Hako settings shared by all profiles.
export function SettingsPage() {
  const settingsResult = useQuery(settingsQuery)
  const device = useQuery(deviceQuery)
  const draft = useDraft(settingsResult.data && device.data ? settingsView(settingsResult.data, device.data) : undefined)
  const error = settingsResult.error?.message ?? device.error?.message

  useEffect(() => {
    if (error) toast.error(`读取设置失败：${error}`, { id: 'settings-error' })
  }, [error])

  return (
    <div className="flex w-full max-w-[720px] flex-col gap-6">
      <SingBoxSection />
      {/* a form of the settings read, again once they are saved */}
      {draft.source ? (
        <SettingsForm key={draft.source.base.revision} draft={draft} settings={draft.source} />
      ) : (
        <Skeleton className="h-28 w-full rounded-lg" />
      )}
    </div>
  )
}

function BypassPicker({ id, kind, options, value, onChange }: {
  id: string
  kind: string
  options: Record<string, string>
  value: string[]
  onChange: (next: string[]) => void
}) {
  const available = Object.keys(options).filter((name) => !value.includes(name)).sort()
  return (
    <FieldRow label={`绕过${kind}`} htmlFor={id} wide>
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {value.map((name) => (
          <Button
            key={name}
            type="button"
            variant="outline"
            size="sm"
            className="max-w-full bg-background font-mono text-[13px]"
            title={options[name] ?? '当前不可用'}
            aria-label={`移除绕过${kind} ${name}`}
            onClick={() => onChange(value.filter((item) => item !== name))}
          >
            <span className="truncate">{name}</span>
            <XIcon className="size-3.5 text-muted-foreground" />
          </Button>
        ))}
        <Select
          items={options}
          value={null}
          disabled={!available.length}
          onValueChange={(name) => {
            if (name && available.includes(name)) onChange([...value, name])
          }}
        >
          <SelectTrigger id={id} size="sm" aria-label={`添加${kind}`} className="bg-background text-[13px]">
            <PlusIcon className="size-3.5" /> 添加{kind}
          </SelectTrigger>
          <SelectContent className="max-h-64 min-w-48" align="end" alignItemWithTrigger={false}>
            {available.map((name) => (
              <SelectItem key={name} value={name} className="font-mono text-[13px]">
                {options[name]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </FieldRow>
  )
}

function SettingsForm({ settings: { routerExcluded, base, ...settings }, draft }: { settings: SettingsView; draft: DraftEvents }) {
  const save = useSave((values: Settings) => saveSettings(values, settings, base), '已保存设置', undefined, { onSynced: draft.release })
  const { data: options, error: optionsError } = useQuery(routerOptionsQuery)
  const accounts = (ids: Record<string, number> = {}) =>
    Object.fromEntries(Object.entries(ids).map(([name, id]) => [name, `${name} (${id})`]))
  const schema = z.object({
    routerProxy: z.boolean(),
    routerDns: z.boolean(),
    bypassUsers: z.array(z.string()),
    bypassGroups: z.array(z.string()),
    bypassServices: z.array(z.string()),
    testUrl: z.string().refine((value) => !value.trim() || (URL_PATTERN.test(value.trim()) && URL.canParse(value.trim()))),
    testTimeout: z.string().refine((value) => /^(\d*|(\d+(ms|s|m))+)$/.test(value.trim())),
  })

  const form = useForm({
    defaultValues: settings,
    listeners: { onChange: draft.onChange },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => save.mutate(value),
  })

  const routerProxy = useStore(form.store, (state) => state.values.routerProxy)
  const routerDns = useStore(form.store, (state) => state.values.routerDns)
  const bypass = (name: 'bypassUsers' | 'bypassGroups' | 'bypassServices', kind: string, choices: Record<string, string>) => (
    <form.Field name={name}>
      {(field) => (
        <BypassPicker id={`settings-${name}`} kind={kind} options={choices} value={field.state.value} onChange={field.handleChange} />
      )}
    </form.Field>
  )
  const invalid = (meta: { isTouched: boolean; isValid: boolean }) => meta.isTouched && !meta.isValid

  return (
    <form
      inert={save.isPending}
      noValidate
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        form.handleSubmit()
      }}
    >
      <FieldSection title="路由器自身">
        <form.Field name="routerProxy">
          {(field) => <SwitchRow id="settings-router-proxy" label="接管流量" disabled={routerExcluded} checked={!routerExcluded && field.state.value} onCheckedChange={field.handleChange} />}
        </form.Field>
        <form.Field name="routerDns">
          {(field) => <SwitchRow id="settings-router-dns" label="接管 DNS" disabled={routerExcluded} checked={!routerExcluded && field.state.value} onCheckedChange={field.handleChange} />}
        </form.Field>
        {routerExcluded && (
          <p className="py-2.5 text-xs text-muted-foreground">当前 TUN 未接管本机流量。恢复接管后将沿用原设置。</p>
        )}
        {bypass('bypassUsers', '用户', accounts(options?.users))}
        {bypass('bypassGroups', '用户组', accounts(options?.groups))}
        {bypass('bypassServices', '服务', Object.fromEntries((options?.services ?? []).map((name) => [name, name])))}
        {optionsError && <p role="alert" className="py-2.5 text-xs text-destructive">无法读取路由器的用户、用户组和服务列表。</p>}
        {options && !options.services.length && <p className="py-2.5 text-xs text-muted-foreground">当前系统没有可用的 cgroup v2 服务。</p>}
        {!routerExcluded && !routerProxy && routerDns && (
          <p className="py-2.5 text-xs text-muted-foreground">仅接管本机 DNS 时，返回 FakeIP 的域名可能无法从路由器访问。</p>
        )}
      </FieldSection>
      <FieldSection title="测速">
        <form.Field name="testUrl">
          {(field) => (
            <FieldRow label="测速地址" htmlFor="settings-test-url" wide>
              <Input
                id="settings-test-url"
                title="测速地址必须使用 HTTPS"
                value={field.state.value}
                aria-invalid={invalid(field.state.meta)}
                className="bg-background font-mono text-[13px]"
                onChange={(event) => field.handleChange(event.target.value)}
              />
            </FieldRow>
          )}
        </form.Field>
        <form.Field name="testTimeout">
          {(field) => (
            <FieldRow label="测速超时" htmlFor="settings-test-timeout" wide>
              <InputGroup className="bg-background">
                <InputGroupInput
                  id="settings-test-timeout"
                  value={field.state.value}
                  aria-invalid={invalid(field.state.meta)}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupText>秒</InputGroupText>
                </InputGroupAddon>
              </InputGroup>
            </FieldRow>
          )}
        </form.Field>
      </FieldSection>

      <div className="flex justify-end">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && <Spinner />}
          保存
        </Button>
      </div>
    </form>
  )
}
