import { HttpError } from '../middleware/errors.js'
import { localPrivateStore, maxPhotoBytes } from './private.js'
import { constants } from 'node:fs'
import { mkdir, open, realpath, unlink, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { environment } from '../config/environment.js'

export interface PatientPhotoStorage {
  put(key: string, bytes: Buffer): Promise<void>
  get(key: string): Promise<Buffer>
  remove(key: string): Promise<void>
}

export { maxPhotoBytes } from './private.js'

function within(root: string, target: string) {
  const difference = relative(root, target)
  return difference === '' || (!isAbsolute(difference) && difference !== '..' && !difference.startsWith('..' + sep))
}

export function createLocalImageStorage(folder: string, ...separateFrom: string[]): PatientPhotoStorage {
  const directory = resolve(folder)

  async function filePath(key: string, createDirectory = false) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/.test(key)) {
      throw new Error('Invalid stored photo key.')
    }

    const project = await realpath(process.cwd())
    function assertPrivate(target: string) {
      if (within(project, target) && (target === project || !within(resolve(project, 'data'), target))) {
        throw new Error('Image storage must be outside the project or under data/.')
      }
    }
    assertPrivate(directory)
    if (createDirectory) await mkdir(directory, { recursive: true, mode: 0o700 })
    const actual = await realpath(directory)
    assertPrivate(actual)
    for (const folder of separateFrom) {
      const other = await realpath(folder).catch((error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return resolve(folder)
        throw error
      })
      if (within(actual, other) || within(other, actual)) throw new Error('Image storage directories must be separate.')
    }
    return resolve(actual, key)
  }

  return {
    async put(key, bytes) {
      await writeFile(await filePath(key, true), bytes, { flag: 'wx', mode: 0o600 })
    },
    async get(key) {
      const file = await open(await filePath(key), constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        const stat = await file.stat()
        if (!stat.isFile() || stat.size > maxPhotoBytes) throw new Error('Invalid stored image.')
        return await file.readFile()
      } finally {
        await file.close()
      }
    },
    async remove(key) {
      await unlink(await filePath(key))
    },
  }

}

const publicFolder = environment.TREATMENT_IMAGE_DIR ?? 'data/treatment-images'
const privateFolder = environment.PATIENT_PHOTO_DIR ?? 'data/patient-photos'
const productFolder = environment.PRODUCT_IMAGE_DIR ?? 'data/product-images'
const privateStore = localPrivateStore(privateFolder, publicFolder, productFolder)
const writeMode = process.env.PRIVATE_PHOTO_WRITES ?? 'paused'
if (!['paused', 'integrity-v1'].includes(writeMode)) throw new Error('Invalid private photo write policy.')
export const patientPhotoStorage = {
  ...privateStore,
  async put(key: string, bytes: Buffer) {
    if (writeMode !== 'integrity-v1') throw new HttpError(503, 'PHOTO_WRITES_PAUSED', 'Photo uploads are temporarily unavailable.')
    await privateStore.put(key, bytes)
  },
}
export const treatmentImageStorage = createLocalImageStorage(publicFolder, privateFolder, productFolder)
export const productImageStorage = createLocalImageStorage(productFolder, privateFolder, publicFolder)
