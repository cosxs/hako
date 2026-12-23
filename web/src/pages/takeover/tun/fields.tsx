import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'

import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { ListInput } from '@/components/list-input'
import { MacAddressPicker } from '@/components/mac-address-picker'
import { MultiSelect } from '@/components/multi-select'
import { Field, FieldLabel } from '@/components/ui/field'
import { devicesQuery } from '@/lib/hako'
import { prefixErrors } from '@/lib/ip-prefix'
import type { Profile } from '@/lib/policy'
import { ruleSetChoices, type TunErrors, type TunValues } from '@/pages/takeover/tun/config'

const ADDRESS_FIELDS = {
  tunAddress: 'address',
  tunRouteAddress: 'route_address',
  routeExcludeAddress: 'route_exclude_address',
} as const

function InboundField({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <Field orientation="horizontal" className="@container flex-wrap items-start justify-between gap-x-3 gap-y-1.5 py-2.5">
      <FieldLabel htmlFor={id} className="min-w-0 font-mono text-[13px] [overflow-wrap:anywhere] @min-[28rem]:h-9">
        {label}
      </FieldLabel>
      <div className="w-full min-w-0 @min-[28rem]:w-[calc(100%-13.5rem)] @min-[34rem]:w-3/5">{children}</div>
    </Field>
  )
}

const width = 'w-full @min-[28rem]:w-[calc(100%-13.5rem)] @min-[34rem]:w-3/5'

export function TunFields({ tab, value, errors, submitted, profile, onChange }: {
  tab: string
  value: TunValues
  errors: TunErrors
  submitted: boolean
  profile: Profile
  onChange: (next: TunValues) => void
}) {
  const [blurred, setBlurred] = useState<string[]>([])
  const devices = useQuery({ ...devicesQuery, enabled: tab === 'devices' })
  const change = <K extends keyof TunValues>(key: K, next: TunValues[K]) => onChange({ ...value, [key]: next })

  const text = (key: 'tunName' | 'tunMtu', name: string) => (
    <OptionField id={`takeover-${key}`} width={width} label={name} value={value[key]}
      invalid={!!errors[key]} error={errors[key]}
      onChange={(next) => change(key, String(next))} />
  )
  const toggle = (key: 'tunExcludeMptcp' | 'tunStrictRoute' | 'tunMultiQueue', name: string) => (
    <OptionField id={`takeover-${key}`} width={width} label={name} value={value[key]}
      invalid={false} onChange={(next) => change(key, next === true)} />
  )
  const addresses = (key: keyof typeof ADDRESS_FIELDS) => {
    const id = `takeover-${key}`
    const name = ADDRESS_FIELDS[key]
    return (
      <InboundField id={id} label={name}>
        <ListInput id={id} itemLabel={key === 'tunAddress' ? '地址' : '地址段'} value={value[key]}
          errors={submitted || blurred.includes(key) ? prefixErrors(value[key], name) : undefined}
          onBlur={() => setBlurred((keys) => keys.includes(key) ? keys : [...keys, key])}
          onChange={(next) => change(key, next)} />
      </InboundField>
    )
  }
  const multi = (key: 'tunRouteSets' | 'tunBypassSets', name: string) => {
    const id = `takeover-${key}`
    return (
      <InboundField id={id} label={name}>
        <MultiSelect id={id} value={value[key]} onChange={(next) => change(key, next)} invalid={!!errors[key]}
          items={ruleSetChoices(profile)} />
        {errors[key] && <p role="alert" className="mt-1 text-xs text-destructive">{errors[key]}</p>}
      </InboundField>
    )
  }
  const scope = (key: 'tunIncludeInterface' | 'tunExcludeInterface' | 'tunIncludeMac' | 'tunExcludeMac') => {
    const mac = key === 'tunIncludeMac' || key === 'tunExcludeMac'
    const include = key === 'tunIncludeInterface' || key === 'tunIncludeMac'
    const included = mac ? value.tunIncludeMac : value.tunIncludeInterface
    const excluded = mac ? value.tunExcludeMac : value.tunExcludeInterface
    const props = {
      id: `takeover-${key}`, value: value[key], onChange: (next: string[]) => change(key, next),
      disabled: !value[key].length && !!(include ? excluded : included).length,
      invalid: !!errors[key],
    }
    return (
      <InboundField id={props.id} label={`${include ? 'include' : 'exclude'}_${mac ? 'mac_address' : 'interface'}`}>
        {mac ? <MacAddressPicker {...props} /> : (
          <MultiSelect {...props} items={Object.fromEntries([['lo', 'lo（loopback）'], ...(devices.data ?? [])])} />
        )}
        {errors[key] && <p role="alert" className="mt-1 text-xs text-destructive">{errors[key]}</p>}
      </InboundField>
    )
  }

  if (tab === 'general') return (
    <FieldSection title="TUN" action={<SingBoxDocs page="inbound/tun" />}>
      {text('tunName', 'interface_name')}
      {addresses('tunAddress')}
      {text('tunMtu', 'mtu')}
      {toggle('tunExcludeMptcp', 'exclude_mptcp')}
      {toggle('tunStrictRoute', 'strict_route')}
      {toggle('tunMultiQueue', 'multi_queue')}
    </FieldSection>
  )
  if (tab === 'routes') return (
    <FieldSection title="路由地址">
      {addresses('tunRouteAddress')}
      {multi('tunRouteSets', 'route_address_set')}
      {addresses('routeExcludeAddress')}
      {multi('tunBypassSets', 'route_exclude_address_set')}
    </FieldSection>
  )
  if (tab === 'devices') return (
    <FieldSection title="接口与设备">
      {scope('tunIncludeInterface')}
      {scope('tunExcludeInterface')}
      {devices.error && <p role="alert" className="py-2.5 text-xs text-destructive">无法读取网络设备，已保留原接口选择。</p>}
      {scope('tunIncludeMac')}
      {scope('tunExcludeMac')}
    </FieldSection>
  )
  return null
}
