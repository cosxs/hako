import { useState } from 'react'
import { z } from 'zod'

import { FieldPair, FieldSection, OptionField } from '@/components/fields'
import { SectionTable } from '@/components/tables/section-table'
import { TlsFieldsRow } from '@/components/tls'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { mergeDraft, text } from '@/lib/config'
import { tlsOptions } from '@/lib/tls'
import { validInteger } from '@/pages/endpoints/config'
import type { DerpServer } from '@/sing-box/config'

const host = z.union([z.ipv4(), z.ipv6(), z.hostname()])

function serverValues(item: DerpServer) {
  const v = typeof item === 'string' ? { server: item } : item
  return { server: v.server, server_port: text(v.server_port), stun_port: text(v.stun_port), tls: { ...v.tls } }
}

function options(v: ReturnType<typeof serverValues>) {
  return { server: v.server.trim(), server_port: Number(v.server_port) || undefined,
    stun_port: Number(v.stun_port) || undefined, tls: tlsOptions(v.tls) }
}

function ServerDialog({ item, close, save }: { item?: DerpServer; close: () => void; save: (next: DerpServer) => void }) {
  const [original] = useState(() => serverValues(item ?? ''))
  const [value, setValue] = useState(original)
  const [submitted, setSubmitted] = useState(false)
  const errors: Record<string, string> = {}
  if (!host.safeParse(value.server.trim()).success) errors.server = '请填写 IP 地址或域名'
  for (const key of ['server_port', 'stun_port'] as const)
    if (!validInteger(value[key], 65535)) errors[key] = '请填写 0 到 65535 之间的整数'

  const row = (key: 'server' | 'server_port' | 'stun_port', placeholder?: string) => (
    <OptionField id={'derp-' + key} label={key} value={value[key]} placeholder={placeholder}
      inputType={key === 'server' ? 'text' : 'number'} inputProps={{ required: key === 'server' }}
      invalid={submitted && !!errors[key]} error={submitted ? errors[key] : undefined}
      onChange={next => setValue({ ...value, [key]: next })} />
  )
  return (
    <Dialog open onOpenChange={open => { if (!open) close() }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{item ? '编辑 DERP 服务器' : '添加 DERP 服务器'}</DialogTitle>
          <DialogDescription className="sr-only">确认后写入端点草稿。</DialogDescription>
        </DialogHeader>
        <form noValidate className="@container flex flex-col gap-4" onSubmit={event => {
          event.preventDefault()
          event.stopPropagation()
          setSubmitted(true)
          if (Object.keys(errors).length) return
          const next = options(value)
          if (typeof item === 'object') save(mergeDraft(item, options(original), next) as DerpServer)
          else save(next.server_port || next.stun_port || next.tls ? next : next.server)
        }}>
          <FieldSection title="DERP">
            {row('server')}
            <FieldPair>{row('server_port', '443')}{row('stun_port', '3478')}</FieldPair>
            <TlsFieldsRow id="derp-tls" required value={value.tls} invalid={false}
              onChange={tls => setValue({ ...value, tls })} />
          </FieldSection>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>取消</DialogClose>
            <Button type="submit">确定</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function DerpServers({ value, onChange }: { value: DerpServer[]; onChange: (servers: DerpServer[]) => void }) {
  const [editing, setEditing] = useState<number | null>(null)
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h3 className="font-mono text-[13px] font-semibold">derp_servers</h3>
      <SectionTable label="DERP 服务器" showEdit sections={value.map((v, index) => ({ id: String(index), index, ...serverValues(v) }))}
        columns={['server', 'server_port', 'stun_port']}
        cells={row => [row.server, row.server_port || '443', row.stun_port || '3478']}
        onOpen={row => setEditing(row?.index ?? value.length)}
        onDelete={row => onChange(value.filter((_, i) => i !== row.index))} />
      {editing !== null && <ServerDialog item={value[editing]} close={() => setEditing(null)} save={next => {
        onChange([...value.slice(0, editing), next, ...value.slice(editing + 1)])
        setEditing(null)
      }} />}
    </section>
  )
}
