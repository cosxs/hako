import { useState } from 'react'

import { UdpNatFields } from '@/components/udp-nat-fields'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { Profile } from '@/lib/profile'
import { inboundLabel, type Device, type Inbound } from '@/lib/inbounds/device'
import { udpNatErrors } from '@/lib/udp-nat'
import { cn } from '@/lib/utils'
import { inboundErrors, inboundValues, type InboundErrors, type InboundValues } from '@/lib/inbounds/config'
import { ListenerFields } from '@/pages/takeover/listeners/fields'
import { TunFields } from '@/pages/takeover/tun/fields'

type Tab = 'general' | 'listen' | 'routes' | 'devices' | 'udp'
const tabNames: Record<Tab, string> = { general: '基本', listen: '监听字段', routes: '路由地址', devices: '接口与设备', udp: 'UDP NAT' }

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
  onSave: (values: InboundValues) => void
  onClose: () => void
}) {
  const [value, setValue] = useState(() => inboundValues(device, section))
  const type = value.type
  const tun = type === 'tun'
  const mixed = type === 'mixed'
  const [tab, setTab] = useState<Tab>('general')
  const [submitted, setSubmitted] = useState(false)
  const errors: InboundErrors = submitted ? inboundErrors(device, section, value, profile) : {}
  const tabs: Tab[] = tun ? ['general', 'routes', 'devices', 'udp']
    : mixed ? ['general', 'listen'] : ['general', 'listen', 'udp']

  function submit() {
    if (pending) return
    setSubmitted(true)
    const first = Object.keys(inboundErrors(device, section, value, profile))[0]
    if (first) {
      setTab(fieldTab(first))
      return
    }
    onSave(value)
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose() }}>
      <DialogContent showCloseButton={!pending} className={cn(
        'flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0',
        tun ? 'sm:max-w-[680px]' : 'sm:max-w-[min(960px,calc(100%-2rem))]',
      )}>
        <form noValidate className="flex min-h-0 flex-col" onSubmit={(event) => { event.preventDefault(); submit() }}>
          <DialogHeader className="gap-3.5 border-b px-5 py-4">
            <DialogTitle className="truncate pr-8">{section ? `编辑入站 · ${inboundLabel(section)}` : '添加入站'}</DialogTitle>
            <DialogDescription className="sr-only">保存当前入站配置，启用状态在卡片菜单中切换。</DialogDescription>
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
          </DialogHeader>
          <div key={tab} className="flex min-h-0 flex-col gap-5 overflow-y-auto px-5 py-4">
            {value.type === 'tun' ? (
              <TunFields tab={tab} value={value} errors={errors} submitted={submitted} profile={profile} onChange={setValue} />
            ) : (
              <ListenerFields tab={tab} value={value} errors={errors} submitted={submitted} creating={!section} device={device}
                onChange={setValue} onTypeChange={next => { setValue(next); setSubmitted(false) }} />
            )}
            {tab === 'udp' && (
              <UdpNatFields id={`takeover-${type}UdpNat`} value={value.udpNat}
                errors={submitted ? udpNatErrors(value.udpNat) : undefined} onChange={(next) => setValue({ ...value, udpNat: next })} />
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
