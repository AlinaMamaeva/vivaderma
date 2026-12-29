import { apiClient } from './client'

export const writingLabels = {
  draft: 'Draft Message', grammar: 'Fix Grammar', clarity: 'Improve Clarity', professional: 'Make Professional', friendly: 'Make Friendly',
  shorter: 'Make Shorter', english: 'Translate to English', russian: 'Translate to Russian',
} as const
export type WritingAction = keyof typeof writingLabels
type WritingProvider = 'disabled' | 'mock' | 'claude'
export type WritingContext = {
  context: 'message' | 'visit' | 'plan' | 'contact' | 'product' | 'treatment' | 'treatmentInstructions'
  id?: string
  patientId?: string
}
export type Limits = Record<'textDaily'|'voiceDaily'|'dailyCents'|'monthlyCents',number|null>
type Summary = { texts:number; recordings:number; minutes:number; tokens:number; estimated:number; reserved:number }
type Overview = {
  hosted?: { limits:Limits; today:Summary; month:Summary }
  clinical: WritingProvider; nonclinical: WritingProvider; contact: WritingProvider; maxInput: number; maxOutput: number
  dailyLimit: number; maximumDailyLimit: number; actions: WritingAction[]
  usage: { scope: string; requests: number; inputTokens: number; outputTokens: number; failed: number; lastError: string | null }[]
}
export type WritingSuggestion = { suggestion: string; warnings: string[]; blockApply: boolean }
export const writingKey = ['writing'] as const
const target = '/admin/writing'
const config = (id: string, signal?: AbortSignal) => ({ headers: { 'X-Private-Identity': id }, signal })
export async function getWritingOverview(id: string, signal: AbortSignal) {
  return (await apiClient.get<Overview>(target, config(id, signal))).data
}
export async function suggestWriting(id: string, input: WritingContext & { action: WritingAction; text: string }, signal: AbortSignal) {
  return (await apiClient.post<WritingSuggestion>(target + '/suggestions', input, { ...config(id, signal), timeout: 20000 })).data
}
export async function setWritingLimit(id: string, dailyLimit: number | Limits) {
  return (await apiClient.patch<Overview>(target + '/settings', typeof dailyLimit === 'number' ? { dailyLimit } : dailyLimit, config(id))).data
}
