import { AuthUsers } from '@/components/auth-users'
import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { ListenFields } from '@/components/listen-fields'
import { authUserErrors } from '@/lib/auth-users'
import type { Device } from '@/lib/takeover'
import { listenerValues, TPROXY_NETWORKS, type ListenerErrors, type ListenerValues } from '@/pages/takeover/listeners/config'

const width = 'w-full @min-[28rem]:w-[calc(100%-13.5rem)] @min-[34rem]:w-3/5'
const names = { mixed: 'Mixed', tproxy: 'TProxy' }

export function ListenerFields({ tab, value, device, creating, submitted, errors, onChange, onTypeChange }: {
  tab: string
  value: ListenerValues
  device: Device
  creating: boolean
  submitted: boolean
  errors: ListenerErrors
  onChange: (value: ListenerValues) => void
  onTypeChange: (value: ListenerValues) => void
}) {
  const { type } = value
  if (tab === 'listen') return (
    <ListenFields value={value.listener} timeoutFormat={value.timeoutFormat}
      errors={errors.listener} onChange={(listener) => onChange({ ...value, listener })} />
  )
  if (tab !== 'general') return null
  return (
    <>
      <FieldSection title={names[type]} action={<SingBoxDocs page={`inbound/${type}`} />}>
        {creating && (
          <OptionField id="takeover-type" label="type" width={width} value={type} choices={names} invalid={false}
            onChange={next => onTypeChange(listenerValues(device, null, next === 'tproxy' ? 'tproxy' : 'mixed'))} />
        )}
        <OptionField id="takeover-tag" label="tag" width={width} value={value.tag}
          invalid={!!errors.tag} error={errors.tag} onChange={next => onChange({ ...value, tag: String(next) })} />
        {type === 'tproxy' && (
          <>
            <OptionField id="takeover-network" label="network" width={width} value={value.network}
              choices={TPROXY_NETWORKS} invalid={!!errors.network} error={errors.network}
              onChange={(next) => onChange({ ...value, network: String(next) })} />
            <p className="py-2.5 text-xs text-muted-foreground">TProxy 仅监听端口。请自行配置 OpenWrt 防火墙和策略路由。</p>
          </>
        )}
      </FieldSection>
      {type === 'mixed' && (
        <AuthUsers value={value.users} onChange={users => onChange({ ...value, users })}
          errors={submitted && value.users ? authUserErrors(value.users) : undefined} />
      )}
    </>
  )
}
