import { revalidateLogic, useForm, useStore } from '@tanstack/react-form'
import { useState } from 'react'

import { DialFields } from '@/components/dial-fields'
import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { TlsFields } from '@/components/tls'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useSave } from '@/hooks/use-save'
import type { Item } from '@/lib/config'
import { dialChoices, DNS_TYPES } from '@/lib/dns-choices'
import { endpointChoices } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { cn } from '@/lib/utils'
import {
  defaultDnsPort,
  dnsServerErrors,
  dnsServerTabs,
  dnsTabs,
  dnsServerValues,
  dnsTlsGroups,
  HTTPS_DNS_TYPES,
  saveDnsServer,
  type DnsServerTab,
  type DnsServerValues,
} from '@/pages/core/dns/servers/config'

export function DnsServerDialog({ profile: initialProfile, section, onOpenChange }: { profile: Profile; section: Item<'dns_server'> | null; onOpenChange: (open: boolean) => void }) {
  const [profile] = useState(initialProfile)
  const [tab, setTab] = useState<DnsServerTab>('basic')

  const mutation = useSave(
    (values: DnsServerValues) => saveDnsServer(profile, section, values),
    section ? '已保存 DNS 服务器' : '已添加 DNS 服务器',
    () => onOpenChange(false),
  )

  const form = useForm({
    defaultValues: dnsServerValues(section),
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: ({ value }) => {
        const validation = dnsServerErrors(profile, section, value)
        return validation.first ? validation.errors : undefined
      },
    },
    onSubmitInvalid: ({ value }) => setTab(dnsServerErrors(profile, section, value).first ?? 'basic'),
    onSubmit: ({ value }) => mutation.mutate(value),
  })

  const errors = useStore(form.store, state => state.submissionAttempts ? state.errorMap.onDynamic : undefined)
  const type = useStore(form.store, state => state.values.type)
  const tabs = dnsServerTabs(type)
  const tailscale = type === 'tailscale'
  const endpoints = endpointChoices(profile, 'tailscale')
  const local = type === 'local'
  const https = HTTPS_DNS_TYPES.includes(type)
  const docsPage = type === 'h3' ? 'http3' : type

  function changeType(next: string) {
    const port = form.getFieldValue('server_port')
    if (!port || port === defaultDnsPort(type)) form.setFieldValue('server_port', defaultDnsPort(next))
    if (next === 'tailscale' && !form.getFieldValue('endpoint') && Object.keys(endpoints).length === 1)
      form.setFieldValue('endpoint', Object.keys(endpoints)[0])
    form.setFieldValue('type', next)
  }

  const option = (name: Exclude<keyof DnsServerValues, 'tls' | 'dial'>) => (
    <form.Field key={name} name={name}>
      {(field) => (
        <OptionField
          id={`dns-server-${name}`}
          label={name}
          width="w-full @min-[20rem]:w-3/5"
          itemLabel={name === 'headers' ? '请求头' : '域名后缀'}
          inputType={name === 'server_port' ? 'number' : undefined}
          choices={name === 'type' ? DNS_TYPES : name === 'endpoint' ? endpoints : undefined}
          value={field.state.value}
          invalid={!!errors?.basic[name]}
          error={errors?.basic[name]}
          onChange={(next) => name === 'type' && typeof next === 'string' ? changeType(next) : field.handleChange(next)}
        />
      )}
    </form.Field>
  )

  return (
    <Dialog open onOpenChange={open => !mutation.isPending && onOpenChange(open)}>
      <DialogContent className={cn('flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0',
        tailscale ? 'sm:max-w-[600px]' : 'h-[min(39rem,calc(100dvh-2rem))] sm:max-w-[960px]')}>
        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault()
            event.stopPropagation()
            form.handleSubmit()
          }}
        >
          <DialogHeader className="gap-3.5 border-b px-6 pt-5 pb-3.5">
            <DialogTitle>{section ? '编辑 DNS 服务器' : '新增 DNS 服务器'}</DialogTitle>
            <DialogDescription className="sr-only">保存后由后台检查并应用。</DialogDescription>
            {tabs.length > 1 && (
              <Tabs value={tab} onValueChange={next => setTab(next as DnsServerTab)}>
                <TabsList>
                  {tabs.map(key => (
                    <TabsTrigger key={key} value={key}>
                      {dnsTabs[key]}
                      {errors && Object.keys(errors[key]).length > 0 && <span className="size-1.5 rounded-full bg-destructive" />}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            )}
          </DialogHeader>
          <div key={tab} className="@container min-h-0 flex-1 overflow-y-auto px-6 py-5">
            {tab === 'basic' && (
              <FieldSection title="DNS 服务器" action={<SingBoxDocs page={`dns/server/${docsPage}`} />}>
                {option('type')}
                {option('tag')}
                {tailscale ? (
                  <>
                    {option('endpoint')}
                    {!Object.keys(endpoints).length && <p className="py-2 text-xs text-muted-foreground">请先在「端点配置」添加并启用 Tailscale 端点。</p>}
                    {option('accept_default_resolvers')}
                    {option('accept_search_domain')}
                  </>
                ) : (
                  <>
                    {local ? option('prefer_go') : option('server')}
                    {local ? option('neighbor_domain') : option('server_port')}
                    {https && option('path')}
                    {https && option('headers')}
                  </>
                )}
              </FieldSection>
            )}
            {tab === 'tls' && (
              <form.Field name="tls">
                {field => <TlsFields required groups={dnsTlsGroups(type)} value={field.state.value} errors={errors?.tls}
                  onChange={field.handleChange} />}
              </form.Field>
            )}
            {tab === 'dial' && (
              <form.Field name="dial">
                {field => <DialFields {...dialChoices(profile, section)} value={field.state.value} errors={errors?.dial}
                  onChange={field.handleChange} />}
              </form.Field>
            )}
          </div>
          <DialogFooter className="flex-row justify-end border-t px-6 py-3.5">
            <DialogClose render={<Button disabled={mutation.isPending} type="button" variant="outline" />}>取消</DialogClose>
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
