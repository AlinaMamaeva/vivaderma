import type { RequestHandler } from 'express'
import { limitRecordingWork, readRecording } from '../middleware/voice-upload.js'
import { transcribeVoice, voiceInput } from '../services/voice-transcription.js'
import { HttpError } from '../middleware/errors.js'

export const recordingHandlers = (recheck: RequestHandler): RequestHandler[] => [
  limitRecordingWork,
  (req, res, next) => {
    // Multer only buffers in memory. Release the slot even if multipart parsing fails.
    const close = () => res.locals.releaseRecordingSlot()
    res.once('close', close)
    readRecording(req, res, (error?: unknown) => {
      if (error || res.destroyed) {
        req.file?.buffer.fill(0)
        close()
        if (error) next(error)
      } else {
        res.off('close', close)
        next()
      }
    })
  },
  async (req, res) => {
    const cancellation = new AbortController()
    const abort = () => cancellation.abort()
    res.once('close', abort)
    if (res.destroyed) abort()
    try {
      if (!req.file) throw new HttpError(400, 'VOICE_REQUIRED', 'Select a recording to transcribe.')
      const { language } = voiceInput.parse(req.body)
      const result = await transcribeVoice(req.file.buffer, req.file.mimetype, language, cancellation.signal)
      await recheck(req, res, () => {})
      if (!res.destroyed) res.json(result)
    } catch (error) {
      if (!cancellation.signal.aborted) throw error
    } finally {
      res.off('close', abort)
      req.file?.buffer.fill(0)
      res.locals.releaseRecordingSlot()
    }
  },
]
