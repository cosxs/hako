import { Badge } from '@/components/reui/badge'
import { Spinner } from '@/components/ui/spinner'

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

  const variant = delay < 300 ? 'success-light' : delay <= 1000 ? 'warning-light' : 'destructive-light'
  return (
    <Badge variant={variant} size="sm" className="font-mono tabular-nums">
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

  const tone =
    delay < 300
      ? 'text-success-foreground dark:text-success'
      : delay <= 1000
        ? 'text-warning-foreground dark:text-warning'
        : 'text-destructive-foreground dark:text-destructive'
  return <span className={`font-mono font-medium tabular-nums ${tone}`}>{delay} ms</span>
}
