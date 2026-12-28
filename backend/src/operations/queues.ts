import { Pool } from 'pg'
import { environment } from '../config/environment.js'
import { diagnostic } from '../logging.js'
import { cachedProbe } from './probe.js'

const url = new URL(environment.DATABASE_URL)
url.searchParams.set('application_name', 'vivaderma-operations')
url.searchParams.set('statement_timeout', '1000')
url.searchParams.set('lock_timeout', '200')
url.searchParams.set('options', '-c default_transaction_read_only=on')
const pool = new Pool({ connectionString: url.toString(), max: 1, connectionTimeoutMillis: 750,
  statement_timeout: 1000, lock_timeout: 200, query_timeout: 1500, allowExitOnIdle: true })
pool.on('error', () => diagnostic('database', 'POOL_ERROR', 'error'))
export function monitoringPoolMetrics() { return { max: 1, total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount } }
export function closeMonitoringPool() { return pool.end() }

// Every predicate and table name is a closed, source-authored constant. No
// caller inputs, rows, IDs, addresses, job payloads, or query texts are returned.
const queues = {
  callbacks: { table: 'callback_notifications', pending: "delivery_state='PENDING'", due: 'next_attempt_at', created: '(SELECT created_at FROM customer_requests WHERE id=callback_notifications.request_id)',
    failed: "delivery_state='FAILED'", quarantined: "delivery_state IN ('QUARANTINED','AMBIGUOUS')", stale: "delivery_state='SENDING' AND next_attempt_at<=now()" },
  notifications: { table: 'in_app_notification_jobs', pending: 'true', due: 'created_at', created: 'created_at' },
  sms: { table: 'sms_jobs', pending: "status='PENDING'", due: 'due_at', created: 'created_at', failed: "status='FAILED'", quarantined: "status='FAILED' AND failure='AMBIGUOUS'", stale: "status='PROCESSING' AND claimed_at<now()-interval '2 minutes'" },
  appointmentReminders: { table: 'sms_jobs', pending: "status='PENDING' AND event='APPOINTMENT_REMINDER'", due: 'due_at', created: 'created_at', failed: "status='FAILED' AND event='APPOINTMENT_REMINDER'" },
  registration: { table: 'account_email_intake', pending: "kind='REGISTER' AND processed_at IS NULL AND attempts<5 AND expires_at>now()", due: 'due_at', created: 'requested_at', failed: "kind='REGISTER' AND processed_at IS NULL AND attempts>=5" },
  recovery: { table: 'account_email_intake', pending: "kind='RESET' AND processed_at IS NULL AND attempts<5 AND expires_at>now()", due: 'due_at', created: 'requested_at', failed: "kind='RESET' AND processed_at IS NULL AND attempts>=5" },
  accountEmail: { table: 'account_email_jobs', pending: "status='PENDING'", due: 'due_at', created: '(SELECT created_at FROM account_actions WHERE id=account_email_jobs.action_id)', failed: "status='FAILED'", stale: "status='PROCESSING' AND due_at<=now()" },
  payments: { table: 'shop_payments', pending: "state IN ('CREATING','OPEN') OR (state='PAID' AND stripe_tax_sale_id IS NULL)", due: 'created_at', failed: "state='REVIEW' OR needs_review", quarantined: "needs_review" },
  refunds: { table: 'shop_refunds', pending: "state IN ('REQUESTED','PENDING') OR (state='SUCCEEDED' AND stripe_reversal_id IS NULL)", due: 'created_at', failed: "state IN ('FAILED','CANCELED')",
    quarantined: "(state IN ('REQUESTED','PENDING') OR (state='SUCCEEDED' AND stripe_reversal_id IS NULL)) AND EXISTS (SELECT 1 FROM shop_payment_events e WHERE e.payment_id=shop_refunds.payment_id AND e.source_key IN ('dispatch-review:refund:' || shop_refunds.id::text, 'dispatch-review:tax-reversal:' || shop_refunds.id::text))" },
  reservationExpiry: { table: 'shop_orders', pending: "status='PENDING_PAYMENT' AND expires_at<=now() AND NOT EXISTS (SELECT 1 FROM shop_payments p WHERE p.order_id=shop_orders.id)", due: 'expires_at' },
} satisfies Record<string, {table: string; pending: string; due: string; created?: string; failed?: string; quarantined?: string; stale?: string}>
type Queue = {table: string; pending: string; due: string; created?: string; failed?: string; quarantined?: string; stale?: string}
const cap = 10_001
function count(table: string, filter: string | undefined) {
  return filter ? `(SELECT count(*)::int FROM (SELECT 1 FROM ${table} WHERE (${filter}) LIMIT ${cap}) counted)` : 'NULL'
}
function queueSql(value: Queue) {
  return `(SELECT jsonb_build_object('pending', count(*)::int, 'overdue', count(*) FILTER (WHERE due<=now()),
    'oldestOverdueAgeSeconds', coalesce(greatest(0, extract(epoch FROM now()-min(due)))::bigint, 0),
    'oldestPendingAgeSeconds', coalesce(greatest(0, extract(epoch FROM now()-min(created)))::bigint, 0),
    'failed', ${count(value.table,value.failed)}, 'quarantined', ${count(value.table,value.quarantined)}, 'stale', ${count(value.table,value.stale)})
    FROM (SELECT ${value.due} AS due, ${value.created ?? value.due} AS created FROM ${value.table} WHERE (${value.pending}) ORDER BY ${value.due} LIMIT ${cap}) pending)`
}
const monitored = Object.entries(queues).filter(([name]) =>
  environment.STAFF_PORTAL_ONLY !== 'true' && (environment.PATIENT_BOOKING_ONLY !== 'true' ||
    ['registration', 'recovery', 'accountEmail'].includes(name) ||
    (environment.CLIENT_SKINCARE_ENABLED === 'true' && name === 'notifications')))
const sql = `SELECT jsonb_build_object(${monitored.map(([name,value]) => `'${name}', ${queueSql(value)}`).join(',')}${monitored.length ? ',' : ''}
 'rateCleanup', (SELECT jsonb_build_object('expired', count(*)::int) FROM (SELECT 1 FROM rate_limit_buckets WHERE next_at <= (extract(epoch FROM clock_timestamp())*1000)::bigint LIMIT ${cap}) expired)) AS queues,
 (SELECT jsonb_build_object('connections', count(*) FILTER (WHERE backend_type='client backend'), 'active', count(*) FILTER (WHERE state='active' AND backend_type='client backend'),
 'lockWaits', count(*) FILTER (WHERE wait_event_type='Lock'), 'maxConnections', current_setting('max_connections')::int,
 'reservedConnections', current_setting('superuser_reserved_connections')::int + current_setting('reserved_connections')::int)
 FROM pg_stat_activity) AS database`
export const queueSnapshot = cachedProbe(async () => {
  const { rows } = await pool.query<{ queues: unknown; database: unknown }>(sql)
  return { sampledAt: Date.now(), countCap: cap, ...rows[0] }
}, 15_000, 1400)
