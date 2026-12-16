/**
 * Cached Intl formatters. Building an Intl.DateTimeFormat is costly (tens of microseconds to
 * milliseconds); the same few are needed on every render, so each one is built once and reused.
 */
const dates = new Map<string, Intl.DateTimeFormat>()
const numbers = new Map<string, Intl.NumberFormat>()

export function dtf(locale?: string | string[], options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = JSON.stringify([locale, options])
  let f = dates.get(key)
  if (!f) { f = new Intl.DateTimeFormat(locale, options); dates.set(key, f) }
  return f
}

export function nfmt(locale?: string | string[], options?: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = JSON.stringify([locale, options])
  let f = numbers.get(key)
  if (!f) { f = new Intl.NumberFormat(locale, options); numbers.set(key, f) }
  return f
}
