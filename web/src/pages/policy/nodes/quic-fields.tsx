import { FieldSection, SingBoxDocs } from '@/components/fields'
import { itemsOf } from '@/lib/config'
import { label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { NodeOption, type NodeFieldProps } from '@/pages/policy/nodes/controls'
import { usesRealm } from '@/pages/policy/nodes/quic'

export const quicWidth = 'w-full @min-[20rem]:w-[calc(100%-10.5rem)]'
const layout = 'grid grid-cols-1 items-start gap-5 md:grid-cols-2'

export function QuicNodeField({ name, choices, width = quicWidth, ...props }: NodeFieldProps & {
  name: string
  choices?: Record<string, string>
  width?: string
}) {
  return <NodeOption {...props} name={name} width={width} choices={choices}
    itemLabel={name === 'realm_stun_servers' ? 'STUN 服务器' : '端口范围'} />
}

export function ObfsFields(props: NodeFieldProps) {
  return (
    <div className={layout}>
      <FieldSection title="混淆" action={<SingBoxDocs page="outbound/hysteria2" />}>
        <QuicNodeField {...props} name="obfs_type" />
        <QuicNodeField {...props} name="obfs_password" />
      </FieldSection>
      {props.values.obfs.type === 'gecko' && (
        <FieldSection title="Gecko">
          <QuicNodeField {...props} name="obfs_min_packet_size" />
          <QuicNodeField {...props} name="obfs_max_packet_size" />
        </FieldSection>
      )}
    </div>
  )
}

export function RealmFields({ profile, ...props }: NodeFieldProps & { profile: Profile }) {
  const clients = itemsOf(profile, 'http_client').filter(item => item.extra.enabled)
  const choices = Object.fromEntries([['', '默认 HTTP 客户端'], ...clients.map((item) => [label(item), label(item)])])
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
          {props.values.realm.ip_version !== '6' && (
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
