import type { ReactNode } from 'react'

import { DialFieldsRow } from '@/components/dial-fields'
import { dialChoices } from '@/lib/dns-choices'
import type { EndpointContext } from '@/pages/endpoints/config'
import { DerpServers } from '@/pages/endpoints/tailscale/derp-servers'
import { FieldPair, FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { SecretField } from '@/components/secret-field'
import type { OptionErrors } from '@/lib/client-fields'
import type { TailscaleTab, TailscaleValues } from '@/pages/endpoints/tailscale/config'

const width = 'w-full @min-[19rem]:w-[calc(100%-8rem)]'
const basicWidth = 'w-full @min-[24rem]:w-[calc(100%-9rem)]'
const full = 'w-full @min-[28rem]:w-[calc(100%-13.5rem)]'
const listLabels = { advertise_routes: '地址段', advertise_tags: '标签', relay_server_static_endpoints: '地址' }

export function TailscaleFields({ value, onChange, tab, errors, typeField, profile, section }: Pick<EndpointContext, 'profile' | 'section'> & {
  value: TailscaleValues
  onChange: (next: TailscaleValues) => void
  tab: TailscaleTab
  errors: OptionErrors
  typeField: ReactNode
}) {
  const row = (key: Exclude<keyof TailscaleValues, 'dial' | 'auth_key' | 'derp_servers' | 'derp_dialer' | 'wireguard_dialer'>, size = width) => (
    <OptionField id={'ts-' + key} label={key} value={value[key]} width={size}
      itemLabel={key in listLabels ? listLabels[key as keyof typeof listLabels] : undefined}
      inputProps={{ required: key === 'tag', autoComplete: 'off', spellCheck: false }}
      inputType={['derp_region', 'listen_port', 'relay_server_port', 'system_interface_mtu', 'udp_timeout'].includes(key) ? 'number' : 'text'}
      unit={key === 'udp_timeout' ? '秒' : undefined}
      invalid={!!errors[key]} error={errors[key]} onChange={next => onChange({ ...value, [key]: next })} />
  )
  const docs = <SingBoxDocs page="endpoint/tailscale" />

  if (tab === 'general') return (
    <FieldSection title="Tailscale" action={docs}>
      <FieldPair>{typeField}{row('tag', basicWidth)}</FieldPair>
      {row('hostname', basicWidth)}
      <SecretField id="ts-auth_key" label="auth_key" secret="认证密钥" width={basicWidth}
        value={value.auth_key} onChange={auth_key => onChange({ ...value, auth_key })} />
      {row('control_url', basicWidth)}
      {row('state_directory', basicWidth)}
      <FieldPair>{row('ephemeral')}{row('on_demand')}</FieldPair>
    </FieldSection>
  )

  if (tab === 'routes') return (
    <FieldSection title="路由" action={docs}>
      <FieldPair>{row('accept_routes')}{row('advertise_exit_node')}</FieldPair>
      {row('exit_node', full)}
      {row('exit_node_allow_lan_access')}
      {row('advertise_routes', full)}
      {row('advertise_tags', full)}
    </FieldSection>
  )

  const dialer = (key: 'derp_dialer' | 'wireguard_dialer') => (
    <>
      <DialFieldsRow id={'ts-' + key} label={key} {...dialChoices(profile, section)}
        value={value[key]} invalid={false} onChange={next => onChange({ ...value, [key]: next })} />
      {errors[key] && <p role="alert" className="py-1 text-xs text-destructive">{errors[key]}</p>}
    </>
  )

  if (tab === 'derp') return (
    <>
      <FieldSection title="DERP" action={docs}>
        {row('derp_region', full)}
        {row('disable_control_derp_servers')}
        {dialer('derp_dialer')}
      </FieldSection>
      <DerpServers value={value.derp_servers} onChange={derp_servers => onChange({ ...value, derp_servers })} />
    </>
  )

  if (tab === 'network') return (
    <>
      <FieldSection title="网络" action={docs}>
        <FieldPair>{row('listen_port')}{row('udp_timeout')}</FieldPair>
        {dialer('wireguard_dialer')}
        {row('system_interface')}
        {value.system_interface && (
          <FieldPair>
            {row('system_interface_name', full)}
            {row('system_interface_mtu', full)}
          </FieldPair>
        )}
      </FieldSection>
      <FieldSection title="中继服务器">
        {row('relay_server_port', 'w-full @min-[30rem]:w-[calc(100%-16rem)]')}
        {row('relay_server_static_endpoints', 'w-full @min-[30rem]:w-[calc(100%-16rem)]')}
      </FieldSection>
    </>
  )

  return (
    <FieldSection title="服务" action={docs}>
      {row('ssh_server')}
      {value.ssh_server && (
        <>
          {row('disable_pty')}
          {row('disable_sftp')}
          {row('disable_forwarding')}
        </>
      )}
      {row('taildrop_directory', full)}
    </FieldSection>
  )
}
