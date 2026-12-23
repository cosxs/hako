import { useState } from 'react'
import { toast } from 'sonner'

import { UdpNatFields } from '@/components/udp-nat-fields'
import type { EndpointContext, EndpointDraft } from '@/pages/endpoints/config'
import { generateKeypair, wireguardErrors, wireguardOptions, wireguardTabs, wireguardValues } from '@/pages/endpoints/wireguard/config'
import { WireGuardFields } from '@/pages/endpoints/wireguard/fields'
import { Peers } from '@/pages/endpoints/wireguard/peers'

export function useWireGuardDraft({ profile, section, subscribed }: EndpointContext): EndpointDraft {
  const [initial] = useState(() => wireguardValues(section?.value.type === 'wireguard' ? section : null))
  const [value, setValue] = useState(initial)
  const [generating, setGenerating] = useState(false)
  const [publicKey, setPublicKey] = useState('')

  async function generate() {
    if (generating || value.private_key) return
    setGenerating(true)
    try {
      const pair = await generateKeypair()
      setValue(current => ({ ...current, private_key: pair.private_key }))
      setPublicKey(pair.public_key)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '生成密钥失败')
    } finally {
      setGenerating(false)
    }
  }

  return {
    tabs: wireguardTabs,
    typeWidth: 'w-full @min-[19rem]:w-[calc(100%-8rem)]',
    tag: value.tag,
    setTag: tag => setValue({ ...value, tag }),
    dial: value.dial,
    setDial: dial => setValue({ ...value, dial }),
    busy: generating,
    validate: () => wireguardErrors(profile, section, value, subscribed),
    options: () => ({ before: wireguardOptions(initial), next: wireguardOptions(value) }),
    fields(tab, errors, typeField) {
      if (tab === 'peers') return <Peers value={value.peers} error={errors.peers} onChange={peers => setValue({ ...value, peers })} />
      if (tab === 'udpNat') return <UdpNatFields id="wg-udp" value={value.udpNat} errors={errors}
        onChange={udpNat => setValue({ ...value, udpNat })} />
      return <WireGuardFields typeField={typeField} value={value} setValue={setValue} errors={errors}
        generating={generating} generate={generate} publicKey={publicKey} clearPublicKey={() => setPublicKey('')} />
    },
  }
}
