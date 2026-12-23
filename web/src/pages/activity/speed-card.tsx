import { Card, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'

const SAMPLES = 60

// a rate in bytes a second as a number and its unit
function rate(bytes: number): [string, string] {
  const units = ['B/s', 'KB/s', 'MB/s', 'GB/s']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return [value >= 100 || unit === 0 ? Math.round(value).toString() : value.toFixed(1), units[unit]]
}

// a line of the rates of the last minute, filled below
function Sparkline({ values, className }: { values: number[]; className: string }) {
  const max = Math.max(...values, 1)
  const width = 200
  const height = 64
  // the newest on the right edge, older ones to the left of it
  const step = width / (SAMPLES - 1)
  const points = values.map((value, index) => [width - (values.length - 1 - index) * step, height - (value / max) * (height - 4) - 2])
  const line = points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className={cn('h-16 w-full', className)} aria-hidden="true">
      {points.length > 1 && (
        <>
          <polygon points={`${line} ${width},${height} ${points[0][0].toFixed(1)},${height}`} className="fill-current opacity-15" />
          <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        </>
      )}
    </svg>
  )
}

export function SpeedCard({ title, values, className }: { title: string; values: number[]; className: string }) {
  const [value, unit] = rate(values.length ? values[values.length - 1] : 0)
  return (
    <Card className="@container justify-between gap-2 pb-0">
      <CardHeader className="flex items-center justify-between gap-1 px-2 @min-[10rem]:px-3 @min-[14rem]:px-6">
        <CardTitle className="shrink-0">{title}</CardTitle>
        <span className="whitespace-nowrap text-[clamp(1rem,15cqi,1.875rem)] leading-tight font-semibold tabular-nums">
          {value}<span className="ml-1 text-xs font-normal text-muted-foreground @min-[10rem]:text-sm">{unit}</span>
        </span>
      </CardHeader>
      <Sparkline values={values} className={className} />
    </Card>
  )
}
