import { useForm, useStore } from '@tanstack/react-form'

import { ChoiceSelect } from '@/components/choice-select'
import { FieldRow, FieldSection, SaveButton, SwitchRow } from '@/components/fields'
import type { Profile } from '@/lib/policy'
import { useSave } from '@/pages/core/form'
import { LOG_LEVELS, logValues, saveLog, type LogValues } from '@/pages/core/log/config'

export function LogTab({ profile }: { profile: Profile }) {
  const values = logValues(profile)
  return <LogForm key={profile.revision} profile={profile} values={values} />
}

function LogForm({ profile, values }: { profile: Profile; values: LogValues }) {
  const save = useSave((next: LogValues) => saveLog(profile, next), '已保存日志设置')
  const form = useForm({ defaultValues: values, onSubmit: ({ value }) => save.mutate(value) })
  const disabled = useStore(form.store, state => state.values.disabled)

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
          {!disabled && (
            <>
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
            </>
          )}
        </FieldSection>
      </div>
      <SaveButton pending={save.isPending} />
    </form>
  )
}
