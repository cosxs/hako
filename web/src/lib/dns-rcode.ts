// The mnemonic table used by sing-box 1.15.0-beta.3 (miekg/dns v1.1.72).
// The same code may also be entered as a decimal number, including zero.
export const DNS_RCODES: Record<string, number> = {
  NOERROR: 0, FORMERR: 1, SERVFAIL: 2, NXDOMAIN: 3, NOTIMP: 4, REFUSED: 5,
  YXDOMAIN: 6, YXRRSET: 7, NXRRSET: 8, NOTAUTH: 9, NOTZONE: 10, DSOTYPENI: 11,
  BADSIG: 16, BADKEY: 17, BADTIME: 18, BADMODE: 19, BADNAME: 20, BADALG: 21,
  BADTRUNC: 22, BADCOOKIE: 23,
}

export const RCODE_ERROR = '请选择响应码名称，或输入 0 到 4095 的整数'

export function parseRcode(input: unknown): string | number | undefined {
  if (typeof input !== 'string' && typeof input !== 'number') return
  const value = String(input).trim().toUpperCase()
  if (/^\d+$/.test(value) && Number(value) <= 0xfff) return Number(value)
  if (value === 'NOTIMPL') return 'NOTIMP'
  if (Object.hasOwn(DNS_RCODES, value)) return value
}
