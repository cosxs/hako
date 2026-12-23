import type { OutboundReference } from '@/sing-box/shared/dial'

type SourceNode = { tag: string; name: string; hidden?: boolean; endpoint?: string }
export type GroupState = {
  members: Record<string, OutboundReference[]>
  nodes: Record<string, SourceNode[]>
}
