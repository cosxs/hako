import { revalidateLogic, useForm, useStore } from '@tanstack/react-form'
import { z } from 'zod'

import { TagOptions } from '@/components/tag-options'
import { referenceTag } from '@/lib/outbound-reference'
import { ChoiceSelect } from '@/components/choice-select'
import { Field, FieldLabel } from '@/components/ui/field'
import { FieldSection, OptionField, SaveButton, SingBoxDocs } from '@/components/fields'
import { useDraft, type DraftEvents } from '@/hooks/use-draft'
import { useSave } from '@/hooks/use-save'
import { label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { controllerError, experimentalValues, saveExperimental, type ExperimentalValues } from '@/pages/core/experimental/config'
import { invalid, URL_PATTERN } from '@/pages/core/form'

export function ExperimentalTab({ profile: latest }: { profile: Profile }) {
  const draft = useDraft(latest)
  const profile = draft.source
  const values = experimentalValues(profile)
  return <ExperimentalForm key={profile.revision} draft={draft} profile={profile} values={values} />
}

function ExperimentalForm({ draft, profile, values }: { draft: DraftEvents; profile: Profile; values: ExperimentalValues }) {
  const save = useSave((next: ExperimentalValues) => saveExperimental(profile, next), '已保存实验性设置', undefined, { onSynced: draft.release })
  const outbounds = Object.fromEntries(
    profile.destinations
      .filter((section) => section.kind === 'endpoint' ? section.extra.enabled : !section.extra.hidden || section.value.type === 'direct')
      .map((section) => [label(section), label(section)]),
  )
  const form = useForm({
    listeners: { onChange: draft.onChange },
    defaultValues: values,
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z
        .object({
          controller: z.string(),
          secret: z.string(),
          uiPath: z.string(),
          uiUrl: z.string(),
          uiDetour: z.custom<ExperimentalValues['uiDetour']>(),
          origins: z.array(z.string()),
          privateNetwork: z.boolean(),
          cache: z.boolean(),
          cachePath: z.string(),
          cacheId: z.string(),
          storeFakeip: z.boolean(),
          storeDns: z.boolean(),
          bufferSize: z.string().trim(),
          flushInterval: z.string().trim(),
        })
        .superRefine((value, context) => {
          const error = controllerError(value.controller)
          if (error) context.addIssue({ code: 'custom', path: ['controller'], message: error })
          if (value.uiUrl.trim() && !URL_PATTERN.test(value.uiUrl.trim()))
            context.addIssue({ code: 'custom', path: ['uiUrl'], message: '请输入 HTTP 或 HTTPS 地址' })
          if (!value.cache) return
          if (value.bufferSize && !/^\d+(?: *[kmgtpe]b?| *b)?$/i.test(value.bufferSize))
            context.addIssue({ code: 'custom', path: ['bufferSize'], message: '请填写字节数或带单位的大小，如 1MB' })
          if (!/^(?:0|(?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|s|m|h|d))*)$/.test(value.flushInterval))
            context.addIssue({ code: 'custom', path: ['flushInterval'], message: '请填写带单位的时间，如 30s 或 5m' })
        }),
    },
    onSubmit: ({ value }) => save.mutate(value),
  })
  const cacheEnabled = useStore(form.store, state => state.values.cache)

  const option = (name: Exclude<keyof ExperimentalValues, 'uiDetour'>, key: string, placeholder?: string) => (
    <form.Field name={name}>
      {(field) => (
        <OptionField
          id={`experimental-${name}`}
          label={key}
          placeholder={placeholder}
          inputProps={name === 'controller' ? { required: true, autoComplete: 'off', spellCheck: false } : undefined}
          value={field.state.value}
          invalid={invalid(field.state.meta)}
          error={field.state.meta.errors[0]?.message}
          onChange={field.handleChange}
        />
      )}
    </form.Field>
  )

  return (
    <form
      inert={save.isPending}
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
          {option('controller', 'external_controller')}
          {option('uiPath', 'external_ui')}
          {option('uiUrl', 'external_ui_download_url')}
          <form.Field name="uiDetour">
            {field => (
              <Field>
                <FieldLabel htmlFor="experimental-uiDetour">external_ui_download_detour</FieldLabel>
                <ChoiceSelect id="experimental-uiDetour" items={outbounds} clearLabel="清空 external_ui_download_detour"
                  value={referenceTag(field.state.value)} onChange={field.handleChange} />
                <TagOptions endpoints={profile.endpointRefs} value={field.state.value} onChange={field.handleChange} />
              </Field>
            )}
          </form.Field>
          {option('secret', 'secret')}
          {option('origins', 'access_control_allow_origin')}
          {option('privateNetwork', 'access_control_allow_private_network')}
        </FieldSection>
        <FieldSection title="缓存文件" action={<SingBoxDocs page="experimental/cache-file" />}>
          {option('cache', 'enabled')}
          {cacheEnabled && (
            <>
              {option('cachePath', 'path', 'cache.db')}
              {option('cacheId', 'cache_id')}
              {option('storeFakeip', 'store_fakeip')}
              {option('storeDns', 'store_dns')}
              {option('bufferSize', 'buffer_size')}
              {option('flushInterval', 'flush_interval')}
            </>
          )}
        </FieldSection>
      </div>
      <SaveButton pending={save.isPending} />
    </form>
  )
}
