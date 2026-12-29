import type { environmentSchema } from '../schemas/environment.js'
import type { z } from 'zod'

export function hostedAssistance(e: z.infer<typeof environmentSchema>, production: boolean) {
  const text = e.HOSTED_CLAUDE_ENABLED === 'true'
  const voice = e.HOSTED_TRANSCRIPTION_ENABLED === 'true'
  if ((text || voice) && (!production || e.PATIENT_BOOKING_ONLY !== 'true' ||
      e.CLAUDE_SCRIBE_ENABLED === 'true' || e.WRITING_CLINICAL_ENABLED !== 'false' ||
      e.WRITING_PATIENT_DATA_APPROVED !== 'false')) {
    throw new Error('Staff assistance is restricted to non-client work.')
  }
  if (text && (e.WRITING_PROVIDER !== 'claude' || !e.ANTHROPIC_API_KEY ||
      e.CLAUDE_DATA_APPROVED !== 'true' || e.WRITING_EXTERNAL_APPROVED !== 'true' ||
      e.WRITING_NONCLINICAL_ENABLED !== 'true')) throw new Error('Invalid hosted writing configuration.')
  if (voice && (e.VOICE_PROVIDER !== 'openai' || !e.OPENAI_API_KEY || !e.OPENAI_PROJECT_ID ||
      e.VOICE_DATA_APPROVED !== 'true' || e.VOICE_EXTERNAL_APPROVED !== 'true' ||
      e.VOICE_RECORDING_APPROVED !== 'true')) throw new Error('Invalid hosted dictation configuration.')
  return { text, voice }
}
