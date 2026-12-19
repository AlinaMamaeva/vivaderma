import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { environment } from '../config/environment.js'
import { cachedProbe } from './probe.js'
import { verifiedReceipt } from './backup-receipt.js'

const readReceipt = cachedProbe(async () => {
  const path = environment.OPERATIONS_BACKUP_STATUS_FILE
  const publicKey = environment.OPERATIONS_BACKUP_PUBLIC_KEY
  if (!path || !publicKey || !isAbsolute(path) || resolve(path) !== await realpath(path)) return undefined
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await file.stat()
    if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || (info.mode & 0o077) || info.size > 2048) return undefined
    const data = Buffer.alloc(2049)
    const { bytesRead } = await file.read(data, 0, data.length, 0)
    if (bytesRead > 2048 || bytesRead !== info.size) return undefined
    return verifiedReceipt(JSON.parse(data.subarray(0, bytesRead).toString('utf8')), publicKey)
  } finally { await file.close() }
}, 15_000, 500)

export async function backupStatus() {
  const value = await readReceipt()
  if (!value) return { available: false }
  const age = (at: string) => Math.floor(Math.max(0, Date.now() - Date.parse(at)) / 1000)
  // Historical evidence of a completed pair and authenticated recovery. The
  // API cannot inspect current offline bytes or declare current integrity.
  return { available: true, source: 'signed-offline-receipt', backupAgeSeconds: age(value.backup.at),
    recoveryAgeSeconds: value.recovery ? age(value.recovery.at) : null,
    latestBackupWasRecovered: !!value.recovery }
}
