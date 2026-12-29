import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../context/AuthContext'
import { useRef, useState } from 'react'
import { useHostedAI } from '../../context/ReleaseContext'
import { VoiceComposer } from '../../components/VoiceComposer'
import { WritingAssistant } from '../../components/WritingAssistant'
import { type Limits, getWritingOverview, setWritingLimit, writingKey, writingLabels } from '../../services/api/writing'
import { AdminFeedback, statusLabel, UpdateFeedback } from './AdminUi'
import styles from './AdminPages.module.scss'

export function WritingSettings() {
  const { user } = useAuth()
  const ai = useHostedAI()
  const [draft, setDraft] = useState('')
  const editor = useRef<HTMLTextAreaElement>(null)
  const id = user?.id ?? ''
  const key = [...writingKey, id]
  const client = useQueryClient()
  const query = useQuery({ queryKey: key, enabled: !!id && user?.staffRole === 'OWNER', queryFn: ({ signal }) => getWritingOverview(id, signal) })
  const save = useMutation({
    mutationFn: (limit: number | Limits) => setWritingLimit(id, limit),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: key }) },
  })
  if (user?.staffRole !== 'OWNER') return null
  const data = query.data?.hosted
  if (data) return <>
    <h1 className={styles.heading}>AI Assistant</h1>
    <section className={styles.card}>
      <h2>Staff draft</h2>
      <p>For public catalogue copy only. Never include client information. Review before copying. This draft is not saved or sent to clients.</p>
      <textarea aria-label="Catalogue draft" rows={5} maxLength={4000} ref={editor} value={draft} onChange={e=>setDraft(e.target.value)} />
      {ai.voice && <VoiceComposer userId={id} conversation="staff-draft" draft={draft} changeDraft={setDraft}
        disabled={false} focusDraft={()=>editor.current?.focus()} />}
      {ai.text && <WritingAssistant scope={{context:'product'}} value={draft} change={setDraft} maxLength={4000} />}
    </section>
    <section className={styles.card}>
      <h2>Usage and estimated cost (UTC)</h2>
      {(['today','month'] as const).map(period=>{
        const row = data[period]
        return <p key={period}><strong>{period==='today'?'Today':'This month'}</strong> · {row.texts} text requests ({row.tokens} tokens) · {row.recordings} recordings ({row.minutes.toFixed(2)} min) · ${row.estimated.toFixed(5)}
          {row.reserved>0 && <> · ${row.reserved.toFixed(5)} reserved for pending or unconfirmed requests</>}</p>
      })}
      <button type="button" disabled={query.isFetching} onClick={()=>void query.refetch()}>Refresh usage</button>
    </section>
    <section className={styles.card}>
      <h2>Optional limits</h2>
      <p>Blank means unlimited. Zero blocks usage. Spending limits cover both providers, including estimated reservations. Actual billing may differ.</p>
      <form className={styles.actions} key={JSON.stringify(data.limits)} onSubmit={event=>{
        event.preventDefault()
        if (save.isPending) return
        const form = new FormData(event.currentTarget)
        const limit = (name:string, unit=1) => form.get(name)==='' ? null : Math.round(Number(form.get(name))*unit)
        save.mutate({textDaily:limit('textDaily'),voiceDaily:limit('voiceDaily'),dailyCents:limit('dailyCents',100),monthlyCents:limit('monthlyCents',100)})
      }}>
        {(['textDaily','voiceDaily','dailyCents','monthlyCents'] as const).map((key,i)=>{
          const unit=i<2?1:100
          const value=data.limits[key]
          return <label key={key}>{['Daily text requests','Daily recordings','Daily USD','Monthly USD'][i]}
            <input name={key} type="number" min={0} max={2147483647/unit} step={1/unit} placeholder="Unlimited" defaultValue={value===null?'':value/unit} /></label>
        })}
        <button type="submit" disabled={save.isPending}>Save limits</button>
      </form>
      <UpdateFeedback pending={save.isPending} error={save.error} success={save.isSuccess} />
    </section>
  </>
  return <>
    <h1 className={styles.heading}>AI Assistant</h1>
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {query.data && <>
      <section className={styles.card}>
        <h2>Availability</h2>
        <ul>
          <li>Clinical editors: {statusLabel(query.data.clinical)}</li>
          <li>Catalog descriptions: {statusLabel(query.data.nonclinical)}</li>
          <li>Contact reply drafts: {statusLabel(query.data.contact)}</li>
        </ul>
        <p>Provider approval and editing scope are configured on the server.</p>
        <p>Maximum text length: {query.data.maxInput} input characters and {query.data.maxOutput} output characters.</p>
        <p>{query.data.actions.map((action) => writingLabels[action]).join(' · ')}</p>
        <form className={styles.actions} onSubmit={(event) => {
          event.preventDefault()
          save.mutate(Number(new FormData(event.currentTarget).get('dailyLimit')))
        }}>
          <label>Daily request limit<input key={query.data.dailyLimit} name="dailyLimit" type="number" required min={1}
            max={query.data.maximumDailyLimit} defaultValue={query.data.dailyLimit} /></label>
          <button type="submit" disabled={save.isPending}>Save request limit</button>
        </form>
        <UpdateFeedback pending={save.isPending} error={save.error} success={save.isSuccess} />
      </section>
      <section className={styles.card}>
        <h2>Usage today (UTC)</h2>
        {query.data.usage.length === 0 ? <p>No writing requests today.</p> : <ul className={styles.list}>
          {query.data.usage.map((item) => <li key={item.scope}>
            <strong>{statusLabel(item.scope)}</strong>
            <span>{item.requests} requests · {item.failed} failures</span>
            <span>{item.inputTokens} input tokens · {item.outputTokens} output tokens</span>
            {item.lastError && <span>Latest error {statusLabel(item.lastError)}</span>}
          </li>)}
        </ul>}
        <p>Cost estimates are unavailable. Token counts depend on the provider.</p>
        <button type="button" onClick={() => void query.refetch()}>Refresh usage</button>
      </section>
    </>}
  </>
}
