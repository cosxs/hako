import { MinusIcon, PencilIcon, PlusIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'

import { SingBoxDocs } from '@/components/fields'
import { ConditionDialog } from '@/components/rules/condition-dialog'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { availableConditionGroups, CONDITION_GROUPS, conditionKeys, conditionText, MATCH_SOURCE, type ConditionChoices, type ConditionOptions } from '@/lib/conditions'
import type { Profile } from '@/lib/policy'
import { cn } from '@/lib/utils'

// Each row is a field on a flat rule or a complete child of a logical rule.
// Never split an existing multi-field or JSON child into separate subrules.
export function ConditionList({
  profile, value, onChange, groups = CONDITION_GROUPS, invalid = false, choices, describe, renderEditor, emptyText = '全部匹配', headless = false,
}: {
  profile: Profile
  value: ConditionOptions[]
  onChange: (rows: ConditionOptions[]) => void
  groups?: string[][]
  choices?: ConditionChoices
  emptyText?: string
  headless?: boolean
  describe?: (row: ConditionOptions) => { type: string; value: string; invalid?: boolean }
  renderEditor?: (index: number, logical: boolean, commit: (row: ConditionOptions) => void, cancel: () => void) => ReactNode
  invalid?: boolean
}) {
  const [selected, setSelected] = useState<number | null>(null)
  const [editing, setEditing] = useState<{ index: number; logical?: boolean } | null>(null)
  const subrules = !!renderEditor
  const available = subrules ? groups : availableConditionGroups(groups, value, editing?.index ?? -1)
  const title = headless ? '无头规则' : subrules ? '子规则' : '匹配条件'
  const item = headless ? '无头规则' : subrules ? '子规则' : '条件'

  function remove() {
    if (selected == null) return
    onChange(value.filter((_, index) => index !== selected))
    setSelected(null)
  }

  function commit(row: ConditionOptions) {
    if (editing == null) return
    const next = [...value]
    next[editing.index] = row
    onChange(next)
    setSelected(editing.index)
    setEditing(null)
  }

  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <h3 className="text-[13px] font-semibold">{title}</h3>
        {headless && <SingBoxDocs page="rule-set/headless-rule" />}
      </div>
      <div className={cn('overflow-hidden rounded-lg bg-muted', invalid && 'ring-3 ring-destructive/20 outline outline-destructive')}>
        <div className="max-h-72 overflow-y-auto">
          <Table aria-label={title} className="table-fixed select-none">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={cn('pl-3.5', subrules ? 'w-24' : 'w-[45%]')}>类型</TableHead>
                <TableHead>{headless ? '匹配条件' : '值'}</TableHead>
                <TableHead className={headless ? 'w-14 text-center' : 'w-10'}>{headless ? '操作' : <span className="sr-only">编辑</span>}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!value.length && (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={3} className="h-20 text-center text-[13px] text-muted-foreground">
                    {subrules ? `请添加${item}` : emptyText}
                  </TableCell>
                </TableRow>
              )}
              {value.map((row, index) => {
                const text = describe ? describe(row) : conditionText(profile, row)
                const editable = subrules ? !('invalid' in text && text.invalid) : conditionKeys(row).length === 1
                const summary = !subrules && row[MATCH_SOURCE] === '1' ? `来源 · ${text.value}` : text.value
                return (
                  <TableRow
                    key={index}
                    tabIndex={0}
                    data-state={selected === index ? 'selected' : undefined}
                    className="cursor-default font-mono text-[13px] hover:bg-background/60 data-[state=selected]:bg-background"
                    onClick={() => setSelected(index)}
                    onDoubleClick={() => editable && setEditing({ index })}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && editable) {
                        event.preventDefault()
                        setEditing({ index })
                      }
                    }}
                  >
                    <TableCell title={text.type} className="pl-3.5 whitespace-normal [overflow-wrap:anywhere]">{text.type}</TableCell>
                    <TableCell title={summary} className="max-w-0">
                      <span className="line-clamp-3 whitespace-normal [overflow-wrap:anywhere]">{summary}</span>
                    </TableCell>
                    <TableCell className={cn('p-1', headless && 'text-center')}>
                      {editable && (
                        <Button type="button" variant="ghost" size={headless ? 'icon-sm' : 'icon-xs'} aria-label={subrules ? `编辑${item} ${index + 1} ${text.type}` : `编辑条件 ${text.type}`} onClick={() => setEditing({ index })}>
                          <PencilIcon className="text-muted-foreground" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
        <div className="flex items-center gap-1 border-t px-2.5 py-2">
          {subrules ? (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button type="button" variant="outline" size="icon-sm" aria-label={`添加${item}`} />}>
                <PlusIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onClick={() => setEditing({ index: value.length })}>{headless ? '普通规则' : '普通子规则'}</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setEditing({ index: value.length, logical: true })}>{headless ? '逻辑规则' : '逻辑子规则'}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Button type="button" variant="outline" size="icon-sm" aria-label="添加条件" disabled={!available.length} onClick={() => setEditing({ index: value.length })}>
              <PlusIcon />
            </Button>
          )}
          <Button type="button" variant="outline" size="icon-sm" aria-label={`删除选中的${item}`} disabled={selected == null} onClick={remove}>
            <MinusIcon />
          </Button>
        </div>
      </div>
      {editing != null && (renderEditor ? renderEditor(editing.index, !!editing.logical, commit, () => setEditing(null)) : (
        <ConditionDialog
          profile={profile}
          groups={available}
          choices={choices}
          options={value[editing.index] ?? null}
          onDone={commit}
          onOpenChange={(open) => !open && setEditing(null)}
        />
      ))}
    </section>
  )
}
