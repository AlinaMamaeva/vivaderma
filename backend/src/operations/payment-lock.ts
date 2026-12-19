import { Pool } from 'pg'
import { environment } from '../config/environment.js'
import { diagnostic } from '../logging.js'

const url = new URL(environment.DATABASE_URL)
url.searchParams.set('application_name', 'vivaderma-payment-lock')
const pool = new Pool({ connectionString: url.toString(), max: 1, connectionTimeoutMillis: 1000, query_timeout: 1500, allowExitOnIdle: true })
pool.on('error', () => diagnostic('database', 'POOL_ERROR', 'error'))
const namespace = 740923
let active = false
export function paymentPoolMetrics() { return { max: 1, total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount, active } }
export function closePaymentPool() { return pool.end() }

// A session-level nonblocking advisory lock serializes scheduled financial
// reconciliation across API and CLI processes. No long transaction or core
// pool connection is held across provider I/O. Existing provider idempotency
// is still required if this dedicated connection is lost during an operation.
export async function withPaymentMaintenanceLock<T>(work: (assertHeld: () => Promise<void>) => Promise<T>): Promise<T | undefined> {
  if (active) return undefined
  active = true
  try {
    const client = await pool.connect()
    let acquired = false
    let invalid = false
    const lost = () => { invalid = true }
    client.on('error', lost)
    try {
      try {
        const result = await client.query<{ acquired: boolean }>('SELECT pg_try_advisory_lock($1, 1) AS acquired', [namespace])
        acquired = result.rows[0].acquired
      } catch (error) { invalid = true; throw error }
      if (!acquired) return undefined
      const assertHeld = async () => {
        if (invalid) throw new Error('Reconciliation lock connection lost')
        // Check the same physical session before admitting each new unit of
        // external work. An idle, severed socket cannot silently authorize
        // the remainder of a batch. Existing in-flight provider calls still
        // require their own stable idempotency and reconciliation.
        try {
          const result = await client.query<{ held: boolean }>("SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid() AND classid=$1::oid AND objid=1 AND objsubid=2 AND granted) AS held", [namespace])
          if (!result.rows[0].held) throw new Error('Reconciliation lock is no longer held')
        }
        catch (error) { invalid = true; throw error }
      }
      const value = await work(assertHeld)
      if (invalid) throw new Error('Reconciliation lock connection lost')
      return value
    } finally {
      if (acquired && !invalid) {
        try { const result = await client.query<{ unlocked: boolean }>('SELECT pg_advisory_unlock($1, 1) AS unlocked', [namespace]); invalid = !result.rows[0].unlocked }
        catch { invalid = true }
      }
      client.removeListener('error', lost)
      client.release(invalid)
      if (invalid) throw new Error('Reconciliation lock connection lost')
    }
  } finally { active = false }
}
