import { createPrivateKey, createPublicKey, hkdfSync, sign, verify } from 'node:crypto'
import { z } from 'zod'

const domain = 'VivaDerma/H4/operations-receipt/v1'
const attestation = z.strictObject({ kind: z.enum(['backup', 'recovery']), generation: z.string().regex(/^[a-f0-9]{64}$/),
  at: z.iso.datetime(), signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/) })
const receipt = z.strictObject({ version: z.literal(1), backup: attestation, recovery: attestation.nullable() })
export type BackupReceipt = z.infer<typeof receipt>
type Attestation = z.infer<typeof attestation>
function payload(value: Omit<Attestation, 'signature'>) {
  return Buffer.from(JSON.stringify([domain, value.kind, value.generation, value.at]))
}
// The offline backup operator derives a separate Ed25519 signing key in a
// disjoint HKDF domain. The running API receives only the pinned public key.
export function createReceiptSigner(rootKey: Buffer) {
  const seed = Buffer.from(hkdfSync('sha256', rootKey, Buffer.alloc(0), domain, 32))
  const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' })
  seed.fill(0)
  const publicKey = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).toString('base64url')
  return { publicKey, attest(kind: Attestation['kind'], generation: string, at = new Date().toISOString()): Attestation {
    const data = { kind, generation, at }
    return { ...data, signature: sign(null, payload(data), privateKey).toString('base64url') }
  } }
}
export function verifiedReceipt(value: unknown, publicKey: string): BackupReceipt | undefined {
  try {
    const parsed = receipt.parse(value)
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64url'), format: 'der', type: 'spki' })
    if (key.asymmetricKeyType !== 'ed25519' || key.export({ format: 'der', type: 'spki' }).toString('base64url') !== publicKey) return undefined
    const valid = (record: Attestation) => Date.parse(record.at) <= Date.now() &&
      verify(null, payload(record), key, Buffer.from(record.signature, 'base64url'))
    if (parsed.backup.kind !== 'backup' || !valid(parsed.backup)) return undefined
    const recovery = parsed.recovery
    if (recovery && (recovery.kind !== 'recovery' || recovery.generation !== parsed.backup.generation ||
      Date.parse(recovery.at) < Date.parse(parsed.backup.at) || !valid(recovery))) return undefined
    return parsed
  } catch { return undefined }
}
