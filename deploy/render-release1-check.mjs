import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import pg from 'pg'

// Verify the production environment and actual database before a service listens.
// Errors are intentionally fixed labels: no URLs, credential or row data in logs.
const env = process.env
const fixed = {
  NODE_ENV: 'production', PUBLIC_RELEASE_ONLY: 'true', AUTH_COOKIE_SECURE: 'true',
  BACKEND_HOST: '127.0.0.1', BACKEND_PORT: '3002', PORT: '10000', TRUSTED_PROXY_CIDRS: '127.0.0.1/32',
  DATABASE_POOL_MAX: '5', PRIVATE_PHOTO_WRITES: 'paused', ACCOUNT_EMAIL_PROVIDER: 'disabled',
  SMS_PROVIDER: 'disabled', VOICE_PROVIDER: 'disabled', WRITING_PROVIDER: 'disabled',
  ACCOUNT_EMAIL_APPROVED: 'false', SMS_ENABLED: 'false', SMS_EXTERNAL_APPROVED: 'false', SMS_WORKER_ENABLED: 'false',
  VOICE_EXTERNAL_APPROVED: 'false', WRITING_EXTERNAL_APPROVED: 'false', WRITING_CLINICAL_ENABLED: 'false',
  WRITING_NONCLINICAL_ENABLED: 'false', WRITING_PATIENT_DATA_APPROVED: 'false', CALLBACK_EMAIL_APPROVED: 'false',
  CALLBACK_SMS_APPROVED: 'false', STRIPE_PAYMENTS_ENABLED: 'false', STRIPE_LIVE_PAYMENTS_ENABLED: 'false',
  STRIPE_TAX_ENABLED: 'false', DEV_CHECKOUT_ENABLED: 'false',
}
try {
  for (const [key, value] of Object.entries(fixed)) assert.equal(env[key], value)
  const absent = ['AUTH_JWT_SECRET', 'ADMIN_MFA_KEY', 'ACCOUNT_EMAIL_SECRET', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET',
    'ACCOUNT_RESEND_API_KEY', 'RESEND_API_KEY', 'SMS_TWILIO_AUTH_TOKEN', 'TWILIO_AUTH_TOKEN', 'OPENAI_API_KEY',
    'WRITING_OPENAI_API_KEY', 'PATIENT_PHOTO_DIR', 'NODE_TLS_REJECT_UNAUTHORIZED', 'DEBUG', 'NODE_DEBUG', 'NODE_DEBUG_NATIVE']
  assert.ok(absent.every(key => !env[key]))
  assert.match(env.RATE_LIMIT_SECRET, /^[a-f0-9]{64}$/i)
  if (env.OPERATIONS_TOKEN) {
    assert.match(env.OPERATIONS_TOKEN, /^[a-f0-9]{64}$/i)
    assert.notEqual(env.OPERATIONS_TOKEN.toLowerCase(), env.RATE_LIMIT_SECRET.toLowerCase())
  }
  assert.match(env.RENDER_EXTERNAL_HOSTNAME, /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.onrender\.com$/)
  const origins = ['https://vivadermaclinic.com', 'https://www.vivadermaclinic.com', 'https://' + env.RENDER_EXTERNAL_HOSTNAME]
  const actual = (env.CORS_ORIGINS ?? '').split(',')
  assert.equal(new Set(actual).size, actual.length)
  assert.deepEqual([...actual].sort(), origins.sort())
  const database = new URL(env.DATABASE_URL)
  assert.ok(['postgres:', 'postgresql:'].includes(database.protocol) && database.pathname === '/vivaderma_release1')
  assert.equal(database.username, 'vivaderma_release1_app')
  assert.ok(database.hostname && !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname))
  assert.equal(database.searchParams.get('sslmode'), 'require')
  assert.equal(database.searchParams.get('uselibpqcompat'), 'true')
} catch {
  console.error('Release 1 configuration rejected.')
  process.exit(1)
}
const client = new pg.Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 5000, query_timeout: 5000 })
try {
  await client.connect()
  await client.query('BEGIN READ ONLY')
  const { rows: [identity] } = await client.query("SELECT current_database() AS name, current_user AS role, current_setting('server_version_num')::int AS version")
  assert.equal(identity.name, 'vivaderma_release1')
  assert.equal(identity.role, 'vivaderma_release1_app')
  const { rows: [transport] } = await client.query('SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()')
  assert.equal(transport.ssl, true)
  assert.ok(identity.version >= 170012 && identity.version < 180000)
  const expected = JSON.parse(await readFile(new URL('./release-migrations.json', import.meta.url), 'utf8'))
  assert.equal(expected.length, 23)
  const { rows } = await client.query('SELECT migration_name AS name, checksum, finished_at IS NOT NULL AS finished, rolled_back_at IS NULL AS active FROM public._prisma_migrations ORDER BY migration_name')
  assert.ok(rows.every(row => row.finished && row.active))
  assert.deepEqual(rows.map(({ name, checksum }) => ({ name, checksum })), expected)
  await client.query('COMMIT')
  console.log('Release 1 database identity, PostgreSQL 17 patch level and 23 migration checksums verified.')
} catch {
  console.error('Release 1 database verification failed.')
  process.exitCode = 1
} finally {
  await client.end().catch(() => {})
}
