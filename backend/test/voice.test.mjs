import { fixtureFetch, configureMockAccountEmail } from './helpers/registration-client.mjs'
import { verifiedPatient } from './helpers/verified-patient.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'

function tone(seconds) {
  const rate = 16000
  const bytes = Math.round(rate * seconds) * 2
  const wav = Buffer.alloc(44 + bytes)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + bytes, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(bytes, 40)
  for (let i = 0; i < bytes / 2; i++) wav.writeInt16LE(Math.round(1500 * Math.sin(i * Math.PI / 20)), 44 + i * 2)
  return wav
}

function recording(content = tone(0.4), type = 'audio/wav', language = 'auto') {
  const form = new FormData()
  form.set('audio', new Blob([content], { type }), 'synthetic.wav')
  form.set('language', language)
  return form
}

test('admin dictation validates audio, gates providers and saves only explicit messages', { timeout: 30000 }, async () => {
  assert.ok(process.env.AUTH_TEST_DATABASE_URL, 'Use a disposable migrated PostgreSQL database.')
  const origin = 'https://vivaderma.example.test'
  Object.assign(process.env, {
    DATABASE_URL: process.env.AUTH_TEST_DATABASE_URL, CORS_ORIGINS: origin, NODE_ENV: 'test',
    AUTH_COOKIE_SECURE: 'true', AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
    VOICE_PROVIDER: 'disabled', VOICE_EXTERNAL_APPROVED: 'false', VOICE_MAX_SECONDS: '1',
  })
  configureMockAccountEmail(origin)
  const { app } = await import('../dist/app.js')
  const { prisma } = await import('../dist/config/database.js')
  const { environment } = await import('../dist/config/environment.js')
  const { hashPassword } = await import('../dist/services/auth.js')
  const { configuredSpeechProvider } = await import('../dist/services/voice-transcription.js')
  const { audioToolsAvailable } = await import('../dist/services/voice-audio.js')
  // Establish the real decoder prerequisite before account/HTTP fixture work.
  // If it fails, report follow-up diagnostics without retrying the assertion.
  if (!audioToolsAvailable()) {
    const diagnostics = [['FFmpeg', environment.VOICE_FFMPEG_PATH], ['FFprobe', environment.VOICE_FFPROBE_PATH]].map(([name, executable]) => {
      const result = spawnSync(executable, ['-version'], {
        env: { PATH: process.env.PATH, LC_ALL: 'C' }, timeout: 1_000, stdio: 'ignore',
      })
      return `${name}: ${result.error?.code ?? result.signal ?? result.status}`
    })
    assert.fail(`Initial application audio-tool probe failed; follow-up diagnostics: ${diagnostics.join(', ')}`)
  }
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}/api`
  const password = randomBytes(24).toString('hex')
  const adminEmail = `voice-admin-${randomUUID()}@example.test`
  const patientEmail = `voice-patient-${randomUUID()}@example.test`
  async function request(path, expected, { cookie, data, requestOrigin = origin, identity } = {}) {
    const multipart = data instanceof FormData
    const res = await fixtureFetch(base + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: {
        Origin: requestOrigin, ...(cookie && { Cookie: cookie }),
        ...(data && !multipart && { 'Content-Type': 'application/json' }),
        ...(identity && { 'X-Private-Identity': identity }),
      },
      body: multipart ? data : data === undefined ? undefined : JSON.stringify(data),
    })
    assert.equal(res.status, expected, `${path}: ${res.status === expected ? '' : await res.text()}`)
    return res
  }
  const json = async (...args) => (await request(...args)).json()
  const cookieFrom = (res) => res.headers.getSetCookie()[0].split(';')[0]
  try {
    await prisma.user.create({ data: { role: 'ADMIN', fullName: 'Fictional Admin', email: adminEmail, passwordHash: await hashPassword(password) } })
    const admin = cookieFrom(await request('/auth/login', 200, { data: { email: adminEmail, password } }))
    const patient = cookieFrom(await request('/auth/register', 201, { data: { email: patientEmail, password, fullName: 'Fictional Patient' } }))
    await verifiedPatient(prisma, patientEmail)
    const { user } = await json('/auth/me', 200, { cookie: patient })
    const { id } = await json('/account/profile', 200, { cookie: patient })
    const { code } = await json('/account/messages/verify-code', 201, { cookie: patient, data: {} })
    const staff = '/admin/patient-messages'
    await request(staff + '/patients/' + id + '/verify', 200, { cookie: admin, data: { code } })
    const { id: conversationId } = await json(staff + '/patients/' + id + '/conversation', 201, { cookie: admin, data: {} })
    const thread = staff + '/conversations/' + conversationId
    const voice = thread + '/voice'
    const upload = (data, expected) => request(voice, expected, { cookie: admin, data })
    assert.deepEqual(await json(voice, 200, { cookie: admin }), { mode: 'disabled', maxSeconds: 1 })
    await upload(recording(), 503)
    environment.VOICE_PROVIDER = 'openai'
    environment.OPENAI_API_KEY = 'unused-test-key'
    environment.OPENAI_PROJECT_ID = 'unused-test-project'
    await upload(recording(), 503)
    // Exercise the SDK multipart encoding without allowing any outbound traffic.
    const localFetch = globalThis.fetch
    const requests = []
    try {
      globalThis.fetch = async (url, init) => {
        const request = new Request(url, init)
        assert.equal(request.url, 'https://api.openai.com/v1/audio/transcriptions')
        assert.equal(request.headers.get('OpenAI-Project'), 'unused-test-project')
        const form = await request.formData()
        assert.equal(form.get('model'), 'gpt-transcribe')
        assert.equal(form.has('language'), false)
        assert.equal(form.get('file').name, 'recording.wav')
        requests.push(form.getAll('languages[]'))
        return Response.json({ text: 'Synthetic test' })
      }
      environment.VOICE_EXTERNAL_APPROVED = 'true'
      environment.VOICE_DATA_APPROVED = 'true'
      environment.VOICE_DAILY_LIMIT = 3
      const provider = configuredSpeechProvider()
      for (const language of ['en', 'ru', 'auto']) {
        assert.equal(await provider.transcribe(tone(0.4), language, new AbortController().signal), 'Synthetic test')
      }
      await assert.rejects(provider.transcribe(tone(0.4), 'en', new AbortController().signal), { code: 'PROVIDER_LIMIT' })
      assert.deepEqual(requests, [['en'], ['ru'], []])
    } finally {
      globalThis.fetch = localFetch
      environment.VOICE_EXTERNAL_APPROVED = 'false'
      environment.VOICE_DATA_APPROVED = 'false'
      environment.VOICE_DAILY_LIMIT = 0
    }
    environment.VOICE_PROVIDER = 'mock'
    process.env.NODE_ENV = 'production'
    assert.equal((await json(voice, 200, { cookie: admin })).mode, 'disabled')
    process.env.NODE_ENV = 'test'
    assert.equal((await json(voice, 200, { cookie: admin })).mode, 'mock', 'FFmpeg and FFprobe must be available')
    await request(voice, 401, { data: recording() })
    await request(voice, 403, { data: recording(), cookie: patient })
    await request(voice, 403, { data: recording(), cookie: admin, requestOrigin: 'https://other.example.test' })
    await request(voice, 409, { cookie: admin, identity: user.id })
    await request(staff + '/conversations/' + randomUUID() + '/voice', 404, { cookie: admin })
    await upload(recording(Buffer.from('not an image or audio'), 'audio/wav'), 415)
    await upload(recording(tone(0.4), 'image/png'), 415)
    await upload(recording(tone(0.4).subarray(0, 48)), 400)
    await upload(recording(tone(1.3)), 400)
    await upload(recording(Buffer.alloc(8 * 1024 * 1024 + 1)), 413)
    await upload(recording(tone(0.4), 'audio/wav', 'xx'), 400)
    const speech = configuredSpeechProvider()
    const original = speech.transcribe
    let normalized
    speech.transcribe = async (wav) => {
      normalized = wav
      assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
      throw new Error('Synthetic upstream failure')
    }
    await upload(recording(), 502)
    assert.ok(normalized.every((byte) => byte === 0))
    let markStarted, markAborted
    const started = new Promise((resolve) => { markStarted = resolve })
    const aborted = new Promise((resolve) => { markAborted = resolve })
    speech.transcribe = (wav, _language, signal) => new Promise((_resolve, reject) => {
      normalized = wav
      signal.addEventListener('abort', () => { reject(signal.reason); markAborted() }, { once: true })
      markStarted()
    })
    const controller = new AbortController()
    const cancelled = fetch(base + voice, {
      method: 'POST', headers: { Origin: origin, Cookie: admin }, body: recording(), signal: controller.signal,
    })
    const rejected = assert.rejects(cancelled, { name: 'AbortError' })
    await started
    controller.abort()
    await rejected
    await aborted
    assert.ok(normalized.every((byte) => byte === 0))
    speech.transcribe = original
    const response = await upload(recording(tone(0.4), 'audio/wav', 'ru'), 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.match((await response.json()).text, /Синтетический/)
    assert.equal(await prisma.message.count({ where: { conversationId } }), 0)
    assert.equal(await prisma.notificationJob.count({ where: { recipientId: user.id } }), 0)
    const data = { content: 'Reviewed synthetic transcript', requestId: randomUUID() }
    const sent = await json(thread + '/messages', 201, { cookie: admin, data })
    assert.equal((await json(thread + '/messages', 201, { cookie: admin, data })).id, sent.id)
    assert.equal(await prisma.message.count({ where: { conversationId } }), 1)
    assert.equal(await prisma.notificationJob.count({ where: { recipientId: user.id } }), 1)
  } finally {
    await new Promise((resolve) => server.close(resolve))
    await prisma.$disconnect()
  }
})
