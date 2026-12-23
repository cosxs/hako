import { useState } from 'react'

// A form owns its baseline from the first edit until a confirmed save.
// A refresh can update an idle form without replacing an edited value.
export function useDraft<T>(latest: T) {
  const [base, setBase] = useState<T>()
  return {
    source: base ?? latest,
    onChange: () => setBase(current => current ?? latest),
    release: () => setBase(undefined),
  }
}

export type DraftEvents = { onChange: () => void; release: () => void }
