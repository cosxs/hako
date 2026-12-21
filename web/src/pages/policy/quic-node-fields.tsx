import { label, type Profile } from '@/lib/policy'
import { QUIC_NODE_FIELDS, usesRealm } from '@/lib/quic-nodes'
import { OptionField, SingBoxDocs } from '@/pages/core/fields'
import { NodeSecret, type NodeFieldProps } from '@/pages/policy/node-controls'
import { FieldSection } from '@/pages/rules/form'

const fields = Object.fromEntries(QUIC_NODE_FIELDS.map((field) => [field.key, field]))
export const quicWidth = 'w-full @min-[20rem]:w-[calc(100%-10.5rem)]'
const layout = 'grid grid-cols-1 items-start gap-5 md:grid-cols-2'

export function QuicNodeField({ name, choices, width = quicWidth, ...props }: NodeFieldProps & {
  name: string
  choices?: Record<string, string>
  width?: string
}) {
  const { values, invalid, onChange } = props
  const field = fields[name]
  if (!field.show(values)) return null
  if (field.kind === 'password') return <NodeSecret {...props} name={name} title={field.label} width={width} />
  const input = (
    <OptionField id={'node-' + name} label={field.label} width={width}
      value={field.kind === 'switch' ? values[name] === '1' : values[name]}
      inputType={field.unit ? 'number' : undefined} unit={field.unit}
      itemLabel={name === 'realm_stun_servers' ? 'STUN 服务器' : '端口范围'}
      choices={choices ?? (field.choices && Object.fromEntries(field.choices))}
      invalid={name in invalid} error={invalid[name]}
      onChange={(next) => onChange({ [name]: typeof next === 'boolean' ? (next ? '1' : '') : next })} />
  )
  return field.disabled
    ? <fieldset className="min-w-0 disabled:opacity-50" disabled={field.disabled(values)}>{input}</fieldset>
    : input
}

export function ObfsFields(props: NodeFieldProps) {
  return (
    <div className={layout}>
      <FieldSection title="混淆" action={<SingBoxDocs page="outbound/hysteria2" />}>
        <QuicNodeField {...props} name="obfs_type" />
        <QuicNodeField {...props} name="obfs_password" />
      </FieldSection>
      {props.values.obfs_type === 'gecko' && (
        <FieldSection title="Gecko">
          <QuicNodeField {...props} name="obfs_min_packet_size" />
          <QuicNodeField {...props} name="obfs_max_packet_size" />
        </FieldSection>
      )}
    </div>
  )
}

export function RealmFields({ profile, ...props }: NodeFieldProps & { profile: Profile }) {
  const clients = profile.sections.filter((item) => item['.type'] === 'http_client' && item.enabled !== '0')
  const choices = Object.fromEntries([['', '默认 HTTP 客户端'], ...clients.map((item) => [item['.name'], label(item)])])
  return (
    <div className={layout}>
      <FieldSection title="Realm" action={<SingBoxDocs page="outbound/hysteria2" />}>
        <QuicNodeField {...props} name="realm_server_url" />
        <QuicNodeField {...props} name="realm_token" />
        <QuicNodeField {...props} name="realm_realm_id" />
        <QuicNodeField {...props} name="realm_stun_servers" />
      </FieldSection>
      {usesRealm(props.values) && (
        <div className="flex min-w-0 flex-col gap-5">
          <FieldSection title="网络">
            <QuicNodeField {...props} name="realm_ip_version" />
            <QuicNodeField {...props} name="realm_http_client" choices={choices} />
          </FieldSection>
          {props.values.realm_ip_version !== '6' && (
            <FieldSection title="port_mapping">
              <QuicNodeField {...props} name="realm_port_mapping_enabled" />
              <QuicNodeField {...props} name="realm_port_mapping_timeout" />
              <QuicNodeField {...props} name="realm_port_mapping_lifetime" />
            </FieldSection>
          )}
        </div>
      )}
    </div>
  )
}
