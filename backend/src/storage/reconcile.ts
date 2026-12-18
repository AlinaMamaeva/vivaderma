import { digest, IntegrityError, legacyKey, validKey, type PhotoStore } from './private.js'

export type Reference = { key: string; owner: string; hash: string | null; linked: boolean }

// Snapshot observations only. A concurrent publish may look like an orphan.
// No object removal or metadata mutation is part of this interface.
export async function reconcile(store: PhotoStore, refs: Reference[],
  visit?: (key: string, bytes: Buffer, hash: string) => Promise<void>) {
  const counts = { references: refs.length, objects: 0, currentFormat: 0, missing: 0, orphan: 0, corrupt: 0,
    invalid: 0, interrupted: 0, legacyWithoutDigest: 0 }
  const index = new Map<string, Reference>()
  for (const ref of refs) {
    const previous = index.get(ref.key)
    if (!validKey(ref.key) || !ref.linked || (previous && previous.owner !== ref.owner)) counts.invalid++
    if (!previous || ref.hash) index.set(ref.key, ref)
  }
  const names = new Set(await store.list())
  for (const key of index.keys()) if (!names.has(key)) counts.missing++
  for (const name of names) {
    if (/^\..+\.(upload|delete)$/.test(name)) { counts.interrupted++; continue }
    if (!validKey(name)) { counts.invalid++; continue }
    if (!legacyKey.test(name)) counts.currentFormat++
    const ref = index.get(name)
    if (!ref) counts.orphan++
    else if (legacyKey.test(name) && !ref.hash) counts.legacyWithoutDigest++
    let bytes: Buffer
    try { bytes = await store.get(name, ref?.hash ?? undefined) }
    catch (error) {
      if (error instanceof IntegrityError) counts.corrupt++
      else counts.invalid++
      continue
    }
    counts.objects++
    await visit?.(name, bytes, digest(bytes))
  }
  return counts
}
