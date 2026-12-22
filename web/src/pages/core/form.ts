export const API_INPUT_WIDTH = 'w-full @sm:w-2/3 @sm:max-w-[calc(100%-14.5rem)]'
export const URL_PATTERN = /^https?:\/\/\S+$/

export function invalid(meta: { isTouched: boolean; isValid: boolean }) {
  return meta.isTouched && !meta.isValid
}
