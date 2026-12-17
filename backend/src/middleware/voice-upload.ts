import type { RequestHandler } from 'express'
import multer from 'multer'
import { HttpError } from './errors.js'
import { maxAudioBytes } from '../services/voice-audio.js'

const upload = multer({ storage: multer.memoryStorage(), limits: {
  fileSize: maxAudioBytes, files: 1, fields: 1, fieldSize: 16, parts: 3, fieldNestingDepth: 0,
} }).single('audio')

export const readRecording: RequestHandler = (req, res, next) => {
  if (!req.is('multipart/form-data')) return next(new HttpError(415, 'VOICE_MULTIPART', 'Upload a voice recording.'))
  upload(req, res, (error: unknown) => {
    if (!error) return next()
    req.file?.buffer.fill(0)
    const oversized = error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE'
    next(new HttpError(oversized ? 413 : 400, 'VOICE_UPLOAD', oversized ? 'Recording exceeds the 8 MB limit.' : 'Invalid audio upload.'))
  })
}

let active = 0
export const limitRecordingWork: RequestHandler = (_req, res, next) => {
  if (active >= 3) return next(new HttpError(429, 'VOICE_BUSY', 'Audio processing is busy. Try again shortly.'))
  active++
  // Keep the slot until the pipeline has stopped, including cancelled requests.
  let released = false
  res.locals.releaseRecordingSlot = () => {
    if (!released) { released = true; active-- }
  }
  next()
}
