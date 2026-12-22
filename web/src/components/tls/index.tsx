import { FieldsDialogRow } from '@/components/fields-dialog'
import type { ClientFieldsProps } from '@/hooks/use-client-rows'
import { tlsErrors, type TlsGroups } from '@/lib/tls'

import { TlsBasic } from './basic'
import { ServerCertificate } from './certificate'
import { ClientCertificate } from './client-certificate'
import { TlsConnection } from './connection'
import { EchFields } from './ech'
import { RealityFields } from './reality'
import { UtlsFields } from './utls'

type TlsProps = ClientFieldsProps & {
  required?: boolean
  groups?: TlsGroups
}

export function TlsFields({ required, groups = {}, ...props }: TlsProps) {
  return (
    <div className="grid items-start gap-5 @min-[44rem]:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-5">
        <TlsBasic {...props} required={required} />
        {groups.connection !== false && <TlsConnection {...props} />}
      </div>
      <div className="flex min-w-0 flex-col gap-5 empty:hidden">
        {groups.ech !== false && <EchFields {...props} />}
        {groups.utls !== false && <UtlsFields {...props} />}
        {groups.reality !== false && <RealityFields {...props} />}
        {groups.certificate !== false && <ServerCertificate {...props} />}
        {groups.clientCertificate !== false && <ClientCertificate {...props} />}
      </div>
    </div>
  )
}

type RowProps = Omit<TlsProps, 'errors'> & { id: string; invalid: boolean }

export function TlsFieldsRow({ required, groups, ...props }: RowProps) {
  return (
    <FieldsDialogRow {...props} label="TLS" validate={(value) => tlsErrors(value, groups)}>
      {(fields) => <TlsFields {...fields} required={required} groups={groups} />}
    </FieldsDialogRow>
  )
}
