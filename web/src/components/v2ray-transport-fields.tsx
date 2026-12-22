import { useId } from 'react'

import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { nodeInput, nodePatch, type NodeValues, type NodePatch } from '@/lib/node-draft'
import { V2RAY_FIELDS } from '@/lib/v2ray-transport'

const messages: Record<string, string> = {
  type: '请选择传输类型',
  host: '请填写有效的主机名',
  headers: '请使用 Name: value 格式',
  idle_timeout: '请填写带单位的非负时长，如 30s',
  ping_timeout: '请填写带单位的非负时长，如 15s',
  max_early_data: '请填写 0 到 4294967295 之间的整数',
}

export function V2RayTransportFields({ values, invalid, onChange }: {
  values: NodeValues
  invalid: Record<string, string>
  onChange: (patch: NodePatch) => void
}) {
  const id = useId()
  return (
    <FieldSection title="V2Ray 传输层" action={<SingBoxDocs page="shared/v2ray-transport" />}>
      {V2RAY_FIELDS.filter((field) => field.show(values)).map((field) => {
        const { key, label, choices } = field
        return (
          <OptionField key={key} id={id + '-' + key} label={label}
            width="w-full @min-[22rem]:w-[calc(100%-12.5rem)] @min-[42rem]:w-2/3"
            value={nodeInput(values, field)}
            choices={choices && Object.fromEntries(choices)}
            inputType={label === 'max_early_data' ? 'number' : undefined}
            itemLabel={label === 'headers' ? '请求头' : '主机'}
            invalid={key in invalid} error={messages[label]}
            onChange={(input) => onChange(nodePatch(values, field, input))} />
        )
      })}
    </FieldSection>
  )
}
