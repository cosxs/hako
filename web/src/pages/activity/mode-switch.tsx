import { modeName, setMode, type ClashMode } from '@/api/runtime'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useSave } from '@/hooks/use-save'

const ORDER = ['direct', 'global', 'rule']

function rank(mode: string) {
  const index = ORDER.indexOf(mode.toLowerCase())
  return index < 0 ? ORDER.length : index
}

export function ModeSwitch({ mode, modes }: ClashMode) {
  const mutation = useSave(setMode, null, undefined, '切换模式失败')
  if (modes.length <= 1) return modeName(mode)

  const current = modes.find(name => name.toLowerCase() === mode.toLowerCase()) ?? mode
  return (
    <Tabs className="min-w-0" value={current} onValueChange={next => next !== current && mutation.mutate(String(next))}>
      <TabsList className="max-w-full" aria-label="出站模式">
        {[...modes].sort((a, b) => rank(a) - rank(b)).map(name => (
          <TabsTrigger key={name} value={name} disabled={mutation.isPending} className="px-2.5">
            {modeName(name)}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
