import { Card, CardContent } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { Figure } from './figure'
import { SAMPLES } from './use-rates'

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

// a line of the rates of the last minutes, filled below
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
  const [peak, peakUnit] = rate(Math.max(...values, 0))
  return (
    <Card className="gap-2 overflow-hidden pb-0">
      <CardContent className="flex items-start justify-between gap-2">
        <Figure label={title} value={value} unit={unit} />
        <span className="text-[11px] text-muted-foreground tabular-nums">
          {peak} {peakUnit}
        </span>
      </CardContent>
      <Sparkline values={values} className={className} />
    </Card>
  )
}
