import { performance } from 'node:perf_hooks'

// One underlying operation and one response deadline per probe. A timed-out
// dependency remains in-flight until it actually settles; subsequent callers
// receive the cached unavailability immediately, without adding queued work.
export function cachedProbe<T>(task: () => Promise<T>, ttlMs: number, timeoutMs: number) {
  let active: Promise<T | undefined> | undefined
  let response: Promise<T | undefined> | undefined
  let cached: { at: number; value: T | undefined } | undefined
  return function probe(): Promise<T | undefined> {
    if (cached && performance.now() - cached.at < ttlMs) return Promise.resolve(cached.value)
    if (response) return response
    if (active) return Promise.resolve(undefined)
    active = Promise.resolve().then(task).then(value => {
      cached = { at: performance.now(), value }
      return value
    }).catch(() => {
      cached = { at: performance.now(), value: undefined }
      return undefined
    }).finally(() => { active = undefined })
    let timer: ReturnType<typeof setTimeout>
    const deadline = new Promise<undefined>(resolve => {
      timer = setTimeout(() => { cached = { at: performance.now(), value: undefined }; resolve(undefined) }, timeoutMs)
    })
    response = Promise.race([active, deadline]).finally(() => {
      clearTimeout(timer)
      response = undefined
    })
    return response
  }
}
