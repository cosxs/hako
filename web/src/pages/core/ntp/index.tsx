import { revalidateLogic, useForm } from '@tanstack/react-form'
import { z } from 'zod'

import { DialFieldsRow } from '@/components/dial-fields'
import { FieldSection, OptionField, SaveButton, SingBoxDocs } from '@/components/fields'
import { useDraft, type DraftEvents } from '@/hooks/use-draft'
import { useSave } from '@/hooks/use-save'
import { dialErrors } from '@/lib/dial'
import { dialChoices } from '@/lib/dns-choices'
import { validMinutes } from '@/lib/duration'
import type { Profile } from '@/lib/profile'
import { invalid } from '@/pages/core/form'
import { ntpValues, saveNtp, type NtpValues } from '@/pages/core/ntp/config'

export function NtpTab({ profile: latest }: { profile: Profile }) {
  const draft = useDraft(latest)
  const profile = draft.source
  const values = ntpValues(profile)
  return <NtpForm key={profile.revision} draft={draft} profile={profile} values={values} />
}

function NtpForm({ draft, profile, values }: { draft: DraftEvents; profile: Profile; values: NtpValues }) {
  const save = useSave((next: NtpValues) => saveNtp(profile, next), '已保存 NTP 设置', undefined, { onSynced: draft.release })
  const form = useForm({
    listeners: { onChange: draft.onChange },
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
          interval: z.string().trim().refine((value) => !value || validMinutes(value), '请填写大于 0 的分钟数'),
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
          unit={name === 'interval' ? '分钟' : undefined}
          inputType={name === 'interval' ? 'number' : undefined}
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
      inert={save.isPending}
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
