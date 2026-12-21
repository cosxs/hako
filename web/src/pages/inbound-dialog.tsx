import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'

import { ListenFields } from '@/components/listen-fields'
import { ListInput } from '@/components/list-input'
import { MacAddressPicker } from '@/components/mac-address-picker'
import { MultiSelect } from '@/components/multi-select'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { UdpNatFields } from '@/components/udp-nat-fields'
import { devicesQuery } from '@/lib/hako'
import { label, type Profile } from '@/lib/policy'
import { inboundErrors, inboundValues, ruleSetChoices, TPROXY_NETWORKS, tunAddressErrors, type Device, type Inbound, type InboundValues } from '@/lib/takeover'
import { udpNatErrors } from '@/lib/udp-nat'
import { OptionField, SingBoxDocs } from '@/pages/core/fields'
import { FieldSection } from '@/pages/rules/form'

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

type Tab = 'general' | 'listen' | 'routes' | 'devices' | 'udp'
const tabNames: Record<Tab, string> = { general: '基本', listen: '监听字段', routes: '路由地址', devices: '接口与设备', udp: 'UDP NAT' }
const width = 'w-full @min-[28rem]:w-[calc(100%-13.5rem)] @min-[34rem]:w-3/5'

function fieldTab(name: string): Tab {
  if (name === 'listener') return 'listen'
  if (name === 'udpNat') return 'udp'
  if (name === 'tunRouteAddress' || name === 'routeExcludeAddress') return 'routes'
  if (name.startsWith('tunInclude') || name.startsWith('tunExclude') && name !== 'tunExcludeMptcp') return 'devices'
  return 'general'
}

export function InboundDialog({ device, profile, section, pending, onSave, onClose }: {
  device: Device
  profile: Profile
  section: Inbound | null
  pending: boolean
  onSave: (target: Inbound | null, values: InboundValues) => void
  onClose: () => void
}) {
  const [value, setValue] = useState(() => inboundValues(device, section))
  const type = value.type
  const tun = type === 'tun'
  const mixed = type === 'mixed'
  const [tab, setTab] = useState<Tab>('general')
  const [submitted, setSubmitted] = useState(false)
  const [blurred, setBlurred] = useState<string[]>([])
  const devices = useQuery({ ...devicesQuery, enabled: tab === 'devices' })
  const errors = submitted ? inboundErrors(device, section, value) : {}
  const tabs: Tab[] = tun ? ['general', 'routes', 'devices', 'udp'] : ['general', 'listen', 'udp']
  const names = { tun: 'TUN', tproxy: 'TProxy', mixed: 'Mixed' }
  const change = <K extends keyof InboundValues>(key: K, next: InboundValues[K]) =>
    setValue((current) => ({ ...current, [key]: next }))

  function submit() {
    if (pending) return
    setSubmitted(true)
    const first = Object.keys(inboundErrors(device, section, value))[0]
    if (first) {
      setTab(mixed ? 'general' : fieldTab(first))
      return
    }
    onSave(section, value)
  }

  const text = (key: 'tunName' | 'tunMtu' | 'tag' | 'username' | 'password', name: string) => (
    <OptionField id={`takeover-${key}`} width={width} label={name} value={value[key]}
      invalid={!!errors[key]} error={errors[key]} inputType={key === 'password' ? 'password' : 'text'}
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
          errors={submitted || blurred.includes(key) ? tunAddressErrors(value[key], name) : undefined}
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

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose() }}>
      <DialogContent showCloseButton={!pending} className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[680px]">
        <form noValidate className="flex min-h-0 flex-col" onSubmit={(event) => { event.preventDefault(); submit() }}>
          <DialogHeader className="gap-3.5 border-b px-5 py-4">
            <DialogTitle className="truncate pr-8">{section ? `编辑入站 · ${label(section)}` : '添加入站'}</DialogTitle>
            <DialogDescription className="sr-only">保存当前入站配置，启用状态在卡片菜单中切换。</DialogDescription>
            {!mixed && (
              <Tabs value={tab} onValueChange={(next) => setTab(next as Tab)}>
                <TabsList className="max-w-full overflow-x-auto">
                  {tabs.map((name) => (
                    <TabsTrigger key={name} value={name}
                      className={Object.keys(errors).some((key) => fieldTab(key) === name) ? 'text-destructive' : undefined}>
                      {tabNames[name]}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            )}
          </DialogHeader>
          <div key={tab} className="min-h-0 overflow-y-auto px-5 py-4">
            {tab === 'general' && (
              <FieldSection title={names[type]} action={<SingBoxDocs page={`inbound/${type}`} />}>
                {!section && (
                  <OptionField id="takeover-type" label="type" width={width} value={type}
                    choices={{ mixed: 'Mixed', tproxy: 'TProxy' }} invalid={false}
                    onChange={(next) => {
                      setValue(inboundValues(device, null, next === 'tproxy' ? 'tproxy' : 'mixed'))
                      setSubmitted(false)
                    }} />
                )}
                {!tun && text('tag', 'tag')}
                {tun ? (
                  <>
                    {text('tunName', 'interface_name')}
                    {addresses('tunAddress')}
                    {text('tunMtu', 'mtu')}
                    {toggle('tunExcludeMptcp', 'exclude_mptcp')}
                    {toggle('tunStrictRoute', 'strict_route')}
                    {toggle('tunMultiQueue', 'multi_queue')}
                  </>
                ) : mixed ? (
                  <>
                    <ListenFields value={value.listener} advanced="hidden" inputWidth={width}
                      errors={errors.listener} onChange={(next) => change('listener', next)} />
                    {text('username', 'username')}
                    {value.username.trim() && text('password', 'password')}
                  </>
                ) : (
                  <>
                    <OptionField id="takeover-network" label="network" width={width} value={value.network}
                      choices={TPROXY_NETWORKS} invalid={!!errors.network} error={errors.network}
                      onChange={(next) => change('network', String(next))} />
                    <p className="py-2.5 text-xs text-muted-foreground">TProxy 仅监听端口。请自行配置 OpenWrt 防火墙和策略路由。</p>
                  </>
                )}
              </FieldSection>
            )}
            {tab === 'listen' && (
              <FieldSection title="监听字段" action={<SingBoxDocs page="shared/listen" />}>
                <ListenFields value={value.listener} advanced="visible" inputWidth={width}
                  errors={errors.listener} onChange={(next) => change('listener', next)} />
              </FieldSection>
            )}
            {tab === 'routes' && (
              <FieldSection title="路由地址">
                {addresses('tunRouteAddress')}
                {multi('tunRouteSets', 'route_address_set')}
                {addresses('routeExcludeAddress')}
                {multi('tunBypassSets', 'route_exclude_address_set')}
              </FieldSection>
            )}
            {tab === 'devices' && (
              <FieldSection title="接口与设备">
                {scope('tunIncludeInterface')}
                {scope('tunExcludeInterface')}
                {devices.error && <p role="alert" className="py-2.5 text-xs text-destructive">无法读取网络设备，已保留原接口选择。</p>}
                {scope('tunIncludeMac')}
                {scope('tunExcludeMac')}
              </FieldSection>
            )}
            {tab === 'udp' && (
              <UdpNatFields id={`takeover-${type}UdpNat`} value={value.udpNat}
                errors={submitted ? udpNatErrors(value.udpNat) : undefined} onChange={(next) => change('udpNat', next)} />
            )}
          </div>
          <DialogFooter className="flex-row justify-end border-t px-5 py-3.5">
            <DialogClose render={<Button type="button" variant="outline" disabled={pending} />}>取消</DialogClose>
            <Button type="submit" disabled={pending}>{pending && <Spinner />}保存</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
