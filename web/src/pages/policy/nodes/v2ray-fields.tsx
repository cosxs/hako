import { FieldSection, SingBoxDocs } from '@/components/fields'
import { NodeOption, type NodeFieldProps } from '@/pages/policy/nodes/controls'
import { V2RAY_FIELDS } from '@/pages/policy/nodes/v2ray'

const messages: Record<string, string> = {
  type: '请选择传输类型',
  host: '请填写有效的主机名',
  headers: '请使用 Name: value 格式',
  idle_timeout: '请填写带单位的非负时长，如 30s',
  ping_timeout: '请填写带单位的非负时长，如 15s',
  max_early_data: '请填写 0 到 4294967295 之间的整数',
}

export function V2RayTransportFields(props: NodeFieldProps) {
  return (
    <FieldSection title="V2Ray 传输层" action={<SingBoxDocs page="shared/v2ray-transport" />}>
      {V2RAY_FIELDS.map(({ key, label }) => (
        <NodeOption key={key} name={key} {...props} message={messages[label]}
          width="w-full @min-[22rem]:w-[calc(100%-12.5rem)] @min-[42rem]:w-2/3"
          itemLabel={label === 'headers' ? '请求头' : '主机'} />
      ))}
    </FieldSection>
  )
}
