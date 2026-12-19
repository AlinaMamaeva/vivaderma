import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, link, lstat, open, readdir, realpath, unlink } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import sharp from 'sharp'

export const maxPhotoBytes = 8 * 1024 * 1024
export type PhotoStore = {
  put(key: string, bytes: Buffer): Promise<void>
  get(key: string, imageHash?: string): Promise<Buffer>
  list(): Promise<string[]>
  probe(writable?: boolean): Promise<void>
}

export const legacyKey = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.webp$/
const currentKey = /^[A-Za-z0-9_-]{64}$/
export const validKey = (key: string) => typeof key === 'string' && (legacyKey.test(key) || currentKey.test(key))
export const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

// Fits the original VARCHAR(64). The DB reference commits to both nonce and content.
export function photoKey(bytes: Buffer, nonce = randomBytes(16)) {
  const hash = createHash('sha256').update(nonce).update(bytes).digest()
  return Buffer.concat([nonce, hash]).toString('base64url')
}

// Keep distinct source formats separate even when they encode to identical pixels.
// Two format bits leave 126 random bits. No source metadata is retained.
function format(bytes: Buffer) {
  return bytes[0] === 0xff ? 0 : bytes[0] === 0x89 ? 1 : 2
}
export function clinicalKey(clean: Buffer, source: Buffer) {
  const nonce = randomBytes(16)
  nonce[0] = (nonce[0] & 252) | format(source)
  return photoKey(clean, nonce)
}
export function sameUpload(key: string, clean: Buffer, source: Buffer) {
  return matches(key, clean) && (Buffer.from(key, 'base64url')[0] & 3) === format(source)
}

export function matches(key: string, bytes: Buffer) {
  return currentKey.test(key) && photoKey(bytes, Buffer.from(key, 'base64url').subarray(0, 16)) === key
}

export class IntegrityError extends Error {}
const unsafe = () => new Error('Unsafe private storage')
const inside = (root: string, child: string) => {
  const path = relative(root, child)
  return path !== '..' && !path.startsWith('..' + sep)
}

// Resolve even absent destinations through the nearest existing parent.
export async function canonical(path: string): Promise<string> {
  try { return await realpath(path) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(path) === path) throw error
    const parent = dirname(path)
    return join(await canonical(parent), relative(parent, path))
  }
}

export function localPrivateStore(folder: string, ...publicRoots: string[]): PhotoStore {
  const root = resolve(folder)
  let identity: string | undefined
  async function directory() {
    const project = await realpath(process.cwd())
    const actual = await canonical(root)
    // macOS /tmp and /var are system aliases. Reject redirects below them.
    const normalized = process.platform === 'darwin' ? root.replace(/^\/(tmp|var)\//, '/private/$1/') : root
    if (actual !== normalized || inside(actual, project) ||
        (inside(project, actual) && !inside(join(project, 'data'), actual))) throw unsafe()
    for (const other of publicRoots) {
      const path = await canonical(resolve(other))
      if (inside(path, actual) || inside(actual, path)) throw unsafe()
    }
    const stat = await lstat(actual)
    if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) ||
        await realpath(actual) !== actual) throw unsafe()
    const current = stat.dev + ':' + stat.ino
    if (identity && identity !== current) throw unsafe()
    identity = current
    return actual
  }

  return {
    async list() { return readdir(await directory()) },
    async probe(writable = false) {
      const dir = await directory()
      await access(dir, constants.R_OK | constants.X_OK | (writable ? constants.W_OK : 0))
    },
    async put(key, bytes) {
      if (!bytes.length || bytes.length > maxPhotoBytes || !matches(key, bytes)) throw unsafe()
      const dir = await directory()
      const temp = join(dir, '.' + randomUUID() + '.upload')
      const file = await open(temp, 'wx', 0o600)
      try {
        const created = await file.stat()
        await file.writeFile(bytes)
        await file.sync()
        await directory()
        const [written, staged] = await Promise.all([file.stat(), lstat(temp)])
        if (written.dev !== staged.dev || written.ino !== staged.ino || written.nlink !== 1 ||
            written.size !== bytes.length || (written.mode & 0o077)) throw unsafe()
        // Unlike rename(), link() cannot overwrite an existing destination.
        await link(temp, join(dir, key))
        const target = await lstat(join(dir, key))
        if (target.dev !== created.dev || target.ino !== created.ino || target.nlink !== 2) throw unsafe()
      } finally {
        try {
          await directory()
          const [written, staged] = await Promise.all([file.stat(), lstat(temp)])
          if (written.dev !== staged.dev || written.ino !== staged.ino) throw unsafe()
          await unlink(temp)
        } finally { await file.close() }
      }
      const handle = await open(dir, constants.O_DIRECTORY | constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        await handle.sync()
        await directory()
        const published = await lstat(join(dir, key))
        if (!published.isFile() || published.nlink !== 1 || (published.mode & 0o077)) throw unsafe()
      } finally { await handle.close() }
    },
    async get(key, imageHash) {
      if (!validKey(key)) throw unsafe()
      const file = await open(join(await directory(), key), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      try {
        const info = await file.stat()
        if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || (info.mode & 0o077) ||
            !info.size || info.size > maxPhotoBytes) throw unsafe()
        // Verify the exact response bytes before releasing any data to the client.
        const bytes = Buffer.alloc(info.size)
        let position = 0
        for await (const chunk of file.createReadStream({ autoClose: false, end: info.size - 1 })) {
          position += chunk.copy(bytes, position)
        }
        if (position !== info.size || (await file.stat()).size !== position ||
            (imageHash && digest(bytes) !== imageHash) || (!legacyKey.test(key) && !matches(key, bytes))) {
          throw new IntegrityError()
        }
        if (legacyKey.test(key)) {
          const image = sharp(bytes, { failOn: 'warning', limitInputPixels: 2400 * 2400 })
          const meta = await image.metadata()
          if (meta.format !== 'webp' || meta.exif || meta.xmp || (meta.pages ?? 1) !== 1) throw unsafe()
          await image.stats()
        }
        await directory()
        const final = await lstat(join(root, key))
        if (final.dev !== info.dev || final.ino !== info.ino || final.nlink !== 1 ||
            final.mode !== info.mode || final.ctimeMs !== info.ctimeMs) throw unsafe()
        return bytes
      } finally { await file.close() }
    },
  }
}
