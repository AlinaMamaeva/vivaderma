import { closeSync, constants, fstatSync, fsyncSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import { prisma } from '../config/database.js'
import { grantEnrollment } from '../services/staff.js'

function recoveryFile(path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = fstatSync(fd)
    if (!info.isFile() || info.uid !== process.getuid?.() || info.nlink !== 1 || info.size > 64 || (info.mode & 0o077)) throw Error()
    return z.string().regex(/^[a-f0-9]{32}$/).parse(readFileSync(fd, 'utf8').trim())
  } finally { closeSync(fd) }
}

try {
  if (!process.stdin.isTTY || !process.stdout.isTTY || !process.argv[3] || !constants.O_NOFOLLOW) throw Error()
  const code = process.argv[4] ? recoveryFile(process.argv[4]) : undefined
  await grantEnrollment(z.uuid().parse(process.argv[2]), code, token => {
    const fd = openSync(process.argv[3], constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
    try {
      writeFileSync(fd, token)
      fsyncSync(fd)
    } finally { closeSync(fd) }
  })
  console.info('One-use authorization written. Transfer privately and remove within ten minutes.')
} catch {
  console.error('Authorization failed. Discard any newly created output and check account eligibility.')
  process.exitCode = 1
} finally { await prisma.$disconnect() }
