import { Area, AreaChart } from 'recharts'

import { ChartContainer } from '@/components/ui/chart'
import { cn } from '@/lib/utils'

const SAMPLES = 60

export default function SpeedChart({ values, className }: { values: number[]; className: string }) {
  // Leave the start of the timeline blank until the core has run for a minute.
  const data = Array.from({ length: SAMPLES }, (_, i) => ({ rate: values[i + values.length - SAMPLES] ?? null }))
  return (
    <ChartContainer config={{}} className={cn('h-16 w-full aspect-auto', className)} aria-hidden="true">
      <AreaChart data={data} margin={{ top: 2, right: 0, bottom: 2, left: 0 }} accessibilityLayer={false}>
        <Area dataKey="rate" type="linear" stroke="currentColor" strokeWidth={1.5} fill="currentColor"
          fillOpacity={0.15} isAnimationActive={false} />
      </AreaChart>
    </ChartContainer>
  )
}
