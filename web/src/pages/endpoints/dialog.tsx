import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'

import { DialFields } from '@/components/dial-fields'
import { OptionField } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useSave } from '@/hooks/use-save'
import { newId } from '@/lib/config'
import { dialChoices } from '@/lib/dns-choices'
import { groupStateQuery } from '@/lib/groups'
import { subscriptionTags } from '@/lib/outbounds'
import { ENDPOINT_TYPES, label, type EndpointItem, type EndpointType, type Profile } from '@/lib/policy'
import { saveEndpoint, type EndpointContext } from '@/pages/endpoints/config'
import { useTailscaleDraft } from '@/pages/endpoints/tailscale/use-draft'
import { useWireGuardDraft } from '@/pages/endpoints/wireguard/use-draft'

export function EndpointDialog({ profile, section, onClose }: {
  profile: Profile
  section: EndpointItem | null
  onClose: () => void
}) {
  const [id] = useState(() => section?.id ?? newId('endpoint'))
  const [type, setType] = useState<EndpointType>(section?.value.type === 'tailscale' ? 'tailscale' : 'wireguard')
  const [tab, setTab] = useState('general')
  const [submitted, setSubmitted] = useState(false)
  const subscribed = profile.outbounds.some(s => s.extra.enabled && s.extra.subscription?.enabled)
  const state = useQuery(groupStateQuery(subscribed ? profile.name : ''))
  const context: EndpointContext = { profile, section, id, subscribed: subscriptionTags(state.data) }
  // Keep unsaved protocol fields across switches. Only the tag follows the user.
  const wg = useWireGuardDraft(context)
  const ts = useTailscaleDraft(context)
  const draft = type === 'tailscale' ? ts : wg
  const errors = submitted ? draft.validate() : {}
  const save = useSave(
    () => {
      const { before, next } = draft.options()
      return saveEndpoint(context, before, next)
    },
    (section ? '已保存 ' : '已添加 ') + draft.tag.trim(),
    onClose, { outbounds: true },
  )
  const busy = save.isPending || !!draft.busy

  function submit(form: HTMLFormElement) {
    if (busy) return
    setSubmitted(true)
    const validation = submitted ? errors : draft.validate()
    const first = Object.keys(draft.tabs).find(key => Object.keys(validation[key]).length)
    if (!first) return save.mutate()
    setTab(first)
    requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
  }

  const typeField = (
    <OptionField id="endpoint-type" label="type" value={type} choices={ENDPOINT_TYPES}
      width={draft.typeWidth} invalid={false} inputProps={{ disabled: !!section || busy }}
      onChange={next => {
        if (section || (next !== 'wireguard' && next !== 'tailscale')) return
        const target = next === 'tailscale' ? ts : wg
        target.setTag(draft.tag)
        setSubmitted(false)
        setTab('general')
        setType(next)
      }} />
  )

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
      <DialogContent showCloseButton={!busy} className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(920px,calc(100%-2rem))]">
        <form noValidate className="flex min-h-0 flex-col" onSubmit={event => { event.preventDefault(); submit(event.currentTarget) }}>
          <DialogHeader className="gap-3.5 border-b px-5 py-4">
            <DialogTitle className="truncate pr-8">{section ? '编辑端点 · ' + label(section) : '添加端点'}</DialogTitle>
            <DialogDescription className="sr-only">编辑当前配置文件中的端点。</DialogDescription>
            <Tabs value={tab} onValueChange={setTab}>
              <TabsList className="max-w-full justify-start overflow-x-auto">
                {Object.entries(draft.tabs).map(([key, title]) => (
                  <TabsTrigger key={key} value={key} className={Object.keys(errors[key] ?? {}).length ? 'text-destructive' : undefined}>
                    {title}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </DialogHeader>
          <div key={tab} className="@container flex min-h-0 flex-col gap-5 overflow-y-auto px-5 py-4">
            {tab === 'dial' ? (
              <DialFields {...dialChoices(profile, section)} value={draft.dial} errors={errors.dial} onChange={draft.setDial} />
            ) : draft.fields(tab, errors[tab] ?? {}, typeField)}
          </div>
          <DialogFooter className="flex-row justify-end border-t px-5 py-3.5">
            <DialogClose render={<Button type="button" variant="outline" disabled={busy} />}>取消</DialogClose>
            <Button type="submit" disabled={busy}>{save.isPending && <Spinner />}保存</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
