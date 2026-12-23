import type { QueryClient } from '@tanstack/react-query'

export const writeScope = { id: 'hako-config' }
export const saveKey = ['hako', 'save'] as const

// The manager uses one revision across all editable scopes. Expire inactive
// snapshots too, but wait only for mounted editors, never for telemetry.
const snapshots = new Set(['profile', 'profiles', 'device', 'settings'])

export function invalidateProfile(client: QueryClient) {
  return client.invalidateQueries({
    queryKey: ['hako'],
    predicate: ({ queryKey }) => snapshots.has(String(queryKey[1])),
  }, { throwOnError: true })
}

export function discardEdits(client: QueryClient) {
  return client.resetQueries({
    queryKey: ['hako'],
    predicate: ({ queryKey }) => snapshots.has(String(queryKey[1])) || queryKey[1] === 'profile-view',
  })
}

export function refreshRuntime(client: QueryClient) {
  return client.invalidateQueries({ queryKey: ['hako', 'outbounds'] })
}
