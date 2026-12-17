import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createCallbackNotifications } from './callback-notifications.mjs'

const databasePath = resolve(process.env.VIVADERMA_DB_PATH ?? 'data/vivaderma.sqlite')
mkdirSync(dirname(databasePath), { recursive: true })
const db = new DatabaseSync(databasePath)
db.exec(`
  CREATE TABLE IF NOT EXISTS requests (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('appointment', 'callback')),
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT
`)
const insertRequest = db.prepare(
  'INSERT INTO requests (id, kind, name, email, phone, created_at) VALUES (?, ?, ?, ?, ?, ?)',
)

const notifications = createCallbackNotifications(db)

function reply(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(data))
}

const endpoints = new Map([
  ['/api/appointments', 'appointment'],
  ['/api/callbacks', 'callback'],
])

const server = createServer(async (req, res) => {
  if (req.url === '/api/health' && req.method === 'GET') {
    reply(res, 200, { status: 'ok' })
    return
  }

  const kind = endpoints.get(req.url)
  if (!kind) return reply(res, 404, { error: 'Not found.' })
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return reply(res, 405, { error: 'Method not allowed.' })
  }
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return reply(res, 415, { error: 'Expected application/json.' })
  }

  let body
  try {
    const chunks = []
    let length = 0
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      length += chunk.length
      if (length > 4096) {
        res.setHeader('Connection', 'close')
        return reply(res, 413, { error: 'Request is too large.' })
      }
      chunks.push(chunk)
    }
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return reply(res, 400, { error: 'Invalid request.' })
  }

  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  const email = typeof body?.email === 'string' ? body.email.trim() : ''
  const phone = typeof body?.phone === 'string' ? body.phone.trim() : ''
  const phoneDigits = phone.replace(/\D/g, '')
  if (!name || name.length > 120 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || phone.length > 32 || !/^\+?[\d(). -]+$/.test(phone) || phoneDigits.length < 7 || phoneDigits.length > 15) {
    return reply(res, 400, { error: 'Enter your name, a valid email address, and a valid phone number.' })
  }

  const id = randomUUID()
  try {
    insertRequest.run(id, kind, name, email, phone, new Date().toISOString())
  } catch (error) {
    console.error('Failed to save request:', error.code)
    return reply(res, 500, { error: 'We could not save your request. Please try again.' })
  }
  reply(res, 201, { id })
})

const port = Number(process.env.VIVADERMA_API_PORT ?? 3001)
server.listen(port, '127.0.0.1', () => {
  console.log(`Viva Derma API listening at http://127.0.0.1:${server.address().port}`)
  notifications.start()
})
