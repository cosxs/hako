import { useSave } from '@/hooks/use-save'
import { inboundLabel, setInboundEnabled, type Device, type Inbound } from '@/lib/takeover'
import { validateActivation } from '@/pages/takeover/config'

type Toggle = { snapshot: Device; section: Inbound; on: boolean }

// Validate when enabling only, so a malformed listener can still be stopped.
export function useInboundToggle(done?: (on: boolean) => string) {
  return useSave(
    ({ snapshot, section, on }: Toggle) => {
      if (on) validateActivation(snapshot, section)
      return setInboundEnabled(snapshot, section, on)
    },
    ({ section, on }) => done?.(on) ?? (on ? '已启用 ' : '已停用 ') + inboundLabel(section),
    undefined, { inbounds: true },
  )
}
