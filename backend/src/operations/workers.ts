import { performance } from 'node:perf_hooks'
import { diagnostic } from '../logging.js'

export const workerNames = ['callbacks', 'payments', 'notifications', 'sms', 'accountIntake', 'accountEmail', 'rateCleanup'] as const
export type WorkerName = typeof workerNames[number]
type WorkerResult = void | { failures?: number; skipped?: boolean }
type FailureCode = Parameters<typeof diagnostic>[1]
type State = {
  enabled: boolean; intervalMs: number; running: boolean; runs: number; failures: number; consecutiveFailures: number; skipped: number;
  lastStartedAt: number | null; lastCompletedAt: number | null; lastSuccessAt: number | null; lastFailureAt: number | null; lastDurationMs: number | null; lastScheduleDelayMs: number | null; maxScheduleDelayMs: number;
}
const states: Partial<Record<WorkerName, State>> = {}
export function workerMetrics() {
  return Object.fromEntries(workerNames.map(name => [name, states[name] ? { ...states[name] } : null]))
}
export function createPeriodicWorker(name: WorkerName, intervalMs: number, task: () => Promise<WorkerResult>, code: FailureCode, enabled = true) {
  const state: State = { enabled, intervalMs, running: false, runs: 0, failures: 0, consecutiveFailures: 0, skipped: 0,
    lastStartedAt: null, lastCompletedAt: null, lastSuccessAt: null, lastFailureAt: null, lastDurationMs: null, lastScheduleDelayMs: null, maxScheduleDelayMs: 0 }
  states[name] = state
  let timer: ReturnType<typeof setInterval> | undefined
  let active: Promise<void> | undefined
  let stopped = false
  function failure(count: number) {
    state.failures += count
    state.consecutiveFailures++
    state.lastFailureAt = Date.now()
  }
  function run(scheduledAt?: number) {
    if (!enabled || stopped) return Promise.resolve()
    if (active) return active
    const started = performance.now()
    if (scheduledAt !== undefined) {
      state.lastScheduleDelayMs = Math.round(Math.max(0, started - scheduledAt))
      state.maxScheduleDelayMs = Math.max(state.maxScheduleDelayMs, state.lastScheduleDelayMs)
    }
    state.running = true
    state.runs++
    state.lastStartedAt = Date.now()
    active = Promise.resolve().then(task).then(result => {
      if (result?.skipped) state.skipped++
      else if (result?.failures) failure(result.failures)
      else { state.lastSuccessAt = Date.now(); state.consecutiveFailures = 0 }
    }).catch(() => {
      failure(1)
      diagnostic('worker', code, 'error')
    }).finally(() => {
      state.running = false
      state.lastCompletedAt = Date.now()
      state.lastDurationMs = Math.round(performance.now() - started)
      active = undefined
    })
    return active
  }
  return {
    run,
    start(immediate = true) {
      if (timer || !enabled) return
      stopped = false
      if (immediate) void run(performance.now())
      let due = performance.now() + intervalMs
      timer = setInterval(() => {
        const scheduledAt = due
        due = performance.now() + intervalMs
        void run(scheduledAt)
      }, intervalMs)
      timer.unref()
    },
    stop() {
      stopped = true
      clearInterval(timer)
      timer = undefined
      return active ?? Promise.resolve()
    },
  }
}
