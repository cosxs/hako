import { revalidateLogic, useForm, useStore } from '@tanstack/react-form'
import { useState } from 'react'
import { z } from 'zod'

import { DialFieldsRow } from '@/components/dial-fields'
import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { TlsFieldsRow } from '@/components/tls'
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
import { useSave } from '@/hooks/use-save'
import { headerError } from '@/lib/client-fields'
import { itemsOf, type Item } from '@/lib/config'
import { dialErrors, resolverTag } from '@/lib/dial'
import { dialChoices, DNS_TYPES } from '@/lib/dns-choices'
import { label, type Profile } from '@/lib/policy'
import { tlsErrors } from '@/lib/tls'
import {
  defaultDnsPort,
  dnsTlsGroups,
  dnsServerValues,
  HTTPS_DNS_TYPES,
  REMOTE_DNS_TYPES,
  saveDnsServer,
  TLS_DNS_TYPES,
  type DnsServerValues,
} from '@/pages/core/dns/servers/config'
import { invalid } from '@/pages/core/form'

const ipAddress = z.union([z.ipv4(), z.ipv6()])

export function DnsServerDialog({ profile: initialProfile, section, onOpenChange }: { profile: Profile; section: Item<'dns_server'> | null; onOpenChange: (open: boolean) => void }) {
  const [profile] = useState(initialProfile)
  const others = itemsOf(profile, 'dns_server').filter((other) => other !== section)

  const mutation = useSave(
    (values: DnsServerValues) => saveDnsServer(profile, section, values),
    section ? '已保存 DNS 服务器' : '已添加 DNS 服务器',
    () => onOpenChange(false),
  )

  const form = useForm({
    defaultValues: dnsServerValues(section),
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z
        .object({
          tag: z.string(),
          type: z.string(),
          prefer_go: z.boolean(),
          neighbor_domain: z.array(z.string()),
          tls: z.custom<DnsServerValues['tls']>(),
          dial: z.custom<DnsServerValues['dial']>(),
          server: z.string(),
          server_port: z.string(),
          path: z.string(),
          headers: z.array(z.string()),
        })
        .superRefine((value, context) => {
          const fail = (path: string, message = '') => context.addIssue({ code: 'custom', path: [path], message })
          const tag = value.tag.trim()
          if (!tag) fail('tag', '请填写 DNS 服务器名称')
          else if (others.some((other) => label(other) === tag)) fail('tag', '该名称已被使用')
          if (value.type === 'local' && value.neighbor_domain.some((item) => item.trim() && !item.trim().startsWith('.'))) {
            fail('neighbor_domain', '域名后缀必须以 . 开头，如 .lan 或 .')
          }
          const dial = value.dial
          const resolver = dial && resolverTag(dial)
          if (!dial || Object.keys(dialErrors(dial)).length || resolver === tag) fail('dial')
          if (!REMOTE_DNS_TYPES.includes(value.type)) return
          if (TLS_DNS_TYPES.includes(value.type) && (!value.tls || Object.keys(tlsErrors(value.tls, dnsTlsGroups(value.type))).length)) fail('tls')
          if (HTTPS_DNS_TYPES.includes(value.type)) {
            const error = headerError(value.headers)
            if (error) fail('headers', error)
          }
          const server = value.server.trim()
          if (!server) fail('server', '请填写 DNS 服务器地址')
          else if (dial && !dial.detour && !resolver && !ipAddress.safeParse(server).success) {
            fail('server', '直连域名时，请在「拨号字段」中选择 domain_resolver')
          }
          const port = value.server_port.trim()
          if (port && !(/^\d+$/.test(port) && Number(port) > 0 && Number(port) < 65536)) {
            fail('server_port', '端口范围为 1–65535')
          }
        }),
    },
    onSubmit: ({ value }) => mutation.mutate(value),
  })

  const type = useStore(form.store, (state) => state.values.type)
  const local = type === 'local'
  const https = HTTPS_DNS_TYPES.includes(type)
  const docsPage = type === 'h3' ? 'http3' : type

  function changeType(next: string) {
    const port = form.getFieldValue('server_port')
    if (!port || port === defaultDnsPort(type)) form.setFieldValue('server_port', defaultDnsPort(next))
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
          choices={name === 'type' ? DNS_TYPES : undefined}
          value={field.state.value}
          invalid={invalid(field.state.meta)}
          error={field.state.meta.errors[0]?.message}
          onChange={(next) => name === 'type' && typeof next === 'string' ? changeType(next) : field.handleChange(next)}
        />
      )}
    </form.Field>
  )

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[560px]">
        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault()
            event.stopPropagation()
            form.handleSubmit()
          }}
        >
          <DialogHeader className="border-b px-6 pt-5 pb-3.5">
            <DialogTitle>{section ? '编辑 DNS 服务器' : '新增 DNS 服务器'}</DialogTitle>
            <DialogDescription className="sr-only">保存后立即生效。</DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            <FieldSection title={local ? '本地 DNS' : DNS_TYPES[type]} action={<SingBoxDocs page={`dns/server/${docsPage}`} />}>
              {option('type')}
              {option('tag')}
              {local ? option('prefer_go') : option('server')}
              {local ? option('neighbor_domain') : option('server_port')}
              {https && option('path')}
              {https && option('headers')}
              {TLS_DNS_TYPES.includes(type) && (
                <form.Field name="tls">
                  {(field) => (
                    <TlsFieldsRow
                      id="dns-server-tls"
                      required
                      groups={dnsTlsGroups(type)}
                      value={field.state.value}
                      invalid={invalid(field.state.meta)}
                      onChange={field.handleChange}
                    />
                  )}
                </form.Field>
              )}
              <form.Field name="dial">
                {(field) => (
                  <DialFieldsRow
                    id="dns-server-dial"
                    {...dialChoices(profile, section)}
                    value={field.state.value}
                    invalid={invalid(field.state.meta)}
                    onChange={field.handleChange}
                  />
                )}
              </form.Field>
            </FieldSection>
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
