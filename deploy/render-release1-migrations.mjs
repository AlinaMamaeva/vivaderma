import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const root = new URL('../backend/prisma/migrations/', import.meta.url)
const entries = (await readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory())
const migrations = []
for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
  const bytes = await readFile(new URL(join(entry.name, 'migration.sql'), root))
  migrations.push({ name: entry.name, checksum: createHash('sha256').update(bytes).digest('hex') })
}
if (migrations.length !== 23) throw new Error('Release 1 expects the 23 reviewed migrations.')
await writeFile(process.argv[2], JSON.stringify(migrations, null, 2) + '\n', { flag: 'wx' })
