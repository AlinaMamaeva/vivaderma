// Dashboard timestamps are ISO instants serialized by the API, never local wall times.
export function dashboardInstant(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return undefined
  const instant = new Date(value)
  if (!Number.isFinite(instant.getTime())) return undefined
  // Date accepts impossible dates such as February 30 and rolls them into March.
  const calendar = new Date(value.slice(0, 10) + 'T00:00:00Z')
  return calendar.toISOString().startsWith(value.slice(0, 10)) ? instant : undefined
}

export function dashboardDate(asOf: unknown, timeZone: string, fallback = new Date()) {
  const instant = dashboardInstant(asOf) ?? fallback
  const date = new Intl.DateTimeFormat('en-US', { timeZone, dateStyle: 'full' }).format(instant)
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(instant)
  const day = ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)?.value).join('-')
  const zone = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'long' })
    .formatToParts(instant).find(part => part.type === 'timeZoneName')?.value
  return { date, day, zone }
}
