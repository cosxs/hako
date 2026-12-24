export const URL_PATTERN = /^https?:\/\/\S+$/

export function invalid(meta: { isTouched: boolean; isValid: boolean }) {
  return meta.isTouched && !meta.isValid
}
