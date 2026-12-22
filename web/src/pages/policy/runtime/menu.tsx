import { DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu'
import type { DelayTarget } from '@/pages/policy/runtime/api'
import { LatencyBadge } from '@/pages/policy/runtime/latency'
import { usePolicyRuntime } from '@/pages/policy/runtime/use-runtime'

export function TestItem({ target, testingAll = false }: { target: DelayTarget; testingAll?: boolean }) {
  const { runtime, group, testing, test } = usePolicyRuntime()
  const available = 'node' in target ? runtime?.available && runtime.names.includes(target.node) && !group(target.node) : group(target.group)
  const busy = testingAll || testing('node' in target ? target.node : target.group)
  return (
    <DropdownMenuItem disabled={!available || busy} closeOnClick={false} onClick={() => test(target)}>
      {busy ? '测试中…' : '测试延迟'}
    </DropdownMenuItem>
  )
}

// the current outbound of a running group, shortened
export function Now({ tag }: { tag: string }) {
  const { runtime, group } = usePolicyRuntime()
  const now = group(tag)?.now
  if (now) return <span className="truncate text-muted-foreground">{now}</span>
  const stopped = runtime && !runtime.available && runtime.reason === 'not_running'
  return <span className="text-muted-foreground">{stopped ? '未运行' : '-'}</span>
}

// the members of a running group, with their delays; a manual group is
// switched here, an auto group picks by itself.
export function Members({ tag }: { tag: string }) {
  const { runtime, group: groupOf, delay, testing, select } = usePolicyRuntime()
  const group = groupOf(tag)

  if (!group) {
    const stopped = runtime && !runtime.available && runtime.reason === 'not_running'
    return <p className="px-2 py-1.5 text-sm text-muted-foreground">{stopped ? '服务未运行，没有成员可选。' : '应用后才有成员可选。'}</p>
  }

  const auto = group.type !== 'selector'
  const busy = testing(tag)

  return (
    <DropdownMenuRadioGroup value={group.now} onValueChange={(value: string) => select(tag, value)}>
      {group.all.map((member) => (
        <DropdownMenuRadioItem key={member} value={member} disabled={auto} closeOnClick>
          <span className="flex-1 truncate">{member}</span>
          <LatencyBadge delay={delay(member)} testing={busy} />
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  )
}
