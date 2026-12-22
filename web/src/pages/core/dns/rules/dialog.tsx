import { useState } from 'react'

import { DnsRcodeInput } from '@/components/dns-rcode-input'
import { FieldRow, FieldSection, OptionField, SingBoxDocs, TextInput } from '@/components/fields'
import { RuleMatches } from '@/components/rules/rule-matches'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { list } from '@/lib/config'
import { dnsConfigServerChoices, dnsServers } from '@/lib/dns-choices'
import { parseRcode } from '@/lib/dns-rcode'
import { label, type Profile } from '@/lib/policy'
import type { DnsRow, DnsRule } from '@/pages/core/dns/rules/config'
import {
  actionFields, actionOf, changeAction, DNS_ACTIONS, dnsMatches, dnsRowError,
  dnsRulesError, RECORD_FIELDS, responseChoices, SWITCH_FIELDS,
} from '@/pages/core/dns/rules/editor'

const width = 'w-full @min-[20rem]:w-[calc(100%-13rem)] @min-[26rem]:w-1/2'
const choices = (values: string[]): Record<string, string> => Object.fromEntries(values.map((v) => [v, v]))
const actions = choices(DNS_ACTIONS)
const methods = choices(['default', 'drop'])

function DnsAction({ rule, servers, onChange }: {
  rule: DnsRule
  servers: Record<string, string>
  onChange: (rule: DnsRule) => void
}) {
  const selects: Record<string, Record<string, string>> = { action: actions, server: servers, method: methods }
  function change(key: string, value: string | boolean | string[]) {
    if (key === 'action') return onChange(changeAction(rule, String(value)))
    const next = { ...rule }
    if (value === false || value === '') delete next[key]
    else next[key] = value
    if (key === 'method' && value === 'drop') delete next.no_drop
    if (key === 'remove_client_subnet' && value) delete next.client_subnet
    if (key === 'race' && value) delete next.speculative
    if (key === 'speculative' && value) delete next.race
    onChange(next)
  }
  function field(key: string) {
    if (key === 'no_drop' && rule.method === 'drop') return null
    if (key === 'client_subnet' && rule.remove_client_subnet) return null
    if (key === 'rcode') {
      const value = String(rule.rcode ?? 'NOERROR')
      return (
        <Field key={key} orientation="horizontal" className="@container flex-wrap justify-between gap-x-3 gap-y-1.5 py-2.5">
          <FieldLabel htmlFor="dns-rule-rcode" className="font-mono text-[13px]">rcode</FieldLabel>
          <div className={width}>
            <DnsRcodeInput id="dns-rule-rcode" value={value} invalid={!!value && parseRcode(value) === undefined}
              onChange={(rcode) => onChange({ ...rule, rcode })} />
          </div>
        </Field>
      )
    }
    const fallback = key === 'action' ? actionOf(rule) : key === 'method' ? 'default' : ''
    const value = SWITCH_FIELDS.includes(key) ? !!rule[key] : RECORD_FIELDS.includes(key) ? list(rule[key]) : String(rule[key] ?? fallback)
    return (
      <OptionField key={key} id={`dns-rule-${key}`} label={key} width={width} value={value} invalid={false}
        choices={selects[key]} itemLabel="记录" inputType={key === 'rewrite_ttl' ? 'number' : undefined}
        onChange={(next) => change(key, next)} />
    )
  }
  return (
    <FieldSection title="动作" action={<SingBoxDocs page="dns/rule_action" />}>
      {field('action')}
      {actionFields(rule).map(field)}
    </FieldSection>
  )
}

export type DnsEditor = { index: number; row: DnsRow; insert: boolean }

export function DnsRuleDialog({ profile, rows, editor, pending, onSave, onClose }: {
  profile: Profile
  rows: DnsRow[]
  editor: DnsEditor
  pending: boolean
  onSave: (next: DnsRow[]) => void
  onClose: () => void
}) {
  const [revision] = useState(profile.revision)
  const { row, index, insert } = editor
  const [rule, setRule] = useState(row.rule)
  const [comment, setComment] = useState(row.comment)
  const [error, setError] = useState('')
  const servers = choices(dnsServers(profile).map(label))
  const configServers = dnsConfigServerChoices(profile)
  const refs = {
    network: { tcp: 'tcp', udp: 'udp' },
    match_response: responseChoices(rows.slice(0, index)),
    preferred_by: configServers,
    dns_server_address: configServers,
    dns_search_domain: configServers,
  }

  function submit() {
    if (profile.revision !== revision) return setError('配置已发生变化，请重新打开')
    const result = { ...rule }
    for (const key of ['tag', 'timeout', 'client_subnet', 'rcode']) {
      if (typeof result[key] !== 'string') continue
      const text = result[key].trim()
      if (text) result[key] = text
      else delete result[key]
    }
    for (const key of RECORD_FIELDS) {
      if (!Array.isArray(result[key])) continue
      const lines = list(result[key]).map((line) => line.trim()).filter(Boolean)
      if (lines.length) result[key] = lines
      else delete result[key]
    }
    const invalid = dnsRowError(result)
    if (invalid) return setError(invalid)
    if (result.rcode != null) result.rcode = parseRcode(result.rcode)
    if (result.rewrite_ttl != null) result.rewrite_ttl = Number(result.rewrite_ttl)
    const next = [...rows]
    next.splice(index, insert ? 0 : 1, { ...row, rule: result, comment })
    const message = dnsRulesError(profile, next)
    if (message) return setError(message)
    onSave(next)
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[960px]">
        <DialogHeader className="border-b px-6 pt-5 pb-3.5">
          <DialogTitle>
            {row.builtin ? '编辑内置 DNS 规则' : `${insert ? '新增' : '编辑'} DNS ${rule.type === 'logical' ? '逻辑规则' : '普通规则'}`}
          </DialogTitle>
          <DialogDescription className="sr-only">保存后立即生效。</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 items-start gap-6 overflow-y-auto px-6 py-5 md:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-5">
            <RuleMatches matches={dnsMatches} profile={profile} rule={rule} choices={refs} onChange={(next) => { setRule(next); setError('') }} />
            <FieldSection title="杂项">
              <FieldRow label="注释" htmlFor="dns-rule-comment" wide>
                <TextInput id="dns-rule-comment" value={comment} onChange={setComment} />
              </FieldRow>
            </FieldSection>
          </div>
          <DnsAction rule={rule} servers={servers} onChange={(next) => { setRule(next); setError('') }} />
        </div>
        {error && <p role="alert" className="px-6 pb-3 text-sm text-destructive">{error}</p>}
        <DialogFooter className="border-t px-6 py-3.5">
          <DialogClose render={<Button type="button" variant="outline" disabled={pending} />}>取消</DialogClose>
          <Button type="button" disabled={pending} onClick={submit}>{pending && <Spinner />}保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
