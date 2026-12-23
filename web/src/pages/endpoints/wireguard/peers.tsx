import { useState } from 'react'

import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { SecretField } from '@/components/secret-field'
import { SectionTable } from '@/components/tables/section-table'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { list } from '@/lib/config'
import { peerErrors, peerValues, savePeer, type PeerValues } from '@/pages/endpoints/wireguard/config'
import type { WireGuardPeer } from '@/sing-box/config'

const width = 'w-full @min-[25rem]:w-[calc(100%-9rem)]'

function PeerDialog({ peer, others, onSave, onClose }: {
  peer: WireGuardPeer | null
  others: WireGuardPeer[]
  onSave: (peer: WireGuardPeer) => void
  onClose: () => void
}) {
  const legacy = peer?.allowed_ips != null || others.some(p => p.allowed_ips != null)
  const [value, setValue] = useState(() => {
    const draft = peerValues(peer ?? undefined)
    if (legacy) draft.allowed_ips ??= []
    return draft
  })
  const [submitted, setSubmitted] = useState(false)
  const errors = submitted ? peerErrors(value, others) : {}
  const change = (key: keyof PeerValues, input: string | boolean | string[]) => setValue({ ...value, [key]: input })
  const row = (key: 'tag' | 'address' | 'port' | 'public_key' | 'allowed_ips' | 'persistent_keepalive_interval') => (
    <OptionField id={'peer-' + key} label={key} value={value[key] ?? []} width={key === 'persistent_keepalive_interval'
      ? 'w-full @min-[25rem]:w-[calc(100%-16.5rem)]' : width}
      itemLabel="地址段" invalid={!!errors[key]} error={errors[key]}
      inputProps={{ required: key === 'public_key' || key === 'allowed_ips', autoComplete: 'off', spellCheck: false }}
      inputType={key === 'port' || key === 'persistent_keepalive_interval' ? 'number' : 'text'}
      unit={key === 'persistent_keepalive_interval' ? '秒' : undefined} onChange={input => change(key, input)} />
  )

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden p-0 sm:max-w-[640px]">
        <form noValidate className="flex min-h-0 flex-col" onSubmit={event => {
          event.preventDefault()
          event.stopPropagation()
          setSubmitted(true)
          if (!Object.keys(peerErrors(value, others)).length) onSave(savePeer(peer, value))
        }}>
          <DialogHeader className="border-b px-5 py-4">
            <DialogTitle>{peer ? '编辑对等方' : '添加对等方'}</DialogTitle>
            <DialogDescription className="sr-only">确认后写入端点草稿。</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto px-5 py-4">
            <FieldSection title="WireGuard" action={<SingBoxDocs page="endpoint/wireguard" />}>
              {!legacy && row('tag')}
              {row('address')}
              {row('port')}
              {row('public_key')}
              <SecretField id="peer-pre_shared_key" label="pre_shared_key" secret="预共享密钥" width={width}
                value={value.pre_shared_key} error={errors.pre_shared_key} onChange={next => change('pre_shared_key', next)} />
              {legacy && row('allowed_ips')}
              {row('persistent_keepalive_interval')}
              <Field orientation="horizontal" className="@container flex-wrap justify-between gap-x-3 gap-y-1.5 py-2.5">
                <FieldLabel htmlFor="peer-reserved-0" className="font-mono text-[13px]">reserved</FieldLabel>
                <div className={width}>
                  <div className="grid grid-cols-3 gap-2">
                    {value.reserved.map((byte, index) => (
                      <Input key={index} id={'peer-reserved-' + index} aria-label={'reserved ' + (index + 1)}
                        type="number" inputMode="numeric" min={0} max={255} value={byte} aria-invalid={!!errors.reserved}
                        className="bg-background font-mono text-[13px]" onChange={event =>
                          change('reserved', value.reserved.map((v, i) => i === index ? event.target.value : v))} />
                    ))}
                  </div>
                  {errors.reserved && <p role="alert" className="mt-1 text-xs text-destructive">{errors.reserved}</p>}
                </div>
              </Field>
            </FieldSection>
          </div>
          <DialogFooter className="flex-row justify-end border-t px-5 py-3.5">
            <DialogClose render={<Button type="button" variant="outline" />}>取消</DialogClose>
            <Button type="submit">{peer ? '确定' : '添加'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function Peers({ value, error, onChange }: {
  value: WireGuardPeer[]
  error?: string
  onChange: (next: WireGuardPeer[]) => void
}) {
  const [editing, setEditing] = useState<number | null>(null)
  const legacy = value.some(peer => peer.allowed_ips != null)
  const rows = value.map((peer, index) => ({ id: peer.public_key, peer, index }))
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <h3 className="font-mono text-[13px] font-semibold">peers</h3>
        <div className="flex items-center gap-2">
          {legacy && (
            <AlertDialog>
              <AlertDialogTrigger render={<Button variant="outline" size="sm" type="button" />}>改用对等方标签</AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>改用对等方标签？</AlertDialogTitle>
                  <AlertDialogDescription>
                    将从所有对等方移除 allowed_ips。未指定 peer 的连接将使用第一个对等方。保存端点后生效。
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>取消</AlertDialogCancel>
                  <AlertDialogAction onClick={() => onChange(value.map(peer => {
                    const next = { ...peer }
                    delete next.allowed_ips
                    return next
                  }))}>确定</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
          <SingBoxDocs page="endpoint/wireguard" />
        </div>
      </div>
      <SectionTable label="对等方" showEdit sections={rows} minWidth="min-w-[540px]"
        columns={['address', { title: 'port', width: 'w-20' }, 'public_key', legacy ? 'allowed_ips' : 'tag']}
        cells={({ peer }) => [peer.address || '—', peer.port ? String(peer.port) : '—', peer.public_key, legacy ? list(peer.allowed_ips).join(', ') : peer.tag || '—']}
        onOpen={row => setEditing(row?.index ?? value.length)}
        onDelete={row => onChange(value.filter((_, index) => index !== row.index))} />
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
      {editing !== null && (
        <PeerDialog peer={value[editing] ?? null} others={value.filter((_, i) => i !== editing)}
          onClose={() => setEditing(null)} onSave={next => {
            onChange([...value.slice(0, editing), next, ...value.slice(editing + 1)])
            setEditing(null)
          }} />
      )}
    </section>
  )
}
