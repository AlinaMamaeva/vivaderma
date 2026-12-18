import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { authSigningKey } from '../config/auth.js'
import { HttpError } from '../middleware/errors.js'

export function mfaKey() {
  const value = process.env.ADMIN_MFA_KEY ?? ''
  if (!/^[a-f0-9]{64}$/i.test(value) || Buffer.from(value, 'hex').equals(authSigningKey())) {
    throw new HttpError(503, 'MFA_UNAVAILABLE', 'Staff verification is unavailable.')
  }
  return Buffer.from(value, 'hex')
}
export function seal(id: string, value: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', mfaKey(), iv)
  cipher.setAAD(Buffer.from(id))
  return Buffer.concat([iv, cipher.update(value), cipher.final(), cipher.getAuthTag()]).toString('base64')
}
export function openFactor(id: string, value: string) {
  const bytes = Buffer.from(value, 'base64')
  const cipher = createDecipheriv('aes-256-gcm', mfaKey(), bytes.subarray(0, 12))
  cipher.setAAD(Buffer.from(id))
  cipher.setAuthTag(bytes.subarray(-16))
  try {
    return Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString()
  } catch {
    throw new HttpError(503, 'MFA_UNAVAILABLE', 'Staff verification is unavailable.')
  }
}
