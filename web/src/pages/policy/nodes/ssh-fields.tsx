import { FieldSection } from '@/components/fields'
import { Textarea } from '@/components/ui/textarea'
import { NodeOption, type NodeFieldProps } from '@/pages/policy/nodes/controls'

const grid = 'grid min-w-0 grid-cols-1 items-start gap-5 md:grid-cols-2'
const width = 'w-full @min-[23rem]:w-[calc(100%-12rem)]'

export function SshFields({ advanced, ...props }: NodeFieldProps & { advanced: boolean }) {
  const { values, onChange } = props
  const option = (key: string, itemLabel?: string) => <NodeOption {...props} name={key} width={width} itemLabel={itemLabel} />
  if (advanced) return (
    <div className={grid}>
      <FieldSection title="主机验证">
        {option('host_key', '主机密钥')}
        {option('host_key_algorithms', '算法')}
      </FieldSection>
      <FieldSection title="客户端与算法">
        {option('client_version')}
        {option('cipher', '算法')}
        {option('mac', '算法')}
        {option('kex_algorithm', '算法')}
      </FieldSection>
    </div>
  )
  return (
    <div className={grid}>
      <FieldSection title="私钥">
        <div className="flex flex-col gap-2 py-3">
          <label htmlFor="node-private_key" className="font-mono text-[13px]">private_key</label>
          <Textarea id="node-private_key" spellCheck={false} autoComplete="off" autoCorrect="off"
            className="max-h-72 min-h-48 bg-background font-mono text-[13px]"
            value={String(values.private_key)} onChange={(event) => onChange({ private_key: event.target.value })} />
        </div>
      </FieldSection>
      <FieldSection title="私钥文件与口令">
        {option('private_key_path')}
        {option('private_key_passphrase')}
      </FieldSection>
    </div>
  )
}
