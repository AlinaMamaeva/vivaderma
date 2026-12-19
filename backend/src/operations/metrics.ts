import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import type { RequestHandler } from 'express'

const bounds = [5, 10, 25, 50, 100, 250, 500, 1000, 3000, 10000] as const
const latency = Array<number>(bounds.length + 1).fill(0)
const responses = { informational: 0, success: 0, redirect: 0, clientError: 0, serverError: 0, rateLimited: 0, internalError: 0, unavailable: 0, interrupted: 0 }
let requests = 0
let activeRequests = 0
let latencyTotalMs = 0
let draining = false
const loop = monitorEventLoopDelay({ resolution: 20 })
loop.enable()
const startedAt = Date.now()
const initialCpu = process.cpuUsage()
const loopWindowMs = 10_000
let loopWindow = { sampledAt: startedAt, samples: 0, p95Ms: null as number | null, maxMs: null as number | null }
let loopHighWaterMs = 0
const loopTimer = setInterval(() => {
  loopWindow = { sampledAt: Date.now(), samples: Number(loop.count),
    p95Ms: loop.count ? rounded(loop.percentile(95) / 1e6) : null, maxMs: loop.count ? rounded(loop.max / 1e6) : null }
  loopHighWaterMs = Math.max(loopHighWaterMs, loopWindow.maxMs ?? 0)
  loop.reset()
}, loopWindowMs)
loopTimer.unref()

export const observeRequests: RequestHandler = (_req, res, next) => {
  const started = performance.now()
  requests++
  activeRequests++
  let recorded = false
  function record(interrupted: boolean) {
    if (recorded) return
    recorded = true
    activeRequests--
    const ms = performance.now() - started
    const bucket = bounds.findIndex(bound => ms <= bound)
    latency[bucket < 0 ? bounds.length : bucket]++
    latencyTotalMs += ms
    if (interrupted) { responses.interrupted++; return }
    const status = res.statusCode
    if (status < 200) responses.informational++
    else if (status < 300) responses.success++
    else if (status < 400) responses.redirect++
    else if (status < 500) responses.clientError++
    else responses.serverError++
    if (status === 429) responses.rateLimited++
    if (status === 500) responses.internalError++
    if (status === 503) responses.unavailable++
  }
  res.once('finish', () => record(false))
  res.once('close', () => record(!res.writableFinished))
  next()
}
export function setDraining() { draining = true }
export function isDraining() { return draining }
function rounded(value: number) { return Number.isFinite(value) ? Math.round(value * 100) / 100 : null }
export function processMetrics() {
  const cpu = process.cpuUsage(initialCpu)
  const memory = process.memoryUsage()
  const durationMs = Date.now() - startedAt
  return {
    uptimeSeconds: Math.floor(durationMs / 1000), draining,
    requests: { total: requests, active: activeRequests, responses: { ...responses }, latencyMs: { bounds: [...bounds], counts: [...latency], total: Math.round(latencyTotalMs) } },
    eventLoop: { windowMs: loopWindowMs, lastWindow: { ...loopWindow }, highWaterMs: Math.max(loopHighWaterMs, loop.count ? rounded(loop.max / 1e6) ?? 0 : 0) },
    memoryBytes: { rss: memory.rss, heapUsed: memory.heapUsed, heapTotal: memory.heapTotal, external: memory.external },
    cpuMicroseconds: { user: cpu.user, system: cpu.system },
  }
}
