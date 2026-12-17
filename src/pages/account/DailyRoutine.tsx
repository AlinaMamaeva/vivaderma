import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { clinicalDate } from '../../components/ClinicalRecordContent'
import { EarlierRoutineReports, rate, RoutineSteps, RoutineSummary } from '../../components/RoutineProgress'
import { useAuth } from '../../context/AuthContext'
import { authErrorMessage } from '../../services/api/auth'
import { getPatientRoutine, saveRoutineFeedback, saveRoutineStep } from '../../services/api/routine'
import { AdminFeedback } from '../admin/AdminUi'
import page from '../admin/AdminPages.module.scss'
import styles from '../../components/RoutineProgress.module.scss'

const weekDay = new Intl.DateTimeFormat('en-US', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })

function addDays(day: string, offset: number) {
  const value = new Date(day + 'T00:00:00Z')
  value.setUTCDate(value.getUTCDate() + offset)
  return value.toISOString().slice(0, 10)
}

export function DailyRoutine() {
  const { user } = useAuth()
  const [date, setDate] = useState<string>()
  const client = useQueryClient()
  const prefix = ['account', user?.id, 'routine']
  const query = useQuery({
    queryKey: [...prefix, date],
    queryFn: ({ signal }) => getPatientRoutine(date, signal),
    refetchOnMount: 'always',
  })
  const save = useMutation({
    mutationFn: (input: { date: string; stepId: string; completed: boolean } | { date: string; carePlanId: string; text: string }) =>
      'text' in input
        ? saveRoutineFeedback(input.date, input.carePlanId, input.text)
        : saveRoutineStep(input.date, input.stepId, input.completed),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: prefix }) },
  })
  const routine = query.data
  const day = routine?.day

  function chooseDate(next: string | undefined) {
    save.reset()
    setDate(next)
  }

  function submitFeedback(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!day?.plan || save.isPending) return
    const data = new FormData(event.currentTarget)
    save.mutate({ date: day.date, carePlanId: day.plan.id, text: String(data.get('feedback') ?? '') })
  }

  return (
    <>
      <h1 className={page.heading}>Daily Skincare Tracker</h1>
      <section className={page.card}>
        <div className={styles.actions}>
          <label>Routine date
            <input type="date" value={date ?? routine?.today ?? ''} max={routine?.today} disabled={save.isPending}
              onChange={(event) => chooseDate(event.target.value || undefined)} />
          </label>
          <button type="button" disabled={!routine || save.isPending} onClick={() => chooseDate(undefined)}>Today</button>
        </div>
        <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
        {routine && day && (
          <>
            <p className={page.muted}>Dates use the clinic time zone ({routine.timeZone}).</p>
            <div className={styles.actions}>
              <button type="button" disabled={save.isPending} onClick={() => chooseDate(addDays(day.date, -7))}>Previous week</button>
              <button type="button" disabled={save.isPending || addDays(routine.week[0].date, 7) > routine.today}
                onClick={() => {
                  const next = addDays(day.date, 7)
                  chooseDate(next > routine.today ? routine.today : next)
                }}>Next week</button>
            </div>
            <div className={styles.week} role="group" aria-label="Weekly completion">
              {routine.week.map((item) => (
                <button key={item.date} type="button" disabled={save.isPending || item.date > routine.today}
                  onClick={() => chooseDate(item.date)} aria-current={item.date === day.date ? 'date' : undefined}
                  aria-label={`${clinicalDate(item.date)}: ${item.counts ? rate(item.counts) : 'upcoming'}`}>
                  <span>{weekDay.format(new Date(item.date + 'T00:00:00Z'))}</span>
                  <span>{item.counts ? rate(item.counts) : '—'}</span>
                </button>
              ))}
            </div>
            {day.plan ? (
              <>
                <h2>{day.plan.title} · {clinicalDate(day.date)}</h2>
                <RoutineSummary counts={day.counts} />
                <p className={page.muted}>Completion uses scheduled steps only. A dash means nothing was scheduled.</p>
                <RoutineSteps steps={day.steps} pending={save.isPending}
                  onReport={(stepId, completed) => save.mutate({ date: day.date, stepId, completed })} />
                <form className={styles.feedback} key={day.date + day.plan.id} onSubmit={submitFeedback}>
                  <label>Daily feedback (optional)
                    <textarea name="feedback" rows={3} maxLength={1000} defaultValue={day.feedback} disabled={save.isPending} />
                  </label>
                  <button type="submit" disabled={save.isPending}>Save feedback</button>
                </form>
              </>
            ) : <p>{day.date === routine.today ? 'The clinic has not published an active care plan for you yet.' : 'No care plan was published for this date.'}</p>}
            <EarlierRoutineReports day={day} />
          </>
        )}
        {save.isPending && <p role="status">Saving…</p>}
        {save.isSuccess && <p role="status">Routine progress saved.</p>}
        {save.isError && <p role="alert" className={styles.error}>{authErrorMessage(save.error, 'Could not save your routine progress.')}</p>}
      </section>
    </>
  )
}
