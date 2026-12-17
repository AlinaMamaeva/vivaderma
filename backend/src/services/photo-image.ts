import sharp from 'sharp'
import { HttpError } from '../middleware/errors.js'
import { maxPhotoBytes } from '../storage/patient-photos.js'

const jpegSignature = Buffer.from([0xff, 0xd8, 0xff])
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const maxDimension = 6000
const maxPixels = 24_000_000

function detectFormat(bytes: Buffer) {
  if (bytes.subarray(0, 3).equals(jpegSignature)) return 'jpeg'
  if (bytes.subarray(0, 8).equals(pngSignature)) return 'png'
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  return null
}

export async function sanitizePhoto(bytes: Buffer) {
  if (bytes.length > maxPhotoBytes) {
    throw new HttpError(413, 'PHOTO_TOO_LARGE', 'Select an image no larger than 8 MB.')
  }
  const format = detectFormat(bytes)
  if (!format) throw new HttpError(415, 'PHOTO_FORMAT', 'Select a JPEG, PNG, or WebP image.')

  let output: Buffer
  try {
    const image = sharp(bytes, { limitInputPixels: maxPixels, failOn: 'warning' })
    const info = await image.metadata()
    if (info.format !== format || (info.pages ?? 1) > 1 || !info.width || !info.height
      || info.width > maxDimension || info.height > maxDimension || info.width * info.height > maxPixels) {
      throw new Error('Unsupported image dimensions or format.')
    }

    // Re-encoding from decoded pixels strips EXIF, GPS and other source metadata.
    output = await image.autoOrient()
      .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 88 })
      .toBuffer()
  } catch {
    throw new HttpError(400, 'INVALID_PHOTO', 'Choose a valid still image up to 6,000 pixels per side and 24 megapixels.')
  }
  if (output.length > maxPhotoBytes) {
    throw new HttpError(413, 'PHOTO_TOO_LARGE', 'The processed photo is too large. Select a smaller image.')
  }
  return output
}
