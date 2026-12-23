// the dialogs that edit, with the form, zod and the sortable list they take,
// loaded apart from the page: when the page is idle, or on opening one

export const loaders = {
  node: () => import('@/pages/policy/nodes/dialog'),
  group: () => import('@/pages/policy/groups/dialog'),
}

// fetches them ahead, so a dialog opens at once
export function preloadDialogs() {
  const load = () => Object.values(loaders).forEach((loader) => loader().catch(() => {}))
  if ('requestIdleCallback' in window) {
    const idle = window.requestIdleCallback(load)
    return () => window.cancelIdleCallback(idle)
  }
  const timer = setTimeout(load, 1000)
  return () => clearTimeout(timer)
}
