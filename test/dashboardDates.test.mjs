import assert from 'node:assert/strict'
import test from 'node:test'
import { dashboardDate, dashboardInstant } from '../src/pages/admin/dashboardDates.ts'

const zone = 'America/New_York'
const fallback = new Date('2026-01-01T02:00:00Z')

test('missing and invalid timestamps use the clinic day only for the dashboard header', () => {
  for (const value of [undefined, null, '', 'invalid', 0, '2026-02-30T12:00:00Z', '2026-12-01T99:00:00Z']) {
    assert.equal(dashboardInstant(value), undefined)
    assert.equal(dashboardDate(value, zone, fallback).day, '2025-12-31')
  }
})

test('server time wins over the device clock across daylight saving boundaries', () => {
  assert.equal(dashboardDate('2026-07-01T04:30:00.000Z', zone, fallback).day, '2026-07-01')
  assert.equal(dashboardDate('2026-01-01T04:30:00.000Z', zone, fallback).day, '2025-12-31')
})
