import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'

import { ListInput } from '@/components/list-input'
import { MacAddressPicker } from '@/components/mac-address-picker'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { UdpNatFields } from '@/components/udp-nat-fields'
import { devicesQuery } from '@/lib/hako'
import { label, type Profile } from '@/lib/policy'
import { inboundErrors, inboundValues, ruleSetChoices, tunAddressErrors, type Device, type Inbound, type InboundValues } from '@/lib/takeover'
import { udpNatErrors } from '@/lib/udp-nat'
import { cn } from '@/lib/utils'
import { OptionField, SingBoxDocs } from '@/pages/core/fields'
import { FieldSection } from '@/pages/rules/form'

const ADDRESS_FIELDS = {
  tunAddress: 'address',
  tunRouteAddress: 'route_address',
  routeExcludeAddress: 'route_exclude_address',
} as const

// several of the items chosen; none chosen shows as such
function MultiSelect({
  id,
  items,
  value,
  invalid,
  disabled,
  onChange,
}: {
  id: string
  items: Record<string, string>
  value: string[]
  invalid?: boolean
  disabled?: boolean
  onChange: (value: string[]) => void
}) {
  const all = { ...items, ...Object.fromEntries(value.filter((item) => !(item in items)).map((item) => [item, item])) }
  return (
    <Select multiple disabled={disabled} items={all} value={value} onValueChange={(next) => onChange(next as string[])}>
      <SelectTrigger id={id} aria-invalid={invalid} className="w-full bg-background font-mono text-[13px]">
        <SelectValue className={cn('min-w-0 truncate', !value.length && 'text-muted-foreground')}>
          {(chosen: string[]) => (chosen.length ? chosen.map((item) => all[item] ?? item).join(', ') : '无')}
        </SelectValue>
      </SelectTrigger>
      <SelectContent className="max-h-80">
        {Object.entries(all).map(([item, text]) => (
          <SelectItem key={item} value={item} className="font-mono text-[13px]">
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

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

type Tab = 'general' | 'routes' | 'devices' | 'udp'
const tabNames: Record<Tab, string> = { general: '基本', routes: '路由地址', devices: '接口与设备', udp: 'UDP NAT' }
const width = 'w-full @min-[28rem]:w-[calc(100%-13.5rem)] @min-[34rem]:w-3/5'

function fieldTab(name: string): Tab {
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
  const type = section?.type ?? 'mixed'
  const tun = type === 'tun'
  const mixed = type === 'mixed'
  const [value, setValue] = useState(() => inboundValues(device, section))
  const [tab, setTab] = useState<Tab>('general')
  const [submitted, setSubmitted] = useState(false)
  const [blurred, setBlurred] = useState<string[]>([])
  const devices = useQuery({ ...devicesQuery, enabled: tab === 'devices' })
  const errors = submitted ? inboundErrors(device, section, value) : {}
  const tabs: Tab[] = tun ? ['general', 'routes', 'devices', 'udp'] : ['general', 'routes', 'udp']
  const names = { tun: 'TUN', tproxy: 'TProxy', mixed: 'Mixed' }
  const change = <K extends keyof InboundValues>(key: K, next: InboundValues[K]) =>
    setValue((current) => ({ ...current, [key]: next }))

  function submit() {
    if (pending) return
    setSubmitted(true)
    const first = Object.keys(inboundErrors(device, section, value))[0]
    if (first) {
      setTab(fieldTab(first))
      return
    }
    onSave(section, value)
  }

  const text = (key: 'tunName' | 'tunMtu' | 'tag' | 'listen' | 'listenPort' | 'username' | 'password', name: string) => (
    <OptionField id={`takeover-${key}`} width={width} label={name} value={value[key]}
      invalid={!!errors[key]} error={errors[key]} inputType={key === 'password' ? 'password' : 'text'}
      onChange={(next) => change(key, String(next))} />
  )
  const toggle = (key: 'tunExcludeMptcp' | 'tunStrictRoute' | 'tunMultiQueue' | 'ipv6', name: string) => (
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
  const multi = (key: 'tunRouteSets' | 'tunBypassSets' | 'lan', name: string) => {
    const id = `takeover-${key}`
    return (
      <InboundField id={id} label={name}>
        <MultiSelect id={id} value={value[key]} onChange={(next) => change(key, next)} invalid={!!errors[key]}
          items={key === 'lan' ? Object.fromEntries(device.interfaces.map((item) => [item, item])) : ruleSetChoices(profile)} />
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
                    {text('tag', 'tag')}
                    {text('listen', 'listen')}
                    {text('listenPort', 'listen_port')}
                    {text('username', 'username')}
                    {value.username.trim() && text('password', 'password')}
                  </>
                ) : (
                  <>
                    {text('listenPort', 'listen_port')}
                    {toggle('ipv6', '接管 IPv6')}
                    {multi('lan', '局域网接口')}
                  </>
                )}
              </FieldSection>
            )}
            {tab === 'routes' && (
              <FieldSection title="路由地址">
                {tun && addresses('tunRouteAddress')}
                {tun && multi('tunRouteSets', 'route_address_set')}
                {addresses('routeExcludeAddress')}
                {tun && multi('tunBypassSets', 'route_exclude_address_set')}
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
