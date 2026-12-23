import { useForm, useStore } from '@tanstack/react-form'

import { FieldSection, OptionField, SaveButton } from '@/components/fields'
import { useDraft, type DraftEvents } from '@/hooks/use-draft'
import { useSave } from '@/hooks/use-save'
import type { Profile } from '@/lib/profile'
import { LOG_LEVELS, logValues, saveLog, type LogValues } from '@/pages/core/log/config'

const levels = Object.fromEntries(LOG_LEVELS.map(level => [level, level]))

export function LogTab({ profile: latest }: { profile: Profile }) {
  const draft = useDraft(latest)
  const profile = draft.source
  const values = logValues(profile)
  return <LogForm key={profile.revision} draft={draft} profile={profile} values={values} />
}

function LogForm({ draft, profile, values }: { draft: DraftEvents; profile: Profile; values: LogValues }) {
  const save = useSave((next: LogValues) => saveLog(profile, next), '已保存日志设置', undefined, { onSynced: draft.release })
  const form = useForm({
    listeners: { onChange: draft.onChange },
    defaultValues: values,
    onSubmit: ({ value }) => save.mutate(value),
  })
  const disabled = useStore(form.store, state => state.values.disabled)
  const option = (name: keyof LogValues) => (
    <form.Field name={name}>
      {field => (
        <OptionField
          id={`log-${name}`}
          label={name}
          value={field.state.value}
          choices={name === 'level' ? levels : undefined}
          width="w-2/3"
          invalid={false}
          onChange={next => !Array.isArray(next) && field.handleChange(next)}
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
        <FieldSection title="日志">
          {option('disabled')}
          {!disabled && (
            <>
              {option('level')}
              {option('timestamp')}
            </>
          )}
        </FieldSection>
      </div>
      <SaveButton pending={save.isPending} />
    </form>
  )
}
