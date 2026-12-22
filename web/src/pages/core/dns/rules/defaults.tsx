import type { ReactNode } from 'react'

import { BuiltinRulesDialog } from '@/components/rules/builtin-rules-dialog'
import type { Profile } from '@/lib/policy'
import type { BuiltinDnsRow, DnsRow } from '@/pages/core/dns/rules/config'
import { actionOf, dnsRulesError, matchSummary } from '@/pages/core/dns/rules/editor'

export function DnsRuleDefaults({ profile, builtin, defaults, count, pending, onEdit, onRestore, onClose, children }: {
  profile: Profile
  builtin: BuiltinDnsRow[]
  defaults: DnsRow[]
  children: ReactNode
  onEdit: (item: BuiltinDnsRow) => void
  count: number | null
  pending: boolean
  onRestore: (rows: DnsRow[]) => void
  onClose: () => void
}) {
  return (
    <BuiltinRulesDialog
      kind="dns"
      builtin={builtin.map((item) => ({
        id: item.row.id, enabled: item.row.enabled, comment: item.row.comment,
        summary: matchSummary(item.row.rule), action: actionOf(item.row.rule), target: String(item.row.rule.server ?? ''),
        onEdit: () => onEdit(item),
      }))}
      count={count}
      defaultCount={defaults.length}
      problem={dnsRulesError(profile, defaults)}
      pending={pending}
      onClose={onClose}
      onRestore={() => onRestore(defaults)}
    >
      {children}
    </BuiltinRulesDialog>
  )
}
