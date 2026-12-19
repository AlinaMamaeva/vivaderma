import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { packageRelease } from '../scripts/package-release.mjs'

const project = fileURLToPath(new URL('../', import.meta.url))

test('release packaging excludes local and legacy files and rejects draft and unsafe build artifacts', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'vd-release-artifacts-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const source = join(folder, 'checkout'), output = join(folder, 'release')
  for (const name of ['dist', 'public', 'backend/dist', 'package.json', 'package-lock.json']) {
    await cp(join(project, name), join(source, name), { recursive: true })
  }
  const canaries = ['.env', 'backend/.env', 'data/legacy.sqlite', 'server/index.mjs', 'test/fixture.json',
    'backups/snapshot.enc', 'dist/legacy.sqlite', 'dist/diplomas/private.jpg', 'backend/dist/scripts/fixture.js']
  for (const name of canaries) {
    const path = join(source, name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, 'Fictional artifact that must not ship')
  }
  await packageRelease(source, output)
  assert.deepEqual((await readdir(output)).sort(), ['api', 'web'])
  assert.deepEqual((await readdir(join(output, 'web'))).sort(), ['assets', 'diplomas', 'favicon.ico', 'index.html'])
  assert.deepEqual((await readdir(join(output, 'api'))).sort(), ['backend', 'package-lock.json', 'package.json'])
  assert.ok(!(await readdir(join(output, 'api/backend/dist'))).includes('scripts'))
  assert.ok(!(await readdir(join(output, 'web/diplomas'))).includes('private.jpg'))
  const manifest = JSON.parse(await readFile(join(output, 'api/package.json'), 'utf8'))
  const original = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'))
  assert.deepEqual(manifest.dependencies, original.dependencies)
  assert.deepEqual(manifest.overrides, original.overrides)
  assert.equal(manifest.devDependencies, undefined)
  assert.deepEqual(manifest.scripts, { start: 'node backend/dist/index.js' })
  assert.equal(await readFile(join(output, 'api/package-lock.json'), 'utf8'), await readFile(join(project, 'package-lock.json'), 'utf8'))
  await assert.rejects(packageRelease(source, output), { code: 'EEXIST' })
  assert.ok((await readdir(output)).includes('web'))
  await assert.rejects(packageRelease(source, join(source, 'release')), /outside the checkout/)

  const assets = join(source, 'dist/assets'), rejected = join(folder, 'rejected')
  const draft = join(assets, 'PolicyDrafts-abcdefgh.js')
  await writeFile(draft, 'unpublished content')
  await assert.rejects(packageRelease(source, rejected), /unpublished frontend artifact/)
  assert.ok(!(await readdir(folder)).includes('rejected'))
  await rm(draft)
  const injected = join(assets, 'Unexpected-abcdefgh.js')
  await writeFile(injected, 'Draft for Angura')
  await assert.rejects(packageRelease(source, rejected), /Unpublished policy content/)
  await rm(injected)
  await symlink(join(source, '.env'), injected)
  await assert.rejects(packageRelease(source, rejected), /Expected a regular file/)
  assert.ok(!(await readdir(folder)).includes('rejected'))
  await rm(injected)
  await writeFile(join(source, 'dist/index.html'), 'Draft for Angura')
  await assert.rejects(packageRelease(source, rejected), /Unpublished policy content/)
  assert.ok(!(await readdir(folder)).includes('rejected'))
})
