import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'

import { DeleteSectionDialog, SectionTable } from '@/components/section-table'
import { applyEdits, deleteItem, itemsOf, type Item } from '@/lib/config'
import { effectToast, untilApplied } from '@/lib/hako'
import { label, type Profile } from '@/lib/policy'
import { HTTP_VERSIONS, httpClientUsers, httpClientValues } from '@/pages/core/http-clients/config'
import { HttpClientDialog } from '@/pages/core/http-clients/dialog'

export function HttpClientsTab({ profile }: { profile: Profile }) {
  const clients = itemsOf(profile, 'http_client')
  const canDelete = clients.length > 1
  const queryClient = useQueryClient()
  const [opened, setOpened] = useState<{ section: Item<'http_client'> | null } | null>(null)
  const [deleting, setDeleting] = useState<Item<'http_client'> | null>(null)

  const remove = useMutation({
    mutationFn: (section: Item<'http_client'>) => untilApplied(() => applyEdits(profile, deleteItem(section))),
    onSuccess: ({ effect }, section) => {
      effectToast(`已删除 HTTP 客户端 ${label(section)}`, effect)
      setDeleting(null)
      return queryClient.invalidateQueries({ queryKey: ['hako'] })
    },
    onError: (error: Error, section) => toast.error(`无法删除 HTTP 客户端 ${label(section)}：${error.message}`),
  })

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
          return [label(section), version, String(values.dial?.detour || '—')]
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
