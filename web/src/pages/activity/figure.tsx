import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

// a figure: a small caption over a large value and its unit
export function Figure({ label, value, unit, small }: { label: ReactNode; value: ReactNode; unit?: string; small?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="truncate text-xs text-muted-foreground">{label}</span>
      <span className={cn('truncate font-semibold tabular-nums', small ? 'text-xl' : 'text-4xl tracking-tight')}>
        {value}
        {unit && <span className="ml-1 text-sm font-normal text-muted-foreground">{unit}</span>}
      </span>
    </div>
  )
}
