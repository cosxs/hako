import { ConfigTable, type ConfigTableProps } from '@/components/tables/config-table'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import type { RuleKind } from '@/lib/rule-matches'

type RuleTableProps<T> = Omit<ConfigTableProps<T>, 'add'> & { onAdd: (kind: RuleKind) => void }

export function RuleTable<T>({ onAdd, ...props }: RuleTableProps<T>) {
  return (
    <ConfigTable {...props} add={
      <>
        <DropdownMenuItem onClick={() => onAdd('standard')}>普通规则</DropdownMenuItem>
        <DropdownMenuItem onClick={() => onAdd('logical')}>逻辑规则</DropdownMenuItem>
      </>
    } />
  )
}
