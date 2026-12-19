import { revalidateLogic, useForm } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLinkIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'

import { ListInput } from '@/components/list-input'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import {
  experimentalQuery,
  LOG_LEVELS,
  logValues,
  ntpValues,
  saveExperimental,
  saveLog,
  saveNtp,
  validDuration,
  validJsonObject,
  type ExperimentalValues,
  type LogValues,
  type NtpValues,
} from '@/lib/core'
import { effectToast, untilApplied } from '@/lib/hako'
import { label, type Profile } from '@/lib/policy'
import { cn } from '@/lib/utils'
import { ChoiceSelect, JsonFieldsDialog, SaveButton, TextInput, UnitInput } from '@/pages/core/fields'
import { FieldRow, FieldSection, SwitchRow } from '@/pages/rules/form'

const URL_PATTERN = /^https?:\/\/\S+$/

function invalid(meta: { isTouched: boolean; isValid: boolean }) {
  return meta.isTouched && !meta.isValid
}

// a save of a tab, applied and waited for; the forms read their values
// again once the profile is
function useSave<T>(save: (values: T) => Promise<void>, done: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (values: T) => untilApplied(() => save(values)),
    onSuccess: ({ effect }) => {
      effectToast(done, effect)
      queryClient.invalidateQueries({ queryKey: ['hako'] })
    },
    onError: (error: Error) => toast.error(`保存失败：${error.message}`),
  })
}

export function LogTab({ profile }: { profile: Profile }) {
  const values = logValues(profile)
  return <LogForm key={JSON.stringify(values)} profile={profile} values={values} />
}

function LogForm({ profile, values }: { profile: Profile; values: LogValues }) {
  const save = useSave((next: LogValues) => saveLog(profile, next), '已保存日志设置')
  const form = useForm({ defaultValues: values, onSubmit: ({ value }) => save.mutate(value) })

  return (
    <form
      noValidate
      className="flex w-full max-w-[1120px] flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        form.handleSubmit()
      }}
    >
      {/* cards side by side, one alone takes half the width */}
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <FieldSection title="日志">
          <form.Field name="disabled">
            {(field) => <SwitchRow id="log-disabled" label="关闭日志" checked={field.state.value} onCheckedChange={field.handleChange} />}
          </form.Field>
          <form.Field name="level">
            {(field) => (
              <FieldRow label="级别" htmlFor="log-level" wide>
                <ChoiceSelect
                  id="log-level"
                  mono
                  items={Object.fromEntries(LOG_LEVELS.map((level) => [level, level]))}
                  value={field.state.value}
                  onChange={field.handleChange}
                />
              </FieldRow>
            )}
          </form.Field>
          <form.Field name="timestamp">
            {(field) => <SwitchRow id="log-timestamp" label="时间戳" checked={field.state.value} onCheckedChange={field.handleChange} />}
          </form.Field>
        </FieldSection>
      </div>
      <SaveButton pending={save.isPending} />
    </form>
  )
}

export function NtpTab({ profile }: { profile: Profile }) {
  const values = ntpValues(profile)
  return <NtpForm key={JSON.stringify(values)} profile={profile} values={values} />
}

function NtpForm({ profile, values }: { profile: Profile; values: NtpValues }) {
  const [dialOpen, setDialOpen] = useState(false)
  const save = useSave((next: NtpValues) => saveNtp(profile, next), '已保存 NTP 设置')
  const form = useForm({
    defaultValues: values,
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z
        .object({ enabled: z.boolean(), server: z.string(), port: z.string(), interval: z.string(), dialFields: z.string() })
        .superRefine((value, context) => {
          const fail = (path: string) => context.addIssue({ code: 'custom', path: [path], message: '' })
          if (value.enabled && !value.server.trim()) fail('server')
          if (value.port.trim() && !(/^\d+$/.test(value.port.trim()) && Number(value.port) > 0 && Number(value.port) < 65536)) fail('port')
          if (!validDuration(value.interval)) fail('interval')
          if (!validJsonObject(value.dialFields)) fail('dialFields')
        }),
    },
    onSubmit: ({ value }) => save.mutate(value),
  })

  return (
    <form
      noValidate
      className="flex w-full max-w-[1120px] flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        form.handleSubmit()
      }}
    >
      {/* cards side by side, one alone takes half the width */}
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <FieldSection title="NTP">
          <form.Field name="enabled">
            {(field) => <SwitchRow id="ntp-enabled" label="启用" checked={field.state.value} onCheckedChange={field.handleChange} />}
          </form.Field>
          <form.Field name="server">
            {(field) => (
              <FieldRow label="服务器" htmlFor="ntp-server" wide>
                <TextInput id="ntp-server" mono value={field.state.value} invalid={invalid(field.state.meta)} onChange={field.handleChange} />
              </FieldRow>
            )}
          </form.Field>
          <form.Field name="port">
            {(field) => (
              <FieldRow label="端口" htmlFor="ntp-port" wide>
                <TextInput id="ntp-port" value={field.state.value} invalid={invalid(field.state.meta)} onChange={field.handleChange} />
              </FieldRow>
            )}
          </form.Field>
          <form.Field name="interval">
            {(field) => (
              <FieldRow label="同步间隔" htmlFor="ntp-interval" wide>
                <UnitInput id="ntp-interval" unit="分钟" value={field.state.value} invalid={invalid(field.state.meta)} onChange={field.handleChange} />
              </FieldRow>
            )}
          </form.Field>
          <form.Field name="dialFields">
            {(field) => (
              <FieldRow label="拨号字段" htmlFor="ntp-dial" wide>
                <div className="flex justify-end">
                  <Button id="ntp-dial" type="button" variant="outline" size="sm" className="bg-background" onClick={() => setDialOpen(true)}>
                    配置…
                  </Button>
                </div>
                {dialOpen && <JsonFieldsDialog title="拨号字段" value={field.state.value} onDone={field.handleChange} onOpenChange={setDialOpen} />}
              </FieldRow>
            )}
          </form.Field>
        </FieldSection>
      </div>
      <SaveButton pending={save.isPending} />
    </form>
  )
}

function ExperimentalDocs({ page }: { page: 'clash-api' | 'cache-file' }) {
  return (
    <a
      href={`https://sing-box.sagernet.org/zh-Hans/docs/configuration/experimental/${page}/`}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary hover:underline"
    >
      官方文档 <ExternalLinkIcon className="size-3" aria-hidden="true" />
    </a>
  )
}

export function ExperimentalTab({ profile }: { profile: Profile | undefined }) {
  const result = useQuery(experimentalQuery)
  if (!result.data || !profile)
    return (
      <div className="flex w-full max-w-[1120px] flex-col gap-6">
        <Skeleton className="h-60 w-full rounded-lg" />
      </div>
    )
  return <ExperimentalForm key={JSON.stringify(result.data)} profile={profile} values={result.data} />
}

function ExperimentalForm({ profile, values }: { profile: Profile; values: ExperimentalValues }) {
  const save = useSave(saveExperimental, '已保存实验性设置')
  // the outbound the panel downloads through; none is the default outbound
  const outbounds: Record<string, string> = Object.fromEntries([
    ['', '默认出站'],
    ...profile.outbounds.filter((section) => section.hidden !== '1' || section.type === 'direct').map((section) => [section['.name'], label(section)]),
  ])
  const form = useForm({
    defaultValues: values,
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z
        .object({
          controller: z.string(),
          secret: z.string(),
          uiPath: z.string(),
          uiUrl: z.string(),
          uiDetour: z.string(),
          origins: z.array(z.string()),
          privateNetwork: z.boolean(),
          cache: z.boolean(),
          cachePath: z.string(),
          cacheId: z.string(),
          storeFakeip: z.boolean(),
          storeDns: z.boolean(),
          bufferSize: z.string().trim().regex(/^(?:\d+(?: *[kmgtpe]b?| *b)?)?$/i, '请填写字节数或带单位的大小，如 1MB'),
          flushInterval: z.string().trim().regex(/^(?:0|(?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|s|m|h|d))*)$/, '请填写带单位的时间，如 30s 或 5m'),
        })
        .superRefine((value, context) => {
          const fail = (path: string) => context.addIssue({ code: 'custom', path: [path], message: '' })
          if (value.controller.trim() && !/^(\[[0-9a-fA-F:.]+\]|[0-9.]+|[\w.-]+):\d{1,5}$/.test(value.controller.trim())) fail('controller')
          if (value.uiUrl.trim() && !URL_PATTERN.test(value.uiUrl.trim())) fail('uiUrl')
        }),
    },
    onSubmit: ({ value }) => save.mutate(value),
  })

  const option = (name: keyof ExperimentalValues, key: string, width: string, placeholder?: string) => (
    <form.Field name={name}>
      {(field) => {
        const id = `experimental-${name}`
        const { value, meta } = field.state
        const error = invalid(meta) && meta.errors[0]?.message
        return (
          <Field orientation="horizontal" className="@container flex-wrap justify-between gap-x-3 gap-y-1.5 py-2.5">
            <FieldLabel
              htmlFor={id}
              className={cn('min-w-0 font-mono text-[13px] [overflow-wrap:anywhere]', name === 'origins' && '@sm:h-9 @sm:self-start')}
            >
              {key}
            </FieldLabel>
            {typeof value === 'boolean' ? (
              <Switch id={id} checked={value} onCheckedChange={field.handleChange} />
            ) : (
              <div className={width}>
                {Array.isArray(value) ? (
                  <ListInput id={id} itemLabel="来源" value={value} onChange={field.handleChange} />
                ) : name === 'uiDetour' ? (
                  <ChoiceSelect id={id} items={outbounds} value={value} onChange={field.handleChange} />
                ) : (
                  <TextInput
                    id={id}
                    type={name === 'secret' ? 'password' : 'text'}
                    mono={name !== 'secret'}
                    describedBy={error ? `${id}-error` : undefined}
                    placeholder={placeholder}
                    value={value}
                    invalid={invalid(meta)}
                    onChange={field.handleChange}
                  />
                )}
                {error && <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
              </div>
            )}
          </Field>
        )
      }}
    </form.Field>
  )

  // Reserve space for long Clash API labels. Stack both groups on narrow screens.
  const clashField = (name: keyof ExperimentalValues, key: string) =>
    option(name, key, 'w-full @sm:w-2/3 @sm:max-w-[calc(100%-14.5rem)]')
  const cacheField = (name: keyof ExperimentalValues, key: string, placeholder?: string) =>
    option(name, key, 'w-full @sm:w-2/3', placeholder)

  return (
    <form
      noValidate
      className="flex w-full max-w-[1120px] flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        form.handleSubmit()
      }}
    >
      {/* cards side by side, one alone takes half the width */}
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <FieldSection title="Clash API" action={<ExperimentalDocs page="clash-api" />}>
          {clashField('controller', 'external_controller')}
          {clashField('uiPath', 'external_ui')}
          {clashField('uiUrl', 'external_ui_download_url')}
          {clashField('uiDetour', 'external_ui_download_detour')}
          {clashField('secret', 'secret')}
          {clashField('origins', 'access_control_allow_origin')}
          {clashField('privateNetwork', 'access_control_allow_private_network')}
        </FieldSection>
        <FieldSection title="缓存文件" action={<ExperimentalDocs page="cache-file" />}>
          {cacheField('cache', 'enabled')}
          {cacheField('cachePath', 'path', 'cache.db')}
          {cacheField('cacheId', 'cache_id')}
          {cacheField('storeFakeip', 'store_fakeip')}
          {cacheField('storeDns', 'store_dns')}
          {cacheField('bufferSize', 'buffer_size')}
          {cacheField('flushInterval', 'flush_interval')}
        </FieldSection>
      </div>
      <SaveButton pending={save.isPending} />
    </form>
  )
}
