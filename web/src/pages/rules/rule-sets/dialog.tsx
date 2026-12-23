import { revalidateLogic, useForm, useStore } from '@tanstack/react-form'
import { useState } from 'react'

import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { NativeRuleList } from '@/components/rules/rule-matches'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { useSave } from '@/hooks/use-save'
import { headlessMatches, headlessRulesError } from '@/pages/rules/rule-sets/headless'
import type { Profile } from '@/lib/profile'
import { routeHttpClientChoices } from '@/pages/rules/choices'
import {
  RULE_SET_FORMATS,
  ruleSetSchema,
  ruleSetValues,
  saveRuleSet,
  type RuleSetValues,
  type SetItem,
} from '@/pages/rules/rule-sets/config'

const types = { remote: 'remote', local: 'local', inline: 'inline' }
const width = 'w-full @min-[20rem]:w-[calc(100%-10rem)]'

export function RuleSetDialog({ profile: initialProfile, section, onOpenChange }: { profile: Profile; section: SetItem | null; onOpenChange: (open: boolean) => void }) {
  const [profile] = useState(initialProfile)
  const clients = routeHttpClientChoices(profile)

  const mutation = useSave(
    (values: RuleSetValues) => saveRuleSet(profile, section, values),
    section ? '已保存规则集' : '已添加规则集',
    () => onOpenChange(false),
  )

  const form = useForm({
    defaultValues: ruleSetValues(section),
    validationLogic: revalidateLogic(),
    validators: { onDynamic: ruleSetSchema(profile, section) },
    onSubmit: ({ value }) => mutation.mutate(value),
  })

  const type = useStore(form.store, (state) => state.values.type)
  const invalid = (meta: { isTouched: boolean; isValid: boolean }) => meta.isTouched && !meta.isValid

  const option = (name: Exclude<keyof RuleSetValues, 'rules'>, choices?: Record<string, string>) => (
    <form.Field key={name} name={name}>
      {(field) => (
        <OptionField id={`rule-set-${name}`} label={name} width={width} choices={choices}
          value={name === 'http_client' ? field.state.value || clients.inherited : field.state.value}
          clearLabel={name === 'http_client' && field.state.value ? '清空 http_client' : undefined}
          unit={name === 'update_interval' ? '小时' : undefined}
          inputType={name === 'update_interval' ? 'number' : undefined}
          invalid={invalid(field.state.meta)} error={field.state.meta.errors[0]?.message}
          onChange={(next) => field.handleChange(String(next))} />
      )}
    </form.Field>
  )

  return (
    <Dialog open onOpenChange={onOpenChange}>
      {/* framed as the rule dialogs, of one column: the fields scroll
          between the title and the buttons */}
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault()
            form.handleSubmit()
          }}
        >
          <DialogHeader className="border-b px-6 pt-5 pb-3.5">
            <DialogTitle>{section ? '编辑规则集' : '新增规则集'}</DialogTitle>
            <DialogDescription className="sr-only">保存后由后台检查并应用。</DialogDescription>
          </DialogHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-5">
            <FieldSection title="规则集" action={<SingBoxDocs page="rule-set" />}>
              {option('type', types)}
              {option('tag')}
              {type !== 'inline' && option('format', RULE_SET_FORMATS)}
              {type === 'local' && option('path')}
              {type === 'remote' && (
                <>
                  {option('url')}
                  {option('initial_path')}
                  {option('http_client', clients.items)}
                  {option('update_interval')}
                </>
              )}
            </FieldSection>
            {type === 'inline' && (
              <form.Field name="rules">
                {(field) => {
                  const rules = field.state.value
                  const error = !rules ? headlessRulesError(rules) : invalid(field.state.meta) && field.state.meta.errors[0]?.message
                  return (
                    <>
                      {rules && <NativeRuleList headless profile={profile} matches={headlessMatches}
                        value={rules} onChange={field.handleChange} invalid={!!error} />}
                      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    </>
                  )
                }}
              </form.Field>
            )}
          </div>

          <DialogFooter className="border-t px-6 py-3.5">
            <DialogClose render={<Button type="button" variant="outline" />}>取消</DialogClose>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending && <Spinner />}
              保存
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
