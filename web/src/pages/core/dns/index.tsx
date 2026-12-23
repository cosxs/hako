import { revalidateLogic, useForm, useStore } from '@tanstack/react-form'
import { useState } from 'react'

import { FieldSection, OptionField, SaveButton, SingBoxDocs } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useSave } from '@/hooks/use-save'
import { STRATEGIES } from '@/lib/dns-choices'
import type { Profile } from '@/lib/policy'
import { dnsFinalChoices, dnsSchema, dnsValues, saveDns, type DnsValues } from '@/pages/core/dns/config'
import { DnsRules } from '@/pages/core/dns/rules'
import { DnsServers } from '@/pages/core/dns/servers'
import { invalid } from '@/pages/core/form'

const units: Partial<Record<keyof DnsValues, string>> = { optimistic_timeout: '小时', timeout: '秒' }

export function DnsTab({ profile }: { profile: Profile }) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  return (
    <div className="flex w-full max-w-[1120px] flex-col gap-6">
      <DnsServers key={'servers-' + profile.name} profile={profile} onSettings={() => setSettingsOpen(true)} />
      <DnsRules key={'rules-' + profile.name} profile={profile} />
      {settingsOpen && <DnsSettingsDialog key={profile.name} profile={profile} onClose={() => setSettingsOpen(false)} />}
    </div>
  )
}

function DnsSettingsDialog({ profile: initial, onClose }: { profile: Profile; onClose: () => void }) {
  const [profile] = useState(initial)
  const save = useSave((next: DnsValues) => saveDns(profile, next), '已保存 DNS 设置', onClose, { dns: true })
  const finals = dnsFinalChoices(profile)
  const form = useForm({
    defaultValues: dnsValues(profile),
    validationLogic: revalidateLogic(),
    validators: { onDynamic: dnsSchema(finals) },
    onSubmit: ({ value }) => save.mutate(value),
  })

  const optimistic = useStore(form.store, (state) => state.values.optimistic)
  const option = (name: keyof DnsValues, choices?: Record<string, string>) => (
    <form.Field name={name}>
      {(field) => (
        <OptionField
          id={`dns-${name}`}
          label={name === 'optimistic_timeout' ? 'optimistic.timeout' : name}
          width="w-full @min-[20rem]:w-3/5"
          choices={choices}
          unit={units[name]}
          inputType={units[name] ? 'number' : undefined}
          inputProps={name === 'final' && !Object.keys(finals).length ? { disabled: true } : undefined}
          clearLabel={name === 'strategy' ? '清空 strategy' : undefined}
          value={field.state.value}
          invalid={invalid(field.state.meta)}
          error={field.state.meta.errors[0]?.message}
          onChange={(next) => !Array.isArray(next) && field.handleChange(next)}
        />
      )}
    </form.Field>
  )

  return (
    <Dialog open onOpenChange={open => !open && !save.isPending && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[560px]">
        <form noValidate className="flex min-h-0 flex-col" onSubmit={event => { event.preventDefault(); form.handleSubmit() }}>
          <DialogHeader className="border-b px-6 pt-5 pb-3.5">
            <DialogTitle>DNS 设置</DialogTitle>
            <DialogDescription className="sr-only">编辑当前配置的 DNS 基础设置。</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto px-6 py-5">
            <FieldSection title="DNS" action={<SingBoxDocs page="dns" />}>
              {option('final', finals)}
              {option('strategy', STRATEGIES)}
              {option('optimistic')}
              {optimistic && option('optimistic_timeout')}
              {!optimistic && option('disable_cache')}
              {!optimistic && option('disable_expire')}
              {!optimistic && option('cache_capacity')}
              {option('timeout')}
              {option('reverse_mapping')}
              {option('client_subnet')}
            </FieldSection>
          </div>
          <DialogFooter className="flex-row justify-end border-t px-6 py-3.5">
            <DialogClose render={<Button type="button" variant="outline" disabled={save.isPending} />}>取消</DialogClose>
            <SaveButton pending={save.isPending} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
