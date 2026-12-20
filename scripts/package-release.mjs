import { copyFile, lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const project = fileURLToPath(new URL('../', import.meta.url))
export const publicFiles = [
  'favicon.ico', 'diplomas/christine-valmy-2.jpg', 'diplomas/christine-valmy-2.pdf',
  'diplomas/christine-valmy.jpg', 'diplomas/christine-valmy.pdf', 'diplomas/christine-varmy-page-2.jpg',
  'diplomas/christine-varmy.jpg', 'diplomas/christine-varmy.pdf', 'diplomas/sihual.jpg',
  'diplomas/sihual.pdf', 'diplomas/skin-expert.png',
]
const runtimeDirectories = ['config', 'controllers', 'generated', 'middleware', 'operations', 'routes', 'schemas', 'services', 'storage']
const runtimeFiles = ['app.js', 'index.js', 'logging.js', 'process-errors.js']
const unpublishedPolicy = /Draft for Angura|No return or refund entitlement|PolicyDrafts-/

async function regularFile(path) {
  if (!(await lstat(path)).isFile()) throw new Error(`Expected a regular file: ${path}`)
}

async function directory(path) {
  if (!(await lstat(path)).isDirectory()) throw new Error(`Expected a real directory: ${path}`)
}

async function copy(source, target) {
  await regularFile(source)
  await mkdir(dirname(target), { recursive: true })
  await copyFile(source, target)
}

async function copyRuntime(source, target) {
  await directory(source)
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (entry.isDirectory() && /^[\w-]+$/.test(entry.name)) {
      await copyRuntime(join(source, entry.name), join(target, entry.name))
    } else if (entry.isFile() && /^[\w.-]+\.js$/.test(entry.name)) {
      await copy(join(source, entry.name), join(target, entry.name))
    } else {
      throw new Error(`Unexpected backend runtime artifact: ${entry.name}`)
    }
  }
}

export async function packageRelease(root, output, { webOnly = false } = {}) {
  root = await realpath(root)
  if (!isAbsolute(output)) throw new Error('Supply an absolute output directory outside the checkout.')
  output = resolve(output)
  output = join(await realpath(dirname(output)), basename(output))
  const rel = relative(root, output)
  if (!rel || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel))) {
    throw new Error('Release output must be outside the checkout.')
  }
  // Only this invocation's newly created directory may be cleaned on failure.
  await mkdir(output, { mode: 0o700 })
  try {
    const web = join(output, 'web'), api = join(output, 'api')
    const frontend = join(root, 'dist'), backend = join(root, 'backend', 'dist')
    await directory(frontend)
    await directory(join(root, 'public'))
    await directory(join(root, 'public', 'diplomas'))
    await directory(join(frontend, 'diplomas'))
    await regularFile(join(frontend, 'index.html'))
    if (unpublishedPolicy.test(await readFile(join(frontend, 'index.html'), 'utf8'))) throw new Error('Unpublished policy content detected.')
    await copy(join(frontend, 'index.html'), join(web, 'index.html'))
    for (const name of publicFiles) {
      const source = join(frontend, name), original = join(root, 'public', name)
      await regularFile(source)
      await regularFile(original)
      if (!(await readFile(source)).equals(await readFile(original))) throw new Error(`Static asset differs from source: ${name}`)
      await copy(source, join(web, name))
    }
    const assets = join(frontend, 'assets')
    await directory(assets)
    for (const name of await readdir(assets)) {
      if (!/^[\w.-]+-[\w-]{8}\.(js|css|png|jpe?g|webp|svg|woff2?)$/.test(name) || name.startsWith('PolicyDrafts-')) {
        throw new Error(`Unexpected or unpublished frontend artifact: ${name}`)
      }
      const source = join(assets, name)
      await regularFile(source)
      if (name.endsWith('.js') && unpublishedPolicy.test(await readFile(source, 'utf8'))) {
        throw new Error('Unpublished policy content detected.')
      }
      await copy(source, join(web, 'assets', name))
    }
    if (webOnly) return
    await directory(join(root, 'backend'))
    await directory(backend)
    for (const name of runtimeFiles) await copy(join(backend, name), join(api, 'backend', 'dist', name))
    for (const name of runtimeDirectories) await copyRuntime(join(backend, name), join(api, 'backend', 'dist', name))
    // Prisma Client has optional peers on the CLI and TypeScript. With the
    // development declarations present, npm ci --omit=dev still installs them.
    // Keep the canonical lock byte-for-byte and omit the development roots
    // from this generated runtime manifest only.
    await regularFile(join(root, 'package.json'))
    const { name, version, private: isPrivate, type, dependencies, overrides } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    const manifest = { name, version, private: isPrivate, type, dependencies, overrides, scripts: { start: 'node backend/dist/index.js' } }
    await writeFile(join(api, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
    await copy(join(root, 'package-lock.json'), join(api, 'package-lock.json'))
  } catch (error) {
    await rm(output, { recursive: true, force: true })
    throw error
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 3) throw new Error('Usage: npm run release:package -- /absolute/new-output-directory')
  await packageRelease(project, process.argv[2])
  console.log('Created web and API release packages. Install production dependencies in the API package on the target platform.')
}
