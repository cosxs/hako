import { useSyncExternalStore } from 'react'

const small = window.matchMedia('(max-width: 767px)')

function subscribe(notify: () => void) {
  small.addEventListener('change', notify)
  return () => small.removeEventListener('change', notify)
}

export function useIsMobile() {
  return useSyncExternalStore(subscribe, () => small.matches)
}
