import { apiClient } from './client'

export type VoiceLanguage = 'auto' | 'en' | 'ru'
export type VoiceStatus = { mode: 'disabled' | 'mock' | 'openai'; maxSeconds: number; reason?: 'audio_tools_missing' }
const url = (id: string) => id === 'staff-draft' ? '/admin/writing/voice' : `/admin/patient-messages/conversations/${id}/voice`

export async function getVoiceStatus(identity: string, conversation: string, signal: AbortSignal) {
  return (await apiClient.get<VoiceStatus>(url(conversation), { signal, headers: { 'X-Private-Identity': identity } })).data
}

export async function transcribeRecording(identity: string, conversation: string, audio: Blob, language: VoiceLanguage, signal: AbortSignal) {
  const form = new FormData()
  form.set('language', language)
  form.set('audio', audio, 'recording')
  return (await apiClient.post<{ text: string }>(url(conversation), form, {
    signal, timeout: 55_000, headers: { 'X-Private-Identity': identity },
  })).data.text
}
