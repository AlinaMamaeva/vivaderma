// Child process only. Faults are injected into this process's filesystem bindings.
// No fault controls exist in the API or its compiled dependencies.
import fs from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { spawnSync } from 'node:child_process'
import sharp from 'sharp'

const url = new URL(process.env.DATABASE_URL)
const container = process.env.H4_CONTAINER
if (!/^vd-h4-[a-f0-9]{16}$/.test(container) || url.hostname !== '127.0.0.1' || !url.port ||
    url.port === '5432' || url.pathname !== '/h4_probe' || process.env.NODE_ENV !== 'test') process.exit(1)
const port = spawnSync('docker', ['port', container, '5432/tcp'], { encoding: 'utf8' })
if (port.status || port.stdout.trim() !== url.host) process.exit(1)
const { mode, adminId, patientProfileId } = JSON.parse(readFileSync(0, 'utf8'))
const die = () => process.kill(process.pid, 'SIGKILL')
const original = fs.open
const fail = () => { throw Object.assign(Error('Simulated disk failure'), { code: 'ENOSPC' }) }
fs.open = async (path, ...args) => {
  if (mode === 'before' && String(path).endsWith('.upload')) die()
  const file = await original(path, ...args)
  if (String(path).endsWith('.upload')) {
    if (mode === 'partial') file.writeFile = async bytes => { await file.write(bytes.subarray(0, 8)); die() }
    if (mode === 'full') file.writeFile = fail
    if (mode === 'sync') file.sync = fail
  } else if (path === process.env.PATIENT_PHOTO_DIR && mode === 'dirsync') file.sync = fail
  return file
}
syncBuiltinESMExports()
const { uploadPhoto } = await import('../../dist/services/patient-photos.js')
const { patientPhotoStorage } = await import('../../dist/storage/patient-photos.js')
const { prisma } = await import('../../dist/config/database.js')
if (mode === 'published') {
  const put = patientPhotoStorage.put
  patientPhotoStorage.put = async (...args) => { await put(...args); die() }
}
const png = await sharp({ create: { width: 12, height: 12, channels: 3, background: '#f99' } }).png().toBuffer()
try {
  await uploadPhoto(patientProfileId, adminId, {
    photoDate: '2026-10-11', type: 'PROGRESS', angle: 'FRONT', description: 'Crash fixture', visitRecordId: null,
  }, png)
  if (mode === 'lost') die()
  if (mode !== 'retry') process.exitCode = 1
} catch (error) {
  if (error.code !== 'ENOSPC' || !['full', 'sync', 'dirsync'].includes(mode)) process.exitCode = 1
} finally { await prisma.$disconnect() }
