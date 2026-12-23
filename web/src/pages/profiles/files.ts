export function importedTitle(content: string, filename: string) {
  const value = JSON.parse(content)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('请导入 sing-box JSON 对象')
  return filename.replace(/\.json$/i, '')
}

export function downloadJSON(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
