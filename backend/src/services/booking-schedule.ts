import { TZDate, tzOffset, tzScan } from '@date-fns/tz'
import { bookingSettings } from '../config/booking.js'
import type { Schedule } from '../schemas/schedule.js'

export const minuteMs = 60_000
const dayMs = 86_400_000
export type TimeRange = { startsAt: Date; endsAt: Date }

function clock(minutes: number) {
  return [Math.floor(minutes / 60), minutes % 60].map((value) => String(value).padStart(2, '0')).join(':')
}
function minutes(clockTime: string) {
  const [hour, minute] = clockTime.split(':').map(Number)
  return hour * 60 + minute
}

export const initialSchedule: Schedule = {
  timeZone: bookingSettings.timeZone,
  weekly: Array.from({ length: 7 }, (_, day) => bookingSettings.days.has(day)
    ? [{ start: clock(bookingSettings.opens), end: clock(bookingSettings.closes) }] : []),
  exceptions: [],
  slotMinutes: 30,
  minAdvanceMinutes: 0,
  maxBookingDays: 60,
}

export function clinicDateKey(date: Date, timeZone = bookingSettings.timeZone) {
  const local = new TZDate(date.getTime(), timeZone)
  return [
    String(local.getFullYear()).padStart(4, '0'),
    String(local.getMonth() + 1).padStart(2, '0'),
    String(local.getDate()).padStart(2, '0'),
  ].join('-')
}

function dayEpoch(key: string) {
  return Date.parse(key + 'T00:00:00.000Z')
}

export function bookingWindow(now: Date, settings = initialSchedule) {
  const first = dayEpoch(clinicDateKey(now, settings.timeZone))
  const keys = Array.from({ length: settings.maxBookingDays }, (_, offset) => new Date(first + offset * dayMs).toISOString().slice(0, 10))
  return { keys, firstDate: keys[0], lastDate: keys[keys.length - 1], timeZone: settings.timeZone }
}

function segments(key: string, timeZone: string) {
  const midnight = dayEpoch(key)
  const start = new Date(midnight - dayMs)
  const end = new Date(midnight + 2 * dayMs)
  const changes = tzScan(timeZone, { start, end })
  const points = [{ date: start, offset: tzOffset(timeZone, start) }, ...changes]
  return points.map(({ date, offset }, index) => ({
    from: date.getTime(), to: (points[index + 1]?.date ?? end).getTime(), offset: offset * minuteMs,
  }))
}

function mergeRanges(ranges: TimeRange[]) {
  const merged: TimeRange[] = []
  for (const range of ranges.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())) {
    const last = merged.at(-1)
    if (last && last.endsAt >= range.startsAt) {
      if (range.endsAt > last.endsAt) last.endsAt = range.endsAt
    } else {
      merged.push({ ...range })
    }
  }
  return merged
}

export function daySchedule(key: string, settings: Schedule) {
  const midnight = dayEpoch(key)
  const work = settings.weekly[new Date(midnight).getUTCDay()]
  const zone = segments(key, settings.timeZone)
  function expand(start: number, end: number) {
    // Intersect each wall-clock interval with the actual offsets in effect that day.
    return zone.flatMap(({ from, to, offset }) => {
      const startsAt = Math.max(from, midnight + start * minuteMs - offset)
      const endsAt = Math.min(to, midnight + end * minuteMs - offset)
      return startsAt < endsAt ? [{ startsAt: new Date(startsAt), endsAt: new Date(endsAt) }] : []
    })
  }

  const boundaries = work.map(({ start, end }) => ({ start: minutes(start), end: minutes(end) }))
  const working = mergeRanges(boundaries.flatMap(({ start, end }) => expand(start, end)))
  const blocked = mergeRanges(settings.exceptions.filter(({ from, to }) => from <= key && to >= key)
    .flatMap(({ interval }) => interval ? expand(minutes(interval.start), minutes(interval.end)) : expand(0, 1440)))
  const fits = ({ startsAt, endsAt }: TimeRange) => (
    working.some((item) => item.startsAt <= startsAt && item.endsAt >= endsAt)
    && !blocked.some((item) => startsAt < item.endsAt && endsAt > item.startsAt)
  )
  return { zone, midnight, boundaries, fits }
}

export function scheduledSlots(key: string, duration: number, settings = initialSchedule) {
  if (settings.weekly[new Date(dayEpoch(key)).getUTCDay()].length === 0) return []
  const { zone, midnight, boundaries, fits } = daySchedule(key, settings)
  const slots: TimeRange[] = []
  for (const { start, end } of boundaries) {
    for (let minute = start; minute < end; minute += settings.slotMinutes) {
      for (const { from, to, offset } of zone) {
        const startTime = midnight + minute * minuteMs - offset
        if (startTime < from || startTime >= to) continue
        const range = { startsAt: new Date(startTime), endsAt: new Date(startTime + duration * minuteMs) }
        if (fits(range)) slots.push(range)
      }
    }
  }
  return slots.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
}
