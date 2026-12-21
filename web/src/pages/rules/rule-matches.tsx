import { useId, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { ConditionChoices, ConditionOptions } from '@/lib/conditions'
import type { Profile } from '@/lib/policy'
import {
  childrenOf, readRouteChild, subruleError, updateMatches, writeRouteChild,
  type Matches, type MatchRule,
} from '@/lib/rule-matches'
import { OptionField } from '@/pages/core/fields'
import { ConditionList } from '@/pages/rules/condition-list'
import { FieldSection } from '@/pages/rules/form'

const width = 'w-full @min-[20rem]:w-1/2'
const modes = { and: 'AND', or: 'OR' }

type Context = {
  profile: Profile
  choices?: ConditionChoices
  matches: Matches
  depth?: number
}

export function NativeRuleList({ value, onChange, ...props }: Context & {
  value: MatchRule[]
  onChange: (rules: MatchRule[]) => void
  headless?: boolean
  invalid?: boolean
}) {
  return (
    <SubruleList {...props} value={value.map((rule) => ({ json: JSON.stringify(rule) }))}
      onChange={(next) => onChange(next.map((row) => JSON.parse(String(row.json))))} />
  )
}

// The first level of a route rule can contain UCI fields. Further levels
// and DNS and inline rules use native JSON, with the same editor at every depth.
export function SubruleList({ value, onChange, invalid, routeSections, headless, ...context }: Context & {
  value: ConditionOptions[]
  onChange: (rows: ConditionOptions[]) => void
  invalid?: boolean
  routeSections?: boolean
  headless?: boolean
}) {
  const { profile, choices, matches, depth = 0 } = context
  function read(row: ConditionOptions): MatchRule | null {
    return routeSections ? readRouteChild(profile, row) : JSON.parse(String(row.json))
  }
  return (
    <ConditionList
      profile={profile} groups={matches.groups} choices={choices} value={value} onChange={onChange} invalid={invalid} headless={headless}
      describe={(row) => {
        const child = read(row)
        if (!child) return { type: '无效', value: '子规则格式错误，请检查配置', invalid: true }
        const type = child.type === 'logical' ? String(child.mode).toUpperCase() : 'default'
        return { type, value: matches.matchSummary(child) }
      }}
      renderEditor={(index, logical, commit, cancel) => (
        <SubruleDialog
          {...context}
          depth={headless ? 0 : depth + 1}
          logical={logical}
          initial={value[index] ? read(value[index]) : null}
          onDone={(child) => commit(routeSections ? writeRouteChild(profile, child, value[index]) : { json: JSON.stringify(child) })}
          onCancel={cancel}
        />
      )}
    />
  )
}

export function RuleMatches({ rule, onChange, ...context }: Context & {
  rule: MatchRule
  onChange: (rule: MatchRule) => void
}) {
  const id = useId()
  const { profile, choices, matches } = context
  const extra = matches.unhandledFields(rule)
  const rows = matches.matchRows(rule)
  return (
    <>
      {rule.type === 'logical' ? (
        <>
          <FieldSection title="逻辑规则">
            <OptionField id={`${id}-mode`} width={width} label="mode" choices={modes} value={String(rule.mode ?? 'and')}
              invalid={false} onChange={(mode) => onChange({ ...rule, mode })} />
          </FieldSection>
          <NativeRuleList {...context} value={childrenOf(rule)} onChange={(rules) => onChange({ ...rule, rules })} />
        </>
      ) : (
        <ConditionList profile={profile} groups={matches.groups} choices={choices} value={rows}
          emptyText={context.depth != null ? '请添加匹配条件' : '全部匹配'}
          onChange={(next) => onChange(updateMatches(profile, rule, rows, next))} />
      )}
      {!!extra.length && <p className="break-all text-xs text-muted-foreground">保留原有条件（只读） {extra.join('、')}</p>}
      <FieldSection title="选项">
        <OptionField id={`${id}-invert`} label="invert" width={width} invalid={false} value={!!rule.invert}
          onChange={(value) => {
            const next = { ...rule }
            if (value) next.invert = true
            else delete next.invert
            onChange(next)
          }} />
      </FieldSection>
    </>
  )
}

function SubruleDialog({ initial, logical, onDone, onCancel, ...context }: Context & {
  initial: MatchRule | null
  logical: boolean
  onDone: (rule: MatchRule) => void
  onCancel: () => void
}) {
  const [rule, setRule] = useState<MatchRule>(initial ?? (logical ? { type: 'logical', mode: 'and', rules: [] } : {}))
  const [tried, setTried] = useState(false)
  const error = subruleError(rule, context.matches)
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[520px]">
        <DialogHeader className="border-b px-6 pt-5 pb-3.5">
          <DialogTitle className="flex items-center gap-3">
            {initial ? '编辑' : '添加'}{rule.type === 'logical' ? '逻辑' : '普通'}{context.depth ? '子规则' : '规则'}
            {!!context.depth && <span className="text-xs font-normal text-muted-foreground">第 {context.depth} 层</span>}
          </DialogTitle>
          <DialogDescription className="sr-only">设置匹配条件后点击完成，返回上一级编辑器。</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-col gap-5 overflow-y-auto px-6 py-5">
          <RuleMatches {...context} rule={rule} onChange={setRule} />
          {tried && error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter className="border-t px-6 py-3.5">
          <DialogClose render={<Button type="button" variant="outline" />}>取消</DialogClose>
          <Button type="button" onClick={() => error ? setTried(true) : onDone(rule)}>完成</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
