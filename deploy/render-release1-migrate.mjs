import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import pg from 'pg'

// Operator-only initial migration. The public runtime never includes this file.
let client
try {
  const url = new URL(process.env.DATABASE_URL)
  assert.ok(['postgres:', 'postgresql:'].includes(url.protocol) && url.pathname === '/vivaderma_release1')
  assert.ok(url.hostname.endsWith('.render.com'))
  assert.equal(url.username, 'vivaderma_release1_owner')
  assert.equal(url.searchParams.get('sslmode'), 'require')
  assert.equal(url.searchParams.get('sslaccept'), 'strict')
  assert.ok(!url.searchParams.has('uselibpqcompat'))
  const expected = JSON.parse(await readFile('/tmp/release-migrations.json', 'utf8'))
  assert.equal(expected.length, 23)
  const checkedUrl = new URL(url.href)
  checkedUrl.searchParams.set('sslmode', 'verify-full')
  const connect = async () => {
    const connection = new pg.Client({ connectionString: checkedUrl.href, connectionTimeoutMillis: 5000, query_timeout: 5000 })
    await connection.connect()
    return connection
  }
  client = await connect()
  const { rows: [identity] } = await client.query("SELECT current_database() AS name, current_user AS role, current_setting('server_version_num')::int AS version")
  assert.equal(identity.name, 'vivaderma_release1')
  assert.equal(identity.role, 'vivaderma_release1_owner')
  assert.ok(identity.version >= 170012 && identity.version < 180000)
  const { rows: [state] } = await client.query("SELECT count(*)::int AS tables, to_regclass('public._prisma_migrations') IS NOT NULL AS initialized FROM pg_tables WHERE schemaname='public'")
  if (!state.initialized) {
    assert.equal(state.tables, 0)
    await client.end()
    client = undefined
    const result = spawnSync('npm', ['run', 'db:migrate'], { stdio: ['ignore', 'inherit', 'inherit'] })
    assert.equal(result.status, 0)
    client = await connect()
  }
  // An exact already-applied, clean baseline is a safe no-op. A partial or
  // copied clinical/financial history needs separate review; never reset it.
  await client.query('BEGIN READ ONLY')
  const { rows } = await client.query('SELECT migration_name AS name, checksum, finished_at IS NOT NULL AS finished, rolled_back_at IS NULL AS active FROM public._prisma_migrations ORDER BY migration_name')
  assert.ok(rows.every(row => row.finished && row.active))
  assert.deepEqual(rows.map(({ name, checksum }) => ({ name, checksum })), expected)
  const privateTables = [
    'users', 'auth_sessions', '"StaffAccess"', 'patient_profiles', 'appointments', 'visit_records', 'private_clinical_notes',
    'care_plans', 'care_plan_steps', 'patient_photos', 'patient_photo_submissions', 'routine_completions', 'routine_feedback',
    'messaging_verifications', 'patient_conversations', 'patient_messages', 'message_read_receipts', 'in_app_notifications',
    'customer_requests', 'contact_messages', 'callback_notifications', 'carts', 'cart_items', 'shop_orders', 'order_items',
    'order_addresses', 'inventory_reservations', 'shop_payments', 'shop_payment_events', 'shop_refunds',
    'processed_stripe_events', 'account_actions', 'account_email_jobs', 'account_email_intake', 'sms_preferences',
    'sms_jobs', 'sms_attempts', 'writing_usage',
  ]
  const { rows: [content] } = await client.query('SELECT EXISTS (' + privateTables.map(table => `SELECT 1 FROM public.${table}`).join(' UNION ALL ') + ') AS private_records')
  assert.equal(content.private_records, false)
  await client.query('COMMIT')
  console.log(state.initialized ? 'Release 1 migrations already verified; no migration executed.' : 'Initial release migrations and clean private/financial baseline verified.')
} catch {
  console.error('Release 1 migration refused or failed. Verify the target identity and migration history before retrying.')
  process.exitCode = 1
} finally {
  if (client) await client.end().catch(() => {})
}
