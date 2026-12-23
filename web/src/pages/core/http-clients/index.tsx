import { useState } from 'react'

import type { OutboundReference } from '@/sing-box/shared/dial'
import { referenceLabel } from '@/lib/outbound-reference'
import { useSave } from '@/hooks/use-save'
import { DeleteSectionDialog, SectionTable } from '@/components/tables/section-table'
import { deleteItem, itemsOf, type Item } from '@/lib/config'
import { applyEdits } from '@/api/config'
import { label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { HTTP_VERSIONS, httpClientUsers, httpClientValues } from '@/pages/core/http-clients/config'
import { HttpClientDialog } from '@/pages/core/http-clients/dialog'

export function HttpClientsTab({ profile }: { profile: Profile }) {
  const clients = itemsOf(profile, 'http_client')
  const canDelete = clients.length > 1
  const [opened, setOpened] = useState<{ section: Item<'http_client'> | null } | null>(null)
  const [deleting, setDeleting] = useState<Item<'http_client'> | null>(null)

  const remove = useSave(
    (section: Item<'http_client'>) => applyEdits(profile, deleteItem(section)),
    section => '已删除 HTTP 客户端 ' + label(section),
    () => setDeleting(null), '无法删除 HTTP 客户端',
  )

  return (
    <div className="flex w-full max-w-[1120px] flex-col gap-2">
      <h3 className="px-0.5 text-[13px] font-semibold">HTTP 客户端</h3>
      <SectionTable
        label="HTTP 客户端"
        columns={['名称', 'HTTP 版本', '出站']}
        sections={clients}
        cells={(section) => {
          const values = httpClientValues(section)
          const version = HTTP_VERSIONS[values.version as keyof typeof HTTP_VERSIONS] ?? values.version
          return [label(section), version, referenceLabel(values.dial.detour as OutboundReference || '—')]
        }}
        busy={remove.isPending}
        onOpen={(section) => setOpened({ section })}
        onDelete={canDelete ? setDeleting : undefined}
      />
      {opened && <HttpClientDialog profile={profile} section={opened.section} onOpenChange={(open) => !open && setOpened(null)} />}
      <DeleteSectionDialog
        kind="HTTP 客户端"
        name={deleting ? label(deleting) : ''}
        users={deleting ? httpClientUsers(profile, deleting) : []}
        open={canDelete && !!deleting}
        pending={remove.isPending}
        onDelete={() => deleting && remove.mutate(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
      />
    </div>
  )
}
