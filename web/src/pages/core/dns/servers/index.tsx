import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'

import { DeleteSectionDialog, SectionTable } from '@/components/section-table'
import { applyEdits, deleteItem, type Item } from '@/lib/config'
import { DNS_TYPES } from '@/lib/dns-choices'
import { effectToast, untilApplied } from '@/lib/hako'
import { label, type Profile } from '@/lib/policy'
import { dnsServerUsers } from '@/pages/core/dns/servers/config'
import { DnsServerDialog } from '@/pages/core/dns/servers/dialog'

export function DnsServers({ profile, servers }: { profile: Profile; servers: Item<'dns_server'>[] }) {
  const queryClient = useQueryClient()
  const [opened, setOpened] = useState<{ section: Item<'dns_server'> | null } | null>(null)
  const [deleting, setDeleting] = useState<Item<'dns_server'> | null>(null)

  const remove = useMutation({
    mutationFn: (section: Item<'dns_server'>) => untilApplied(() => applyEdits(profile, deleteItem(section))),
    onSuccess: ({ effect }, section) => {
      effectToast(`已删除 DNS 服务器 ${label(section)}`, effect)
      queryClient.invalidateQueries({ queryKey: ['hako'] })
      setDeleting(null)
    },
    onError: (error: Error, section) => toast.error(`无法删除 DNS 服务器 ${label(section)}：${error.message}`),
  })

  return (
    <>
      <section className="flex flex-col gap-2">
        <h3 className="px-0.5 text-[13px] font-semibold">DNS 服务器</h3>
        <SectionTable
          label="DNS 服务器"
          columns={['名称', '类型', '服务器', '出站']}
          sections={servers}
          cells={(section) => [
            label(section),
            DNS_TYPES[String(section.value.type)] ?? String(section.value.type ?? ''),
            section.value.type === 'local' ? '系统 DNS' : String(section.value.server || '—'),
            section.value.detour || '—',
          ]}
          busy={remove.isPending}
          onOpen={(section) => setOpened({ section })}
          onDelete={setDeleting}
        />
      </section>

      {opened && <DnsServerDialog profile={profile} section={opened.section} onOpenChange={(open) => !open && setOpened(null)} />}
      <DeleteSectionDialog
        kind="DNS 服务器"
        name={deleting ? label(deleting) : ''}
        users={deleting ? dnsServerUsers(profile, deleting) : []}
        open={!!deleting}
        pending={remove.isPending}
        onDelete={() => deleting && remove.mutate(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
      />
    </>
  )
}
