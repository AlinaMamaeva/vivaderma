import type { RequestHandler } from 'express'
import multer from 'multer'
import { HttpError } from './errors.js'
import { maxPhotoBytes } from '../storage/patient-photos.js'

const limits = { fileSize: maxPhotoBytes + 1, files: 1, fields: 5, parts: 7, fieldSize: 4096, fieldNestingDepth: 0 }
const singlePhoto = multer({ storage: multer.memoryStorage(), limits }).single('photo')

export const readPhoto: RequestHandler = (req, res, next) => {
  if (!req.is('multipart/form-data')) return next(new HttpError(415, 'PHOTO_MULTIPART_REQUIRED', 'Use the photo upload form.'))
  singlePhoto(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return next(new HttpError(413, 'PHOTO_TOO_LARGE', 'Select an image no larger than 8 MB.'))
    }
    if (error) return next(new HttpError(400, 'INVALID_PHOTO_UPLOAD', 'Could not read the uploaded photo.'))
    next()
  })
}
