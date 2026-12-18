type Result = { url: string } | { error: true } | null
type Listener = (result: Result) => void
type Job = {
  actor: string
  src: string
  listeners: Map<Listener, number>
  state: 'queued' | 'loading' | 'waiting' | 'settled'
  result: Result
  retries: number
  controller?: AbortController
  timer?: ReturnType<typeof setTimeout>
}

// Only mounted consumers own an object URL. Never share it across identities.
const jobs = new Map<string, Job>()
const limit = 2
let running = 0

function notify(job: Job, result: Result) {
  job.result = result
  for (const listener of job.listeners.keys()) listener(result)
}

function dispose(job: Job) {
  job.controller?.abort()
  clearTimeout(job.timer)
  if (job.result && 'url' in job.result) URL.revokeObjectURL(job.result.url)
  job.listeners.clear()
}

export function clearPrivateImages() {
  const hadImages = jobs.size > 0
  for (const job of jobs.values()) {
    for (const listener of job.listeners.keys()) listener(null)
    dispose(job)
  }
  jobs.clear()
  return hadImages
}

function pump() {
  while (running < limit) {
    let next: Job | undefined
    let priority = -1
    for (const job of jobs.values()) {
      if (job.state !== 'queued') continue
      const rank = Math.max(...job.listeners.values())
      if (rank > priority) {
        priority = rank
        next = job
      }
    }
    if (!next) return
    void download(next)
  }
}

function retryDelay(header: string | null, attempt: number) {
  const requested = header && /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header ?? '') - Date.now()
  return Math.max(requested || 0, 250 * 2 ** attempt) + Math.random() * 200
}

async function download(job: Job) {
  job.state = 'loading'
  running++
  const controller = new AbortController()
  job.controller = controller
  const timeout = setTimeout(() => controller.abort(), 20_000)
  try {
    const response = await fetch(job.src, {
      signal: controller.signal, credentials: 'include', cache: 'no-store',
      referrerPolicy: 'no-referrer', redirect: 'error', headers: { 'X-Step-Actor': job.actor },
    })
    if (job.listeners.size && (response.status === 401 || response.status === 409) && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('session-check'))
    }
    if (response.status === 503 && job.retries < 3) {
      const body = await response.json()
      if (!job.listeners.size) return
      if (body?.error?.code === 'PHOTO_BUSY') {
        const delay = retryDelay(response.headers.get('Retry-After'), job.retries++)
        // Do not hold a slot during backoff or retry sooner than a long server delay.
        if (delay <= 60_000) {
          job.state = 'waiting'
          job.timer = setTimeout(() => {
            job.timer = undefined
            job.state = 'queued'
            pump()
          }, delay)
          return
        }
      }
    }
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'image/webp') {
      if (!response.bodyUsed) await response.body?.cancel()
      throw new Error('Photo unavailable')
    }
    const blob = await response.blob()
    if (job.listeners.size) notify(job, { url: URL.createObjectURL(blob) })
  } catch {
    if (job.listeners.size) notify(job, { error: true })
  } finally {
    clearTimeout(timeout)
    job.controller = undefined
    if (!job.timer) job.state = 'settled'
    running--
    pump()
  }
}

export function subscribeImage(actor: string, src: string, priority: number, listener: Listener) {
  const key = JSON.stringify([actor, src])
  let job = jobs.get(key)
  if (!job) {
    job = { actor, src, state: 'queued', retries: 0, result: null, listeners: new Map() }
    jobs.set(key, job)
  }
  const current = job
  current.listeners.set(listener, priority)
  listener(current.result)
  // Batch a render's subscriptions, including Strict Mode's immediate remount.
  queueMicrotask(pump)
  return {
    prioritize(rank: number) {
      if (current.listeners.has(listener)) current.listeners.set(listener, rank)
    },
    retry() {
      if (!current.listeners.has(listener) || current.state !== 'settled') return
      if (current.result && 'url' in current.result) URL.revokeObjectURL(current.result.url)
      notify(current, null)
      current.retries = 0
      current.state = 'queued'
      pump()
    },
    unsubscribe() {
      if (!current.listeners.delete(listener) || current.listeners.size) return
      jobs.delete(key)
      dispose(current)
    },
  }
}
