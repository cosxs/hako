import { lazy, Suspense } from 'react'

import { Card, CardHeader, CardTitle } from '@/components/ui/card'

const SpeedChart = lazy(() => import('./speed-chart'))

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
      <Suspense fallback={<div className="h-16" />}>
        <SpeedChart values={values} className={className} />
      </Suspense>
    </Card>
  )
}
