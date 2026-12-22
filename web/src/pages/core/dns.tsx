import { revalidateLogic, useForm, useStore } from '@tanstack/react-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'

import { DialFieldsRow, TlsFieldsRow } from '@/components/client-fields'
import { FieldSection, OptionField, SaveButton, SingBoxDocs } from '@/components/fields'
import { DeleteSectionDialog, SectionTable } from '@/components/section-table'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { dialErrors, headerError, resolverTag, tlsErrors } from '@/lib/client-fields'
import { applyEdits, deleteItem, itemsOf, type Item } from '@/lib/config'
import {
  defaultDnsPort,
  dialChoices,
  DNS_TYPES,
  dnsServerUsers,
  dnsServerValues,
  dnsValues,
  dnsFinalChoices,
  HTTPS_DNS_TYPES,
  REMOTE_DNS_TYPES,
  saveDns,
  saveDnsServer,
  STRATEGIES,
  TLS_DNS_TYPES,
  type DnsServerValues,
  type DnsValues,
} from '@/lib/dns'
import { duration } from '@/lib/duration'
import { effectToast, untilApplied } from '@/lib/hako'
import { label, type Profile } from '@/lib/policy'
import { DnsRules } from '@/pages/core/dns-rules'

function invalid(meta: { isTouched: boolean; isValid: boolean }) {
  return meta.isTouched && !meta.isValid
}

const subnet = z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()])
const ipAddress = z.union([z.ipv4(), z.ipv6()])
const fakeip4 = z.cidrv4()
const fakeip6 = z.cidrv6()
const validTimeout = (value: string) => !value || (duration.test(value) && !value.startsWith('-'))

// sing-box needs at least two host bits in each configured pool.
function rangeError(input: string, family: 4 | 6) {
  const cidr = input.trim()
  if (!cidr) return
  const schema = family === 4 ? fakeip4 : fakeip6
  if (!schema.safeParse(cidr).success) return `请填写有效的 IPv${family} CIDR 地址段`
  const max = family === 4 ? 30 : 126
  if (Number(cidr.split('/')[1]) > max) return `IPv${family} 前缀长度不能超过 /${max}`
}

export function DnsTab({ profile }: { profile: Profile }) {
  const values = dnsValues(profile)
  return (
    <div className="flex w-full max-w-[1120px] flex-col gap-6">
      <DnsForm key={JSON.stringify([profile.name, values])} profile={profile} values={values} />
      <DnsRules key={profile.name} profile={profile} />
    </div>
  )
}

function DnsForm({ profile, values }: { profile: Profile; values: DnsValues }) {
  const queryClient = useQueryClient()
  const [opened, setOpened] = useState<{ section: Item<'dns_server'> | null } | null>(null)
  const [deleting, setDeleting] = useState<Item<'dns_server'> | null>(null)

  const save = useMutation({
    mutationFn: (next: DnsValues) => untilApplied(() => saveDns(profile, next)),
    onSuccess: ({ effect }) => {
      effectToast('已保存 DNS 设置', effect)
      queryClient.invalidateQueries({ queryKey: ['hako'] })
    },
    onError: (error: Error) => toast.error(`保存失败：${error.message}`),
  })

  const remove = useMutation({
    mutationFn: (section: Item<'dns_server'>) => untilApplied(() => applyEdits(profile, deleteItem(section))),
    onSuccess: ({ effect }, section) => {
      effectToast(`已删除 DNS 服务器 ${label(section)}`, effect)
      queryClient.invalidateQueries({ queryKey: ['hako'] })
      setDeleting(null)
    },
    onError: (error: Error, section) => toast.error(`无法删除 DNS 服务器 ${label(section)}：${error.message}`),
  })

  const finals = dnsFinalChoices(profile)
  const servers = itemsOf(profile, 'dns_server').filter((s) => s.value.type !== 'fakeip')
  const form = useForm({
    defaultValues: values,
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z
        .object({
          final: z.string().refine((value) => Object.hasOwn(finals, value), '请选择已启用且类型不是 fakeip 的 DNS 服务器'),
          fakeip: z.boolean(),
          tag: z.string(),
          inet4_range: z.string(),
          inet6_range: z.string(),
          strategy: z.string(),
          optimistic: z.boolean(),
          optimistic_timeout: z.string().trim(),
          timeout: z.string().trim().refine(validTimeout, '请填写带单位的时间，如 10s 或 500ms'),
          reverse_mapping: z.boolean(),
          client_subnet: z.string().trim().refine((v) => !v || subnet.safeParse(v).success, '请填写 IPv4、IPv6 地址或 CIDR 前缀'),
          disable_cache: z.boolean(),
          disable_expire: z.boolean(),
          cache_capacity: z.string(),
        })
        .superRefine((value, context) => {
          const fail = (path: string, message = '') => context.addIssue({ code: 'custom', path: [path], message })
          if (value.optimistic && !validTimeout(value.optimistic_timeout)) {
            fail('optimistic_timeout', '请填写带单位的时间，如 3d 或 12h')
          }
          const capacity = value.cache_capacity.trim()
          if (!value.optimistic && capacity && (!/^\d+$/.test(capacity) || Number(capacity) > 0xffffffff)) {
            fail('cache_capacity', '请填写 0 到 4294967295 之间的整数')
          }
          if (!value.fakeip) return
          const tag = value.tag.trim()
          if (!tag) fail('tag', '请填写 FakeIP 服务器名称')
          else if (servers.some((server) => label(server) === tag)) fail('tag', '该名称已被使用')
          if (!value.inet4_range.trim() && !value.inet6_range.trim()) {
            fail('inet4_range', '请至少填写一个 IPv4 或 IPv6 地址段')
          }
          const error4 = rangeError(value.inet4_range, 4)
          const error6 = rangeError(value.inet6_range, 6)
          if (error4) fail('inet4_range', error4)
          if (error6) fail('inet6_range', error6)
        }),
    },
    onSubmit: ({ value }) => save.mutate(value),
  })

  const fakeip = useStore(form.store, (state) => state.values.fakeip)
  const optimistic = useStore(form.store, (state) => state.values.optimistic)
  const option = (name: Exclude<keyof DnsValues, 'fakeip'>, choices?: Record<string, string>) => (
    <form.Field name={name}>
      {(field) => (
        <OptionField
          id={`dns-${name}`}
          label={name === 'optimistic_timeout' ? 'optimistic.timeout' : name}
          width="w-full @min-[20rem]:w-3/5"
          choices={choices}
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
    <form
      noValidate
      className="flex w-full max-w-[1120px] flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        form.handleSubmit()
      }}
    >
      {/* the settings of the dns object on the left, FakeIP on the right */}
      <div className="grid items-start gap-6 xl:grid-cols-2">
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
        <FieldSection title="FakeIP" action={<SingBoxDocs page="dns/server/fakeip" />}>
          {fakeip ? (
            <>
              {option('tag')}
              {option('inet4_range')}
              {option('inet6_range')}
            </>
          ) : (
            <div className="py-3">
              <Button variant="outline" type="button" size="sm" onClick={() => form.setFieldValue('fakeip', true)}>添加 FakeIP 服务器</Button>
            </div>
          )}
        </FieldSection>
      </div>
      <SaveButton pending={save.isPending} />

      <section className="flex flex-col gap-2">
        <h3 className="px-0.5 text-[13px] font-semibold">DNS 服务器</h3>
        <SectionTable
          label="DNS 服务器"
          columns={['名称', '类型', '服务器', '出站']}
          sections={servers}
          cells={(section) => [
            label(section),
            DNS_TYPES[String(section.value.type)] ?? String(section.value.type ?? ''),
            section.value.type === 'local' ? '系统 DNS' : String(section.value.server || '—'),
            section.value.detour || '—',
          ]}
          busy={remove.isPending}
          onOpen={(section) => setOpened({ section })}
          onDelete={setDeleting}
        />
      </section>

      {opened && <DnsServerDialog profile={profile} section={opened.section} onOpenChange={(open) => !open && setOpened(null)} />}
      <DeleteSectionDialog
        kind="DNS 服务器"
        name={deleting ? label(deleting) : ''}
        users={deleting ? dnsServerUsers(profile, deleting) : []}
        open={!!deleting}
        pending={remove.isPending}
        onDelete={() => deleting && remove.mutate(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
      />
    </form>
  )
}

// a DNS server, new or changed: the fields of its type
function DnsServerDialog({ profile: initialProfile, section, onOpenChange }: { profile: Profile; section: Item<'dns_server'> | null; onOpenChange: (open: boolean) => void }) {
  const [profile] = useState(initialProfile)
  const queryClient = useQueryClient()
  const others = itemsOf(profile, 'dns_server').filter((other) => other !== section)

  const mutation = useMutation({
    mutationFn: (values: DnsServerValues) => untilApplied(() => saveDnsServer(profile, section, values)),
    onSuccess: ({ effect }) => {
      effectToast(section ? '已保存 DNS 服务器' : '已添加 DNS 服务器', effect)
      queryClient.invalidateQueries({ queryKey: ['hako'] })
      onOpenChange(false)
    },
    onError: (error: Error) => toast.error(`保存失败：${error.message}`),
  })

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
          if (TLS_DNS_TYPES.includes(value.type) && (!value.tls || Object.keys(tlsErrors(value.tls)).length)) fail('tls')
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
                      hideEnabled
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
