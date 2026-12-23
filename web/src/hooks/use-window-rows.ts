import { useLayoutEffect, useRef, useState } from 'react'

// Only for the page's single-line rule rows and equal-height policy cards.
// Keep the native document scroll position and the original table/grid layout.
type Range = { start: number; end: number; step: number; columns: number }
const threshold = 80

export function useWindowRows<E extends HTMLElement>(count: number, layout: 'sort' | 'table' | 'grid', pinned = -1) {
  const ref = useRef<E>(null)
  const [range, setRange] = useState<Range>({ start: 0, end: 40, step: 37, columns: 1 })
  const enabled = count > threshold

  useLayoutEffect(() => {
    const root = ref.current
    if (!enabled || !root) return
    let frame = 0
    let step = 0, columns = 1
    function update() {
      frame = 0
      if (!root || !step) return
      const top = root.getBoundingClientRect().top
      const n = Math.ceil(count / columns)
      const start = Math.min(n - 1, Math.max(0, Math.floor(-top / step) - 5))
      const end = Math.min(n, Math.max(start + 1, Math.ceil((window.innerHeight - top) / step) + 5))
      setRange(old => old.start === start && old.end === end && old.step === step && old.columns === columns
        ? old : { start, end, step, columns })
    }
    const measure = () => {
      // Collapsed table borders make the rows adjoining a spacer half
      // a pixel shorter. Measure an interior row to avoid cumulative drift.
      const items = root.querySelectorAll<HTMLElement>(':scope > :not([aria-hidden="true"])')
      const row = items[1] ?? items[0]
      if (!row || (layout !== 'grid' && items.length < 3 && step)) return
      const style = getComputedStyle(root)
      columns = layout === 'grid' ? Math.max(1, style.gridTemplateColumns.split(' ').length) : 1
      step = row.getBoundingClientRect().height + (parseFloat(style.rowGap) || 0)
      update()
    }
    const scroll = () => { if (!frame) frame = requestAnimationFrame(update) }
    const resize = new ResizeObserver(measure)
    measure()
    resize.observe(root)
    resize.observe(document.body)
    window.addEventListener('scroll', scroll, { passive: true })
    window.addEventListener('resize', measure)
    return () => {
      resize.disconnect()
      window.removeEventListener('scroll', scroll)
      window.removeEventListener('resize', measure)
      cancelAnimationFrame(frame)
    }
  }, [count, enabled, layout])

  if (!enabled) return { ref, start: 0, end: count, before: 0, after: 0 }
  // Keep the active drag source mounted across scroll boundaries.
  const { columns, step } = range
  const n = Math.ceil(count / columns)
  const pinnedRow = Math.floor(pinned / columns)
  const first = Math.min(n - 1, pinnedRow < 0 ? range.start : Math.min(range.start, pinnedRow))
  const last = Math.min(n, Math.max(first + 1, range.end, pinnedRow + 1))
  return {
    ref, start: first * columns, end: Math.min(last * columns, count),
    before: first * step, after: (n - last) * step,
  }
}
