import { useQuery } from '@tanstack/react-query'

import { eventsQuery } from '@/api/runtime'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

// the latest events of the plugin log, the newest one shown
export function Events() {
  const { data } = useQuery(eventsQuery)
  const latest = data?.[0]
  const text = (line: string) => line.replace(/^\d{4}-\d{2}-\d{2} /, '')
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="ghost" size="sm" className="max-w-full min-w-0 rounded-full bg-muted text-muted-foreground" />}>
        <span className="size-1.5 shrink-0 rounded-full bg-current" />
        <span className="truncate">{latest ? text(latest) : '无事件'}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(32rem,calc(100vw-2rem))]">
        {data?.length ? (
          <ul className="flex max-h-80 flex-col gap-1.5 overflow-y-auto font-mono text-xs">
            {data.map((line, index) => (
              <li key={index} className="break-all">
                {text(line)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">今天还没有事件</p>
        )}
      </PopoverContent>
    </Popover>
  )
}
