import { revalidateLogic, useForm, useStore } from '@tanstack/react-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'

import { DialFields, Http2Fields, QuicFields, TlsFields } from '@/components/client-fields'
import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { DeleteSectionDialog, SectionTable } from '@/components/section-table'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { dialErrors, headerError, tlsErrors, transportErrors, type OptionErrors } from '@/lib/client-fields'
import type { ConfigSection } from '@/lib/config'
import {
  deleteProfileSection,
  dialChoices,
  httpClientUsers,
  httpClientValues,
  saveHttpClient,
  sectionsOf,
  type HttpClientValues,
} from '@/lib/core'
import { effectToast, untilApplied } from '@/lib/hako'
import { label, type Profile } from '@/lib/policy'

const HTTP_VERSIONS = { '1': 'HTTP/1.1', '2': 'HTTP/2', '3': 'HTTP/3' }

export function HttpClientsTab({ profile }: { profile: Profile }) {
  const clients = sectionsOf(profile, 'http_client')
  const canDelete = clients.length > 1
  const queryClient = useQueryClient()
  const [opened, setOpened] = useState<{ section: ConfigSection | null } | null>(null)
  const [deleting, setDeleting] = useState<ConfigSection | null>(null)

  const remove = useMutation({
    mutationFn: (section: ConfigSection) => untilApplied(() => deleteProfileSection(profile, section)),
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
          const values = httpClientValues(profile, section)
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

function useSaveSection<T>(save: (values: T) => Promise<void>, done: string, onOpenChange: (open: boolean) => void) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (values: T) => untilApplied(() => save(values)),
    onSuccess: ({ effect }) => {
      effectToast(done, effect)
      queryClient.invalidateQueries({ queryKey: ['hako'] })
      onOpenChange(false)
    },
    onError: (error: Error) => toast.error(`保存失败：${error.message}`),
  })
}

type Tab = 'basic' | 'transport' | 'tls' | 'dial'

function clientErrors(value: HttpClientValues, others: string[]) {
  const basic: OptionErrors = {}
  if (!value.tag.trim()) basic.tag = '请填写名称'
  else if (others.includes(value.tag.trim())) basic.tag = '已有同名的 HTTP 客户端'
  const headers = headerError(value.headers)
  if (headers) basic.headers = headers
  const errors: Record<Tab, OptionErrors> = {
    basic,
    transport: transportErrors(value.transport, value.version),
    tls: value.tls ? tlsErrors(value.tls) : { format: 'TLS 配置格式错误' },
    dial: value.dial ? dialErrors(value.dial) : { format: '拨号字段格式错误' },
  }
  const first = (Object.keys(errors) as Tab[]).find((tab) => Object.keys(errors[tab]).length)
  return { first, errors }
}

function HttpClientDialog({ profile, section, onOpenChange }: { profile: Profile; section: ConfigSection | null; onOpenChange: (open: boolean) => void }) {
  const [tab, setTab] = useState<Tab>('basic')
  const others = sectionsOf(profile, 'http_client').filter((other) => other !== section).map(label)
  const save = useSaveSection(
    (values: HttpClientValues) => saveHttpClient(profile, section, values),
    section ? '已保存 HTTP 客户端' : '已添加 HTTP 客户端',
    onOpenChange,
  )
  const form = useForm({
    defaultValues: httpClientValues(profile, section),
    validationLogic: revalidateLogic(),
    validators: { onDynamic: ({ value }) => clientErrors(value, others).first },
    onSubmitInvalid: ({ value }) => setTab(clientErrors(value, others).first ?? 'basic'),
    onSubmit: ({ value }) => save.mutate(value),
  })
  const values = useStore(form.store, (state) => state.values)
  const submitted = useStore(form.store, (state) => state.submissionAttempts > 0)
  const errors = submitted ? clientErrors(values, others).errors : undefined
  const transport = values.version === '3' ? 'QUIC' : 'HTTP/2'
  const tabs: [Tab, string][] = [['basic', '基本']]
  if (values.version !== '1') tabs.push(['transport', transport])
  tabs.push(['tls', 'TLS'], ['dial', '拨号字段'])

  const basic = (name: 'tag' | 'version' | 'noFallback' | 'headers', key: string) => (
    <form.Field name={name}>
      {(field) => (
        <OptionField
          id={`http-client-${key}`}
          label={key}
          value={field.state.value}
          width="w-full @sm:w-3/5"
          itemLabel="请求头"
          choices={name === 'version' ? HTTP_VERSIONS : undefined}
          invalid={!!errors?.basic[name]}
          error={errors?.basic[name]}
          onChange={field.handleChange}
        />
      )}
    </form.Field>
  )

  const fields = (name: 'tls' | 'dial') => {
    const value = values[name]
    if (!value) return <p role="alert" className="text-destructive">{name === 'tls' ? 'TLS 配置' : '拨号字段'}格式错误，请检查配置文件中的 {name}_fields。</p>
    const props = {
      value, errors: errors?.[name],
      onChange: (next: typeof value) => form.setFieldValue(name, next),
    }
    if (name === 'tls') return <TlsFields {...props} />
    return <DialFields {...props} {...dialChoices(profile)} />
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(38rem,calc(100dvh-2rem))] w-[min(960px,calc(100%-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[960px]">
        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault()
            form.handleSubmit()
          }}
        >
          <DialogHeader className="gap-3.5 border-b px-6 pt-5 pb-3.5">
            <DialogTitle>{section ? '编辑 HTTP 客户端' : '新增 HTTP 客户端'}</DialogTitle>
            <DialogDescription className="sr-only">保存后立即生效。</DialogDescription>
            <Tabs value={tab} onValueChange={(next) => setTab(next as Tab)}>
              <TabsList>
                {tabs.map(([key, title]) => (
                  <TabsTrigger key={key} value={key}>
                    {title}
                    {errors && Object.keys(errors[key]).length > 0 && <span className="size-1.5 rounded-full bg-destructive" />}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </DialogHeader>
          <div key={tab} className="@container min-h-0 flex-1 overflow-y-auto px-6 py-5">
            {tab === 'basic' && (
              <FieldSection title="HTTP 客户端" action={<SingBoxDocs page="shared/http-client" />}>
                {basic('tag', 'tag')}
                {basic('version', 'version')}
                {basic('noFallback', 'disable_version_fallback')}
                {basic('headers', 'headers')}
              </FieldSection>
            )}
            {tab === 'transport' && (
              <form.Field name="transport">
                {(field) => {
                  const Fields = values.version === '3' ? QuicFields : Http2Fields
                  return <Fields value={field.state.value} onChange={field.handleChange} errors={errors?.transport} />
                }}
              </form.Field>
            )}
            {(tab === 'tls' || tab === 'dial') && fields(tab)}
          </div>
          <DialogFooter className="border-t px-6 py-3.5">
            <DialogClose render={<Button type="button" variant="outline" />}>取消</DialogClose>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Spinner />}
              保存
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
