import { Badge } from '@/components/reui/badge'
import { Spinner } from '@/components/ui/spinner'

function tone(delay: number) {
  if (delay < 300) return { badge: 'success-light', text: 'text-success-foreground dark:text-success' } as const
  if (delay <= 1000) return { badge: 'warning-light', text: 'text-warning-foreground dark:text-warning' } as const
  return { badge: 'destructive-light', text: 'text-destructive-foreground dark:text-destructive' } as const
}

// a delay as the design system shows it: fast under 300 ms, slow up to
// 1000 ms, a timeout as 0, a dash when never measured
export function LatencyBadge({ delay, testing }: { delay: number | null; testing?: boolean }) {
  if (testing)
    return (
      <Badge variant="secondary" size="sm">
        <Spinner className="size-3" />
        测试中
      </Badge>
    )

  if (delay == null)
    return (
      <Badge variant="outline" size="sm">
        -
      </Badge>
    )

  if (delay === 0)
    return (
      <Badge variant="destructive-light" size="sm">
        超时
      </Badge>
    )

  return (
    <Badge variant={tone(delay).badge} size="sm" className="font-mono tabular-nums">
      {delay} ms
    </Badge>
  )
}

// a delay as plain text in the colors of the ReUI badges
export function LatencyText({ delay, testing }: { delay: number | null; testing?: boolean }) {
  if (testing)
    return (
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <Spinner className="size-3.5" />
        测试中
      </span>
    )
  if (delay == null) return <span className="text-muted-foreground">点击测试</span>
  if (delay === 0) return <span className="font-medium text-destructive-foreground dark:text-destructive">超时</span>

  return <span className={`font-mono font-medium tabular-nums ${tone(delay).text}`}>{delay} ms</span>
}
