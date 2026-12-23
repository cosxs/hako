import { BookOpenIcon, SettingsIcon } from 'lucide-react'
import { useState } from 'react'

import { DeleteSectionDialog, SectionTable } from '@/components/tables/section-table'
import { Button } from '@/components/ui/button'
import { useSave } from '@/hooks/use-save'
import type { Item } from '@/lib/config'
import { DNS_TYPES } from '@/lib/dns-choices'
import { label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { DnsAddressTags } from '@/pages/core/dns/servers/address-tags'
import { BuiltinDnsServers } from '@/pages/core/dns/servers/builtins'
import { deleteDnsServer, dnsServerUsers, splitDnsServers } from '@/pages/core/dns/servers/config'
import { DnsServerDialog } from '@/pages/core/dns/servers/dialog'

export function DnsServers({ profile, onSettings }: { profile: Profile; onSettings: () => void }) {
  const { builtin, custom } = splitDnsServers(profile)
  const [showBuiltin, setShowBuiltin] = useState(false)
  const [opened, setOpened] = useState<{ section: Item<'dns_server'> | null } | null>(null)
  const [deleting, setDeleting] = useState<Item<'dns_server'> | null>(null)
  const remove = useSave(
    (section: Item<'dns_server'>) => deleteDnsServer(profile, section),
    section => '已删除 DNS 服务器 ' + label(section),
    () => setDeleting(null),
    '无法删除 DNS 服务器',
  )

  return (
    <>
      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <h3 className="text-[13px] font-semibold">DNS 服务器</h3>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={remove.isPending} onClick={() => setShowBuiltin(true)}>
              <BookOpenIcon /> 内置 DNS 服务器
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={remove.isPending} onClick={onSettings}>
              <SettingsIcon /> DNS 设置
            </Button>
          </div>
        </div>
        <SectionTable
          label="DNS 服务器"
          columns={['名称', { title: '类型', width: 'w-20 sm:w-1/4' }, { title: '服务器', width: 'w-[45%]' }]}
          sections={custom}
          emptyText="暂无自定义 DNS 服务器"
          cells={(section) => [
            label(section),
            DNS_TYPES[section.value.type] ?? section.value.type,
            <DnsAddressTags key="address" server={section.value} />,
          ]}
          busy={remove.isPending}
          onOpen={(section) => setOpened({ section })}
          onDelete={setDeleting}
        />
      </section>

      {showBuiltin && <BuiltinDnsServers profile={profile} servers={builtin} onClose={() => setShowBuiltin(false)} />}
      {opened && <DnsServerDialog profile={profile} section={opened.section} onOpenChange={(open) => !open && setOpened(null)} />}
      <DeleteSectionDialog
        kind="DNS 服务器"
        name={deleting ? label(deleting) : ''}
        users={deleting ? dnsServerUsers(profile, deleting) : []}
        open={!!deleting}
        pending={remove.isPending}
        onDelete={() => deleting && remove.mutate(deleting)}
        onOpenChange={(open) => !open && !remove.isPending && setDeleting(null)}
      />
    </>
  )
}
