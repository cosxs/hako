import { revalidateLogic, useForm, useStore } from '@tanstack/react-form'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'

import { FieldSection, OptionField, SaveButton, SingBoxDocs } from '@/components/fields'
import { ListenFields } from '@/components/listen-fields'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { useDraft, type DraftEvents } from '@/hooks/use-draft'
import { useSave } from '@/hooks/use-save'
import { first, itemsOf, type Item } from '@/lib/config'
import { validHours } from '@/lib/duration'
import { label } from '@/lib/policy'
import type { Profile } from '@/lib/profile'
import {
  deleteService, emptyListener, saveService, serviceListenErrors, serviceValues, type ServiceValues,
} from '@/pages/core/api/config'
import { API_INPUT_WIDTH, invalid, URL_PATTERN } from '@/pages/core/form'

// Edit just the first API in the shared device file.
export function ApiTab({ profile: latest }: { profile: Profile }) {
  const draft = useDraft(latest)
  const profile = draft.source
  const section = first(profile, 'service')
  const values = serviceValues(section)
  return <ApiForm key={profile.revision} draft={draft} profile={profile} section={section} values={values} />
}

function ApiForm({ draft, profile, section, values }: { draft: DraftEvents; profile: Profile; section: Item<'service'> | null; values: ServiceValues }) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const save = useSave((next: ServiceValues) => saveService(profile, section, next), '已保存 sing-box API 设置', undefined, { onSynced: draft.release })
  const remove = useSave((item: Item<'service'>) => deleteService(profile, item), '已删除 sing-box API 服务', () => setConfirmDelete(false), { onSynced: draft.release })
  const pending = save.isPending || remove.isPending
  const clients = Object.fromEntries([
    ['', '默认'],
    ...itemsOf(profile, 'http_client').map((client) => [label(client), label(client)]),
  ])
  const form = useForm({
    listeners: { onChange: draft.onChange },
    defaultValues: values,
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        listener: z.custom<ServiceValues['listener']>().refine((value) => !Object.keys(serviceListenErrors(value)).length),
        secret: z.string(),
        origins: z.array(z.string()),
        privateNetwork: z.boolean(),
        dashboard: z.boolean(),
        dashboardPath: z.string(),
        dashboardUrl: z.string(),
        dashboardClient: z.string(),
        dashboardInterval: z.string(),
      }).superRefine((value, context) => {
        if (emptyListener(value.listener) || !value.dashboard) return
        const fail = (path: string, message: string) => context.addIssue({ code: 'custom', path: [path], message })
        if (value.dashboardUrl.trim() && !URL_PATTERN.test(value.dashboardUrl.trim())) fail('dashboardUrl', '请输入 HTTP 或 HTTPS 地址')
        if (value.dashboardPath.trim() && !value.dashboardPath.trim().startsWith('/')) fail('dashboardPath', '请输入绝对路径')
        if (!validHours(value.dashboardInterval)) fail('dashboardInterval', '请填写大于 0 的小时数')
      }),
    },
    onSubmit: ({ value }) => {
      if (!emptyListener(value.listener)) save.mutate(value)
      else if (section) setConfirmDelete(true)
      else toast.info('监听地址和端口均为空，未创建 sing-box API 服务')
    },
  })
  const dashboard = useStore(form.store, (state) => state.values.dashboard)
  const option = (name: Exclude<keyof ServiceValues, 'listener'>, key: string) => (
    <form.Field name={name}>
      {(field) => (
        <OptionField
          id={`service-${name}`}
          width={API_INPUT_WIDTH}
          label={key}
          value={field.state.value}
          choices={name === 'dashboardClient' ? clients : undefined}
          unit={name === 'dashboardInterval' ? '小时' : undefined}
          inputType={name === 'dashboardInterval' ? 'number' : undefined}
          invalid={invalid(field.state.meta)}
          error={field.state.meta.errors[0]?.message}
          onChange={field.handleChange}
        />
      )}
    </form.Field>
  )

  return (
    <form
      inert={pending}
      noValidate
      className="flex w-full max-w-[1120px] flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        form.handleSubmit()
      }}
    >
      <fieldset disabled={pending} className="grid min-w-0 items-start gap-6 xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          <FieldSection title="sing-box API" action={<SingBoxDocs page="service/api" />}>
            {option('secret', 'secret')}
            {option('origins', 'access_control_allow_origin')}
            {option('privateNetwork', 'access_control_allow_private_network')}
            {section?.extra.enabled === false && (
              <p className="py-2.5 text-sm text-muted-foreground">此服务此前已停用。保存完整的监听地址和端口后将启用服务。</p>
            )}
          </FieldSection>
          <FieldSection title="面板">
            {option('dashboard', 'enabled')}
            {dashboard && option('dashboardPath', 'path')}
            {dashboard && option('dashboardUrl', 'download_url')}
            {dashboard && option('dashboardClient', 'http_client')}
            {dashboard && option('dashboardInterval', 'update_interval')}
          </FieldSection>
        </div>
        <form.Field name="listener">
          {(field) => (
            <ListenFields
              advanced="dialog"
              value={field.state.value}
              errors={invalid(field.state.meta) ? serviceListenErrors(field.state.value) : undefined}
              onChange={field.handleChange}
            />
          )}
        </form.Field>
      </fieldset>
      <SaveButton pending={pending} />
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除 sing-box API 服务？</AlertDialogTitle>
            <AlertDialogDescription>
              监听地址和端口均为空。删除后，这个服务的密钥、监听字段和面板配置将一并移除，所有配置文件都会受影响。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>取消</AlertDialogCancel>
            <AlertDialogAction type="button" variant="destructive" disabled={remove.isPending}
              onClick={() => section && remove.mutate(section)}>
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  )
}
