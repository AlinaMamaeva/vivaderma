// A fresh API without background workers or restored authentication cookies.
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import { app } from '../../dist/app.js'
import { prisma } from '../../dist/config/database.js'

const db = new URL(process.env.DATABASE_URL)
if (db.hostname !== '127.0.0.1' || !db.port || db.port === '5432' || db.pathname !== '/h4_restored') process.exit(1)
const { emails, password, content, draft } = JSON.parse(readFileSync(0, 'utf8'))
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const api = 'http://127.0.0.1:' + server.address().port + '/api'
try {
  for (const [index, status] of [[1, 200], [2, 404]]) {
    const login = await fetch(api + '/auth/login', {
      method: 'POST', headers: { origin: process.env.CORS_ORIGINS, 'content-type': 'application/json' },
      body: JSON.stringify({ email: emails[index], password }),
    })
    if (login.status !== 200) throw Error()
    const headers = { cookie: login.headers.get('set-cookie').split(';')[0] }
    if ((await fetch(api + content, { headers })).status !== status) throw Error()
    if ((await fetch(api + '/account/photos/' + draft + '/content', { headers })).status !== 404) throw Error()
  }
} catch { process.exitCode = 1 }
finally { server.close(); await prisma.$disconnect() }
