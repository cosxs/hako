import { revalidateLogic, useForm, useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { z } from 'zod'

import { ChoiceSelect } from '@/components/choice-select'
import { DialFieldsRow } from '@/components/client-fields'
import { ListenFields } from '@/components/listen-fields'
import { Skeleton } from '@/components/ui/skeleton'
import {
  dialChoices,
  experimentalQuery,
  LOG_LEVELS,
  logValues,
  ntpValues,
  saveExperimental,
  saveLog,
  saveNtp,
  saveService,
  sectionsOf,
  serviceValues,
  validDuration,
  type ExperimentalValues,
  type LogValues,
  type NtpValues,
  type ServiceValues,
} from '@/lib/core'
import { dialErrors, duration } from '@/lib/client-fields'
import { effectToast, untilApplied } from '@/lib/hako'
import { listenErrors } from '@/lib/listen'
import { label, type Profile } from '@/lib/policy'
import type { ConfigSection } from '@/lib/config'
import { OptionField, SaveButton, SingBoxDocs } from '@/pages/core/fields'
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
      return queryClient.invalidateQueries({ queryKey: ['hako'] })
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
  return <NtpForm key={JSON.stringify([profile.config, values])} profile={profile} values={values} />
}

function NtpForm({ profile, values }: { profile: Profile; values: NtpValues }) {
  const save = useSave((next: NtpValues) => saveNtp(profile, next), '已保存 NTP 设置')
  const form = useForm({
    defaultValues: values,
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z
        .object({
          enabled: z.boolean(),
          server: z.string(),
          server_port: z.string().trim().refine(
            (port) => !port || (/^\d+$/.test(port) && Number(port) > 0 && Number(port) <= 65535),
            '端口范围为 1–65535',
          ),
          interval: z.string().trim().refine((value) => !value || duration.test(value), '请填写带单位的时间，如 30m 或 1h'),
          dial: z.custom<NtpValues['dial']>().refine((dial) => dial && !Object.keys(dialErrors(dial)).length),
        })
        .superRefine((value, context) => {
          if (value.enabled && !value.server.trim()) context.addIssue({ code: 'custom', path: ['server'], message: '请填写 NTP 服务器地址' })
        }),
    },
    onSubmit: ({ value }) => save.mutate(value),
  })
  const option = (name: Exclude<keyof NtpValues, 'dial'>) => (
    <form.Field name={name}>
      {(field) => (
        <OptionField
          id={`ntp-${name}`}
          label={name}
          width="w-full @min-[18rem]:w-3/5"
          value={field.state.value}
          invalid={invalid(field.state.meta)}
          error={field.state.meta.errors[0]?.message}
          onChange={(next) => !Array.isArray(next) && field.handleChange(next)}
        />
      )}
    </form.Field>
  )

  return (
    <form
      noValidate
      className="flex w-full max-w-[1120px] flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        form.handleSubmit()
      }}
    >
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <FieldSection title="NTP" action={<SingBoxDocs page="ntp" />}>
          {option('enabled')}
          {option('server')}
          {option('server_port')}
          {option('interval')}
          <form.Field name="dial">
            {(field) => (
              <DialFieldsRow
                id="ntp-dial"
                {...dialChoices(profile)}
                value={field.state.value}
                invalid={invalid(field.state.meta)}
                onChange={field.handleChange}
              />
            )}
          </form.Field>
        </FieldSection>
      </div>
      <SaveButton pending={save.isPending} />
    </form>
  )
}

// Both APIs use the same long CORS keys. Stack controls below labels on narrow screens.
const API_INPUT_WIDTH = 'w-full @sm:w-2/3 @sm:max-w-[calc(100%-14.5rem)]'

// Edit one service in place. The generator still consumes every enabled service.
export function ApiTab({ profile }: { profile: Profile }) {
  const section = sectionsOf(profile, 'service')[0] ?? null
  const values = serviceValues(section)
  return <ApiForm key={JSON.stringify([profile.config, section?.['.name'], values])} profile={profile} section={section} values={values} />
}

function ApiForm({ profile, section, values }: { profile: Profile; section: ConfigSection | null; values: ServiceValues }) {
  const save = useSave((next: ServiceValues) => saveService(profile, section, next), '已保存 sing-box API 设置')
  const clients = Object.fromEntries([
    ['', '默认'],
    ...sectionsOf(profile, 'http_client').map((client) => [client['.name'], label(client)]),
  ])
  const form = useForm({
    defaultValues: values,
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        enabled: z.boolean(),
        listener: z.custom<ServiceValues['listener']>().refine((value) => !listenErrors(value)),
        secret: z.string(),
        origins: z.array(z.string()),
        privateNetwork: z.boolean(),
        dashboard: z.boolean(),
        dashboardPath: z.string(),
        dashboardUrl: z.string(),
        dashboardClient: z.string(),
        dashboardInterval: z.string(),
      }).superRefine((value, context) => {
        if (!value.dashboard) return
        const fail = (path: string, message: string) => context.addIssue({ code: 'custom', path: [path], message })
        if (value.dashboardUrl.trim() && !URL_PATTERN.test(value.dashboardUrl.trim())) fail('dashboardUrl', '请输入 HTTP 或 HTTPS 地址')
        if (value.dashboardPath.trim() && !value.dashboardPath.trim().startsWith('/')) fail('dashboardPath', '请输入绝对路径')
        if (!validDuration(value.dashboardInterval)) fail('dashboardInterval', '请输入有效的更新间隔')
      }),
    },
    onSubmit: ({ value }) => save.mutate(value),
  })
  const dashboard = useStore(form.store, (state) => state.values.dashboard)
  const option = (name: Exclude<keyof ServiceValues, 'listener'>, key: string) => (
    <form.Field name={name}>
      {(field) => (
        <OptionField
          id={`service-${name}`}
          width={API_INPUT_WIDTH}
          label={key}
          value={field.state.value}
          choices={name === 'dashboardClient' ? clients : undefined}
          unit={name === 'dashboardInterval' ? '小时' : undefined}
          invalid={invalid(field.state.meta)}
          error={field.state.meta.errors[0]?.message}
          onChange={field.handleChange}
        />
      )}
    </form.Field>
  )

  return (
    <form
      noValidate
      className="flex w-full max-w-[1120px] flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        form.handleSubmit()
      }}
    >
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          <FieldSection title="sing-box API" action={<SingBoxDocs page="service/api" />}>
            {option('enabled', 'enabled')}
            {option('secret', 'secret')}
            {option('origins', 'access_control_allow_origin')}
            {option('privateNetwork', 'access_control_allow_private_network')}
          </FieldSection>
          <FieldSection title="面板">
            {option('dashboard', 'enabled')}
            {dashboard && option('dashboardPath', 'path')}
            {dashboard && option('dashboardUrl', 'download_url')}
            {dashboard && option('dashboardClient', 'http_client')}
            {dashboard && option('dashboardInterval', 'update_interval')}
          </FieldSection>
        </div>
        <FieldSection title="监听" action={<SingBoxDocs page="shared/listen" />}>
          <form.Field name="listener">
            {(field) => (
              <ListenFields
                showUdpTimeout
                inputWidth={API_INPUT_WIDTH}
                value={field.state.value}
                onChange={field.handleChange}
                errors={invalid(field.state.meta) ? listenErrors(field.state.value) : undefined}
              />
            )}
          </form.Field>
        </FieldSection>
      </div>
      <SaveButton pending={save.isPending} />
    </form>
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
      {(field) => (
        <OptionField
          id={`experimental-${name}`}
          label={key}
          width={width}
          placeholder={placeholder}
          choices={name === 'uiDetour' ? outbounds : undefined}
          value={field.state.value}
          invalid={invalid(field.state.meta)}
          error={field.state.meta.errors[0]?.message}
          onChange={field.handleChange}
        />
      )}
    </form.Field>
  )

  const clashField = (name: keyof ExperimentalValues, key: string) => option(name, key, API_INPUT_WIDTH)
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
        <FieldSection title="Clash API" action={<SingBoxDocs page="experimental/clash-api" />}>
          {clashField('controller', 'external_controller')}
          {clashField('uiPath', 'external_ui')}
          {clashField('uiUrl', 'external_ui_download_url')}
          {clashField('uiDetour', 'external_ui_download_detour')}
          {clashField('secret', 'secret')}
          {clashField('origins', 'access_control_allow_origin')}
          {clashField('privateNetwork', 'access_control_allow_private_network')}
        </FieldSection>
        <FieldSection title="缓存文件" action={<SingBoxDocs page="experimental/cache-file" />}>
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
