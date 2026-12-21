import { useQuery } from '@tanstack/react-query'
import { ChevronDownIcon } from 'lucide-react'
import { useId, useState } from 'react'

import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { devicesQuery } from '@/lib/hako'
import type { ListenErrors, ListenValues } from '@/lib/listen'
import { cn } from '@/lib/utils'

type ListenFieldsProps = {
  value: ListenValues
  onChange: (value: ListenValues) => void
  errors?: ListenErrors
  inputWidth?: string
  advanced?: 'collapsible' | 'visible' | 'hidden'
  // Standalone listeners can edit the timeout here. Inbounds with a UDP
  // NAT editor keep that field in the dialog instead.
  showUdpTimeout?: boolean
}

export function ListenFields({ value, onChange, errors, inputWidth, advanced = 'collapsible', showUdpTimeout = false }: ListenFieldsProps) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const hasAdvancedError = Object.keys(errors ?? {}).some((key) =>
    key !== 'listen' && key !== 'listen_port' && (showUdpTimeout || key !== 'udp_timeout'))
  const open = advanced === 'visible' || (advanced === 'collapsible' && (expanded || hasAdvancedError))
  const devices = useQuery({ ...devicesQuery, enabled: open })

  function row(key: keyof ListenValues) {
    const current = value[key]
    const inputId = `${id}-${key}`
    const error = errors?.[key]
    const update = (next: string | boolean) => onChange({ ...value, [key]: next })
    return (
      <Field orientation="horizontal" className="@container flex-wrap justify-between gap-x-3 gap-y-1.5 py-2">
        <FieldLabel htmlFor={inputId} className="min-w-0 font-mono text-[13px] [overflow-wrap:anywhere]">
          {key}
        </FieldLabel>
        {typeof current === 'boolean' ? (
          <Switch id={inputId} checked={current} onCheckedChange={update} />
        ) : (
          <div className={inputWidth ?? 'w-full @min-[19rem]:w-[calc(100%-12.5rem)]'}>
            <Input
              id={inputId}
              className="bg-background font-mono text-[13px]"
              value={current}
              onChange={(event) => update(event.target.value)}
              aria-invalid={!!error}
              aria-describedby={error ? `${inputId}-error` : undefined}
              inputMode={key === 'listen_port' ? 'numeric' : undefined}
              list={key === 'bind_interface' ? `${id}-devices` : undefined}
              autoComplete="off"
              spellCheck={false}
            />
            {key === 'bind_interface' && (
              <datalist id={`${id}-devices`}>
                <option value="lo" />
                {devices.data?.map(([device, label]) => <option key={device} value={device} label={label} />)}
              </datalist>
            )}
            {error && <p id={`${inputId}-error`} role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
          </div>
        )}
      </Field>
    )
  }

  return (
    <>
      {row('listen')}
      {row('listen_port')}
      {advanced === 'collapsible' && (
        <button
          type="button"
          aria-expanded={open}
          disabled={hasAdvancedError}
          aria-controls={`${id}-advanced`}
          className="flex w-full items-center justify-between gap-2 py-3 text-[13px] font-medium outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setExpanded(!open)}
        >
          高级监听设置
          <ChevronDownIcon aria-hidden="true" className={cn('size-4 text-muted-foreground transition-transform', open && 'rotate-180')} />
        </button>
      )}
      {advanced !== 'hidden' && (
        <div id={`${id}-advanced`} className="divide-y" hidden={!open}>
          {row('bind_interface')}
          {row('routing_mark')}
          {row('reuse_addr')}
          {row('netns')}
          {row('tcp_fast_open')}
          {row('tcp_multi_path')}
          {row('disable_tcp_keep_alive')}
          {row('tcp_keep_alive')}
          {row('tcp_keep_alive_interval')}
          {row('udp_fragment')}
          {showUdpTimeout && row('udp_timeout')}
          {row('detour')}
        </div>
      )}
    </>
  )
}
