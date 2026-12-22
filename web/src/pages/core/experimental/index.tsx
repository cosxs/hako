import { revalidateLogic, useForm } from '@tanstack/react-form'
import { z } from 'zod'

import { FieldSection, OptionField, SaveButton, SingBoxDocs } from '@/components/fields'
import { label, type Profile } from '@/lib/policy'
import { experimentalValues, saveExperimental, type ExperimentalValues } from '@/pages/core/experimental/config'
import { API_INPUT_WIDTH, invalid, URL_PATTERN, useSave } from '@/pages/core/form'

export function ExperimentalTab({ profile }: { profile: Profile }) {
  const values = experimentalValues(profile)
  return <ExperimentalForm key={profile.revision} profile={profile} values={values} />
}

function ExperimentalForm({ profile, values }: { profile: Profile; values: ExperimentalValues }) {
  const save = useSave((next: ExperimentalValues) => saveExperimental(profile, next), '已保存实验性设置')
  // the outbound the panel downloads through; none is the default outbound
  const outbounds: Record<string, string> = Object.fromEntries([
    ['', '默认出站'],
    ...profile.outbounds.filter((section) => !section.extra.hidden || section.value.type === 'direct').map((section) => [label(section), label(section)]),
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
