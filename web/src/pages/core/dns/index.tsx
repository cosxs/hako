import { revalidateLogic, useForm, useStore } from '@tanstack/react-form'
import { z } from 'zod'

import { FieldSection, OptionField, SaveButton, SingBoxDocs } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { useSave } from '@/hooks/use-save'
import { itemsOf, type Item } from '@/lib/config'
import { STRATEGIES } from '@/lib/dns-choices'
import { duration } from '@/lib/duration'
import { label, type Profile } from '@/lib/policy'
import { dnsFinalChoices, dnsValues, saveDns, type DnsValues } from '@/pages/core/dns/config'
import { DnsRules } from '@/pages/core/dns/rules'
import { DnsServers } from '@/pages/core/dns/servers'
import { invalid } from '@/pages/core/form'

const subnet = z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()])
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
  const servers = itemsOf(profile, 'dns_server').filter(s => s.value.type !== 'fakeip')
  return (
    <div className="flex w-full max-w-[1120px] flex-col gap-6">
      <DnsForm key={JSON.stringify([profile.name, values])} profile={profile} servers={servers} values={values} />
      <DnsServers profile={profile} servers={servers} />
      <DnsRules key={profile.name} profile={profile} />
    </div>
  )
}

function DnsForm({ profile, servers, values }: {
  profile: Profile
  servers: Item<'dns_server'>[]
  values: DnsValues
}) {
  const save = useSave((next: DnsValues) => saveDns(profile, next), '已保存 DNS 设置')
  const finals = dnsFinalChoices(profile)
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
    </form>
  )
}
