import type { KeyboardEvent } from 'react'

export function actionLabel(verb: string, label: string) {
  return verb + (/^[A-Za-z0-9]/.test(label) ? ' ' : '') + label
}

export function rowActions(id: string, selected: string | null, select: (id: string) => void,
  open?: () => void, remove?: () => void, sortable = false) {
  return {
    tabIndex: 0,
    'data-state': selected === id ? 'selected' : undefined,
    onClick: () => select(id),
    onDoubleClick: open,
    onKeyDown(event: KeyboardEvent) {
      if (event.target !== event.currentTarget) return
      if (!sortable && event.key === 'Enter' && open) {
        event.preventDefault()
        open()
      } else if ((event.key === 'Delete' || event.key === 'Backspace') && remove) {
        event.preventDefault()
        remove()
      }
    },
  }
}
