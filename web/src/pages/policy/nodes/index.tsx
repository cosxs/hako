import { useWindowRows } from '@/hooks/use-window-rows'
import { useMemo, useState } from 'react'

import { AddTile, Section, SectionAction, Tile } from '@/components/layout/tiles'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { useSave } from '@/hooks/use-save'
import { setExtra } from '@/lib/config'
import { applyEdits } from '@/api/config'
import type { GroupState } from '@/lib/groups'
import { isGroup, label, NODE_PROTOCOLS, NODE_TYPES, type OutboundItem } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { OutboundActions, OutboundDialogs, type DialogState } from '@/pages/policy/dialogs'
import { LatencyText } from '@/pages/policy/runtime/latency'
import { TestItem } from '@/pages/policy/runtime/menu'
import { usePolicyRuntime } from '@/pages/policy/runtime/use-runtime'

// the tag of the group the Global mode uses, which holds every node:
// testing it tests them all
function globalTag(profile: Profile | undefined) {
  const section = profile?.outbounds.find((item) => item.id === profile.globalGroup)
  return section ? label(section) : null
}

export function NodesSection({ profile, state }: { profile?: Profile; state?: GroupState }) {
  const { group, delay, testing, test } = usePolicyRuntime()
  const [dialog, setDialog] = useState<DialogState>(null)
  const nodes = useMemo(() => profile?.outbounds.filter((section) => !isGroup(section) && !section.extra.hidden) ?? [], [profile])
  const toggle = useSave(
    (node: OutboundItem) => applyEdits(profile!, setExtra(node, { enabled: !node.extra.enabled })),
    null, undefined, { outbounds: true },
  )
  const all = globalTag(profile)
  const busy = all ? testing(all) : false

  const windowed = useWindowRows<HTMLDivElement>(nodes.length + 1, 'grid')
  return (
    <Section
      grid={{ ref: windowed.ref, style: { paddingTop: windowed.before, paddingBottom: windowed.after } }}
      title="节点"
      action={
        <SectionAction busy={busy} disabled={!all || !group(all) || nodes.some((node) => testing(label(node)))} onClick={() => all && test({ group: all })}>
          测试全部
        </SectionAction>
      }
    >
      {nodes.slice(windowed.start, windowed.end).map((node) => (
        <Tile
          key={node.id}
          caption={NODE_TYPES[node.value.type] ?? String(node.value.type)}
          name={label(node)}
          foot={!node.extra.enabled ? '已停用' : <LatencyText delay={delay(label(node))} testing={busy || testing(label(node))} />}
        >
          <OutboundActions item={node} disabled={!Object.hasOwn(NODE_PROTOCOLS, node.value.type)} open={setDialog}>
            <DropdownMenuItem disabled={toggle.isPending} onClick={() => toggle.mutate(node)}>
              {!node.extra.enabled ? '启用节点' : '停用节点'}
            </DropdownMenuItem>
          </OutboundActions>
          <DropdownMenuSeparator />
          <TestItem target={{ node: label(node) }} testingAll={busy} />
        </Tile>
      ))}
      {windowed.end > nodes.length && <AddTile label="添加节点" onClick={profile ? () => setDialog({ action: 'add', section: null }) : undefined} />}
      <OutboundDialogs kind="节点" state={state} profile={profile} dialog={dialog} close={() => setDialog(null)} />
    </Section>
  )
}
