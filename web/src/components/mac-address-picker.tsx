import { useQuery } from '@tanstack/react-query'
import { ChevronDownIcon, PlusIcon, SearchIcon, XIcon } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { macDevicesQuery, macList, normalizeMac, type MacDevice } from '@/lib/mac-addresses'

type MacAddressPickerProps = {
  id: string
  value: string[]
  onChange: (addresses: string[]) => void
  disabled?: boolean
  invalid?: boolean
}

export function MacAddressPicker({ id, value, onChange, disabled, invalid }: MacAddressPickerProps) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [manual, setManual] = useState<string | null>(null)
  const [error, setError] = useState('')
  const selected = macList(value)
  const devices = useQuery({ ...macDevicesQuery, enabled: open || !!selected.length })
  const known = new Map(devices.data?.map((device) => [device.mac, device]))
  const rows: MacDevice[] = [
    ...selected.map((mac) => known.get(mac) ?? { mac, addresses: [] }),
    ...(devices.data ?? []).filter((device) => !selected.includes(device.mac)),
  ]
  const filter = search.trim().toLowerCase()
  const macFilter = filter.replace(/[:.-]/g, '')
  const shown = rows.filter(({ name, mac, addresses }) =>
    [name, mac, ...addresses].some((text) => text?.toLowerCase().includes(filter)) ||
    (macFilter && mac.replaceAll(':', '').includes(macFilter)))

  function add() {
    const mac = normalizeMac(manual ?? '')
    if (!mac) return setError('请输入有效的 MAC 地址，例如 02:11:22:33:44:55')
    if (selected.includes(mac)) return setError('该 MAC 地址已选择')
    onChange([...selected, mac])
    setManual(null)
    setSearch('')
    setError('')
  }

  return (
    <Popover open={open} onOpenChange={(next) => {
      setOpen(next)
      setSearch('')
      setManual(null)
      setError('')
    }}>
      <PopoverTrigger render={<Button id={id} type="button" variant="outline" disabled={disabled}
        aria-invalid={invalid} className="w-full min-w-0 justify-between" />}>
        <span className="truncate">{selected.length ? selected.map((mac) => known.get(mac)?.name || mac).join(', ') : '无'}</span>
        <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[min(26rem,var(--available-height))] w-[min(23rem,calc(100vw-2rem))] overflow-hidden">
        <PopoverTitle className="sr-only">选择设备 MAC 地址</PopoverTitle>
        <div className="flex items-center gap-2">
          <InputGroup className="min-w-0">
            <InputGroupAddon><SearchIcon /></InputGroupAddon>
            <InputGroupInput aria-label="搜索设备" placeholder="搜索设备名、IP 或 MAC" value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} />
          </InputGroup>
          {selected.length > 0 && <Button type="button" size="sm" variant="ghost" onClick={() => onChange([])}>清空</Button>}
        </div>
        <div className="flex min-h-0 flex-col gap-2 overflow-y-auto">
          {shown.map(({ mac, name, addresses }) => (
            <FieldLabel key={mac} className="w-full">
              <Field orientation="horizontal">
                <Checkbox checked={selected.includes(mac)} aria-label={name ? `${name} ${mac}` : mac}
                  onCheckedChange={(checked) => onChange(checked ? [...selected, mac] : selected.filter((item) => item !== mac))} />
                <FieldContent className="min-w-0" title={[name, ...addresses, mac].filter(Boolean).join('\n')}>
                  <FieldTitle className="max-w-full"><span className="truncate">{name || mac}</span></FieldTitle>
                  {addresses.length > 0 && <FieldDescription className="truncate">{addresses.join(', ')}</FieldDescription>}
                  {name && <FieldDescription>{mac}</FieldDescription>}
                </FieldContent>
              </Field>
            </FieldLabel>
          ))}
          {(!shown.length || devices.error) && (
            <p className="px-2 py-4 text-center text-xs text-muted-foreground">
              {devices.error ? '读取设备失败，仍可手动添加' : devices.isLoading ? '正在读取设备…' : filter ? '没有匹配的设备' : '暂无可用设备'}
            </p>
          )}
        </div>
        <div className="min-w-0">
          {manual === null ? (
            <Button type="button" size="sm" variant="ghost" className="w-full justify-start"
              onClick={() => setManual(normalizeMac(search) ?? '')}><PlusIcon />手动添加 MAC 地址</Button>
          ) : (
            <>
              <div className="flex items-center gap-1.5">
                <Input autoFocus aria-label="手动输入 MAC 地址"
                  placeholder="02:11:22:33:44:55" spellCheck={false} value={manual} aria-invalid={!!error}
                  onChange={(event) => { setManual(event.target.value); setError('') }}
                  onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add() } }} />
                <Button type="button" size="sm" onClick={add}>添加</Button>
                <Button type="button" size="icon-sm" variant="ghost" aria-label="取消手动添加"
                  onClick={() => { setManual(null); setError('') }}><XIcon /></Button>
              </div>
              {error && <p role="alert" className="mt-1.5 text-xs text-destructive">{error}</p>}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
