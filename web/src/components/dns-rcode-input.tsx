import { SuggestionInput } from '@/components/suggestion-input'
import { DNS_RCODES } from '@/lib/dns-rcode'

export function DnsRcodeInput({ id, value, invalid, onChange }: {
  id: string
  value: string
  invalid: boolean
  onChange: (value: string) => void
}) {
  return (
    <SuggestionInput id={id} triggerLabel="选择响应码" items={DNS_RCODES} value={value}
      aria-invalid={invalid} onChange={next => onChange(next.toUpperCase())} />
  )
}
