// UTC, USD micros. Haiku 5.5 short prompts: $0.10/$0.50 per million.
// gpt-transcribe: $0.0045 per minute. Provider invoices may round differently.
export type Totals = { texts: number; recordings: number; inputTokens: bigint; outputTokens: bigint; audioMs: bigint; heldMicros: bigint }
type Limits = { textDaily: number|null; voiceDaily: number|null; dailyCents: number|null; monthlyCents: number|null }
export function estimate(t: Totals) {
  return Math.ceil((Number(t.inputTokens)*4 + Number(t.outputTokens)*20 + Number(t.audioMs)*3) / 40)
}
export function fits(l: Limits, today: Totals, month: Totals, kind: 'text'|'voice', hold: number) {
  const requests = kind === 'text' ? today.texts : today.recordings
  const max = kind === 'text' ? l.textDaily : l.voiceDaily
  const within = (t: Totals, cents: number|null) =>
    cents === null || estimate(t) + Number(t.heldMicros) + hold <= cents * 10000
  return (max === null || requests < max) && within(today,l.dailyCents) && within(month,l.monthlyCents)
}
