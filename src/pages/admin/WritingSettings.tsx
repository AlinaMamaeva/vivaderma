import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../context/AuthContext'
import { getWritingOverview, setWritingLimit, writingKey, writingLabels } from '../../services/api/writing'
import { AdminFeedback, statusLabel, UpdateFeedback } from './AdminUi'
import styles from './AdminPages.module.scss'

export function WritingSettings() {
  const { user } = useAuth()
  const id = user?.id ?? ''
  const key = [...writingKey, id]
  const client = useQueryClient()
  const query = useQuery({ queryKey: key, enabled: !!id, queryFn: ({ signal }) => getWritingOverview(id, signal) })
  const save = useMutation({
    mutationFn: (limit: number) => setWritingLimit(id, limit),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: key }) },
  })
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
