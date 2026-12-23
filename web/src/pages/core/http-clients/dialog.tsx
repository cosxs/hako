import { revalidateLogic, useForm, useStore } from '@tanstack/react-form'
import { useState } from 'react'

import { Http2Fields, QuicSection } from '@/components/client-fields'
import { DialFields } from '@/components/dial-fields'
import { FieldSection, OptionField, SingBoxDocs } from '@/components/fields'
import { TlsFields } from '@/components/tls'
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
import { useSave } from '@/hooks/use-save'
import { headerError, transportErrors, type OptionErrors } from '@/lib/client-fields'
import { itemsOf, type Item } from '@/lib/config'
import { dialErrors } from '@/lib/dial'
import { dialChoices } from '@/lib/dns-choices'
import { label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import { tlsErrors } from '@/lib/tls'
import { HTTP_VERSIONS, httpClientTlsGroups, httpClientValues, saveHttpClient, type HttpClientValues } from '@/pages/core/http-clients/config'

const tabs = [['basic', '基本'], ['tls', 'TLS'], ['dial', '拨号字段']] as const
type Tab = typeof tabs[number][0]

function clientErrors(value: HttpClientValues, others: string[]) {
  const basic = transportErrors(value.transport, value.version)
  if (!value.tag.trim()) basic.tag = '请填写名称'
  else if (others.includes(value.tag.trim())) basic.tag = '已有同名的 HTTP 客户端'
  const headers = headerError(value.headers)
  if (headers) basic.headers = headers
  const errors: Record<Tab, OptionErrors> = {
    basic,
    tls: tlsErrors(value.tls, httpClientTlsGroups(value.version)),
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
    validators: {
      onDynamic: ({ value }) => {
        const validation = clientErrors(value, others)
        return validation.first ? validation.errors : undefined
      },
    },
    onSubmitInvalid: ({ value }) => setTab(clientErrors(value, others).first ?? 'basic'),
    onSubmit: ({ value }) => save.mutate(value),
  })
  const errors = useStore(form.store, state => state.submissionAttempts ? state.errorMap.onDynamic : undefined)
  const version = useStore(form.store, state => state.values.version)
  const transportFields = (Fields: typeof Http2Fields | typeof QuicSection) => (
    <form.Subscribe selector={state => state.values.transport}>
      {value => <Fields value={value} errors={errors?.basic} onChange={next => form.setFieldValue('transport', next)} />}
    </form.Subscribe>
  )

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

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(39rem,calc(100dvh-2rem))] w-[min(960px,calc(100%-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[960px]">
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
            <DialogDescription className="sr-only">保存后由后台检查并应用。</DialogDescription>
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
              <div className="grid items-start gap-5 @min-[44rem]:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-5">
                  <FieldSection title="HTTP 客户端" action={<SingBoxDocs page="shared/http-client" />}>
                    {basic('tag', 'tag')}
                    {basic('version', 'version')}
                    {basic('noFallback', 'disable_version_fallback')}
                    {basic('headers', 'headers')}
                  </FieldSection>
                  {version === '3' && transportFields(QuicSection)}
                </div>
                {version !== '1' && transportFields(Http2Fields)}
              </div>
            )}
            {tab === 'tls' && (
              <form.Field name="tls">
                {field => <TlsFields groups={httpClientTlsGroups(version)} value={field.state.value}
                  errors={errors?.tls} onChange={field.handleChange} />}
              </form.Field>
            )}
            {tab === 'dial' && (
              <form.Field name="dial">
                {field => <DialFields {...dialChoices(profile)} value={field.state.value}
                  errors={errors?.dial} onChange={field.handleChange} />}
              </form.Field>
            )}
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
