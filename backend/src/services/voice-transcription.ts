import { chargeAttempt } from './provider-budget.js'
import OpenAI, { toFile } from 'openai'
import { z } from 'zod'
import { admit } from './assistant-budget.js'
import { hostedAI, environment } from '../config/environment.js'
import { HttpError } from '../middleware/errors.js'
import { audioToolsAvailable, normalizeAudio } from './voice-audio.js'

export const voiceInput = z.strictObject({ language: z.enum(['auto', 'en', 'ru']) })
type Language = z.infer<typeof voiceInput>['language']
export type SpeechProvider = { transcribe(wav: Buffer, language: Language, signal: AbortSignal): Promise<string> }

const mock: SpeechProvider = {
  async transcribe(_audio, language, signal) {
    signal.throwIfAborted()
    return language === 'ru' ? 'Синтетический текст для проверки диктовки.' : 'Synthetic transcript for testing dictation.'
  },
}

let openai: OpenAI | undefined
const external: SpeechProvider = {
  async transcribe(wav, language, signal) {
    openai ??= new OpenAI({
      apiKey: environment.OPENAI_API_KEY, project: environment.OPENAI_PROJECT_ID,
      baseURL: 'https://api.openai.com/v1', timeout: 25_000, maxRetries: 0, logLevel: 'off',
    })
    const file = await toFile(wav, 'recording.wav', { type: 'audio/wav' })
    const settle = hostedAI.voice ? await admit('voice', Math.ceil((wav.length-44)/32)) : undefined
    if (!settle) await chargeAttempt('voice', environment.VOICE_DAILY_LIMIT)
    const result = await openai.audio.transcriptions.create({
      file, model: 'gpt-transcribe', ...(language === 'auto' ? {} : { languages: [language] }),
    }, { signal })
    await settle?.()
    return result.text
  },
}

function configuredMode() {
  if (environment.VOICE_PROVIDER === 'mock' && ['development', 'test'].includes(process.env.NODE_ENV ?? '')) return 'mock'
  if (environment.VOICE_PROVIDER === 'openai' && environment.VOICE_EXTERNAL_APPROVED === 'true'
    && environment.VOICE_DATA_APPROVED === 'true' && (hostedAI.voice || environment.VOICE_DAILY_LIMIT > 0) && environment.OPENAI_API_KEY && environment.OPENAI_PROJECT_ID) return 'openai'
  return 'disabled'
}

export function voiceStatus() {
  const mode = configuredMode()
  const maxSeconds = environment.VOICE_MAX_SECONDS
  if (mode === 'disabled') return { mode, maxSeconds }
  if (!audioToolsAvailable()) return { mode: 'disabled' as const, maxSeconds, reason: 'audio_tools_missing' as const }
  return { mode, maxSeconds }
}

export function configuredSpeechProvider(): SpeechProvider {
  const { mode } = voiceStatus()
  if (mode === 'mock') return mock
  if (mode === 'openai') return external
  throw new HttpError(503, 'VOICE_UNAVAILABLE', 'Voice transcription is unavailable.')
}

export async function transcribeVoice(input: Buffer, type: string, language: Language, signal: AbortSignal) {
  const provider = configuredSpeechProvider()
  const wav = await normalizeAudio(input, type, environment.VOICE_MAX_SECONDS, signal)
  try {
    const text = (await provider.transcribe(wav, language, signal)).trim()
    if (!text || text.includes('\0')) throw new HttpError(422, 'VOICE_EMPTY', 'No speech was transcribed. Try a new recording.')
    if (text.length > 16000) throw new HttpError(422, 'VOICE_TOO_LONG', 'The transcript is too long. Try a shorter recording.')
    return { text }
  } catch (error) {
    if (error instanceof HttpError || signal.aborted) throw error
    throw new HttpError(502, 'VOICE_PROVIDER_FAILED', 'Transcription failed. You can retry or type the message.')
  } finally {
    wav.fill(0)
  }
}
