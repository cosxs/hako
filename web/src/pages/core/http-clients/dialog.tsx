import { revalidateLogic, useForm, useStore } from '@tanstack/react-form'
import { useState } from 'react'

import { Http2Fields, QuicFields, TlsFields } from '@/components/client-fields'
import { DialFields } from '@/components/dial-fields'
import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { headerError, tlsErrors, transportErrors, type OptionErrors } from '@/lib/client-fields'
import { itemsOf, type Item } from '@/lib/config'
import { dialErrors } from '@/lib/dial'
import { dialChoices } from '@/lib/dns-choices'
import { label, type Profile } from '@/lib/policy'
import { useSave } from '@/pages/core/form'
import { HTTP_VERSIONS, httpClientValues, saveHttpClient, type HttpClientValues } from '@/pages/core/http-clients/config'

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
    tls: tlsErrors(value.tls),
    dial: dialErrors(value.dial),
  }
  const first = (Object.keys(errors) as Tab[]).find((tab) => Object.keys(errors[tab]).length)
  return { first, errors }
}

export function HttpClientDialog({ profile: initialProfile, section, onOpenChange }: { profile: Profile; section: Item<'http_client'> | null; onOpenChange: (open: boolean) => void }) {
  const [profile] = useState(initialProfile)
  const [tab, setTab] = useState<Tab>('basic')
  const others = itemsOf(profile, 'http_client').filter((other) => other !== section).map(label)
  const save = useSave(
    (values: HttpClientValues) => saveHttpClient(profile, section, values),
    section ? '已保存 HTTP 客户端' : '已添加 HTTP 客户端',
    () => onOpenChange(false),
  )
  const form = useForm({
    defaultValues: httpClientValues(section),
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
