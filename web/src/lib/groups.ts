type SourceNode = { tag: string; name: string; hidden?: boolean; endpoint?: string }
export type GroupState = {
  members: Record<string, string[]>
  nodes: Record<string, SourceNode[]>
}
