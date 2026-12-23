import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'

import { DeleteSectionDialog, SectionTable } from '@/components/tables/section-table'
import { useSave } from '@/hooks/use-save'
import { label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { deviceQuery } from '@/api/config'
import {
  type SetItem, deleteRuleSet, RULE_SET_TYPES, ruleSetFormat, ruleSetMatches, ruleSets,
  ruleSetSource, ruleSetType, ruleSetUsers,
} from '@/pages/rules/rule-sets/config'
import { RuleSetDialog } from '@/pages/rules/rule-sets/dialog'

export function RuleSetList({ profile, search }: { profile?: Profile; search: string }) {
  const [opened, setOpened] = useState<{ section: SetItem | null } | null>(null)
  const [deleting, setDeleting] = useState<SetItem | null>(null)
  const query = search.trim().toLowerCase()
  const shown = profile ? ruleSets(profile).filter(set => ruleSetMatches(set, query)) : []

  return (
    <>
      <SectionTable
        label="规则集"
        minWidth="min-w-[600px]"
        columns={[
          { title: '名称', width: 'w-48' },
          { title: '类型', width: 'w-20', style: '' },
          { title: '格式', width: 'w-20' },
          '值',
        ]}
        loading={!profile}
        emptyText={query ? '没有匹配的规则集' : '还没有规则集'}
        sections={shown}
        cells={set => [label(set), RULE_SET_TYPES[ruleSetType(set)], ruleSetFormat(set), ruleSetSource(set)]}
        onOpen={section => setOpened({ section })}
        onDelete={setDeleting}
      />
      {profile && opened && <RuleSetDialog profile={profile} section={opened.section} onOpenChange={open => !open && setOpened(null)} />}
      {profile && deleting && <DeleteRuleSetDialog profile={profile} section={deleting} onClose={() => setDeleting(null)} />}
    </>
  )
}

function DeleteRuleSetDialog({ profile, section, onClose }: { profile: Profile; section: SetItem; onClose: () => void }) {
  const inbounds = useQuery(deviceQuery)
  const remove = useSave(
    () => deleteRuleSet(profile, section),
    `已删除规则集 ${label(section)}`, onClose, '无法删除规则集',
  )
  const users = ruleSetUsers(profile, inbounds.data?.items ?? [], section)
  const status = inbounds.isError ? '无法检查入站引用，请稍后重试。'
    : inbounds.isFetching || !inbounds.data ? '正在检查引用…' : undefined
  return (
    <DeleteSectionDialog
      kind="规则集" name={label(section)} users={users} referenceStatus={status}
      open pending={remove.isPending} onDelete={() => remove.mutate()} onOpenChange={open => !open && onClose()}
    />
  )
}
