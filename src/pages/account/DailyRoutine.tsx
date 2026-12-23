import { retryClinicalRead } from '../../services/api/clinical'
import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Check, ChevronLeft, ChevronRight, MessageSquareHeart, Moon, Sun } from 'lucide-react'
import { clinicalDate } from '../../components/ClinicalRecordContent'
import { EarlierRoutineReports, rate } from '../../components/RoutineProgress'
import { useAuth } from '../../context/AuthContext'
import { authErrorMessage } from '../../services/api/auth'
import { getPatientRoutine, saveRoutineFeedback, saveRoutineStep } from '../../services/api/routine'
import type { PatientRoutine, RoutineCounts, RoutineDay } from '../../types/routine'
import { AdminFeedback } from '../admin/AdminUi'
import s from './DailyRoutine.module.scss'

const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' })
const range = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })
const periods = [
  { key: 'morning', title: 'Morning', Icon: Sun, routine: 'MORNING' },
  { key: 'evening', title: 'Evening', Icon: Moon, routine: 'EVENING' },
] as const

function addDays(day: string, offset: number) {
  const value = new Date(day + 'T00:00:00Z')
  value.setUTCDate(value.getUTCDate() + offset)
  return value.toISOString().slice(0, 10)
}

function scheduled(counts: RoutineCounts) {
  return counts.completed + counts.incomplete + counts.unreported
}

function Calendar({ data, busy, choose }: { data: PatientRoutine; busy: boolean; choose: (date?: string) => void }) {
  const { week, day, today } = data
  const next = addDays(day.date, 7)
  return <section className={s.card} aria-label="Weekly calendar">
    <div className={s.toolbar}>
      <h2><CalendarDays size={21} aria-hidden />{range.formatRange(new Date(week[0].date), new Date(week[6].date))}</h2>
      <div className={s.controls}>
        <button aria-label="Previous week" disabled={busy} onClick={() => choose(addDays(day.date, -7))}><ChevronLeft size={18} /></button>
        <button disabled={busy} onClick={() => choose()}>Today</button>
        <button aria-label="Next week" disabled={busy || week[6].date >= today} onClick={() => choose(next > today ? today : next)}><ChevronRight size={18} /></button>
      </div>
    </div>
    <div className={s.week} role="group" aria-label="Weekly completion">
      {week.map(({ date, counts }) => {
        const future = date > today
        const percent = counts ? rate(counts) : '—'
        return <button key={date} disabled={busy || future} aria-current={date === day.date ? 'date' : undefined}
          aria-label={clinicalDate(date) + ', ' + (future ? 'upcoming' : percent === '—' ? 'nothing scheduled' : percent + ' complete')}
          onClick={() => choose(date)}>
          <span>{weekday.format(new Date(date))}</span>
          <strong>{Number(date.slice(-2))}</strong>
          <span>{percent}</span>
        </button>
      })}
    </div>
    <div className={s.dateRow}>
      <label>Routine date <input type="date" value={day.date} max={today} disabled={busy}
        onChange={e => { if (e.target.value && e.target.validity.valid) choose(e.target.value) }} /></label>
      <span>Clinic time · {data.timeZone.replaceAll('_', ' ')}</span>
    </div>
  </section>
}

function Progress({ day }: { day: RoutineDay }) {
  const { all } = day.counts
  const total = scheduled(all)
  return <section className={s.progress} aria-label="Daily progress">
    <div className={s.ring}>
      <svg viewBox="0 0 100 100" aria-hidden>
        <circle cx="50" cy="50" r="45" />
        {all.completed > 0 && <circle cx="50" cy="50" r="45" pathLength="100" strokeDasharray={100 * all.completed / total + ' 100'} />}
      </svg>
      <strong>{rate(all)}</strong>
    </div>
    <div aria-live="polite">
      <h2>Daily progress</h2>
      <p>{total ? all.completed + ' of ' + total + ' steps completed' : 'No steps scheduled'}</p>
      <small>{clinicalDate(day.date)} · {day.plan?.title}</small>
    </div>
    <div className={s.bars}>
      {periods.map(({ key, title, Icon }) => {
        const counts = day.counts[key]
        const count = scheduled(counts)
        return <div key={key}>
          <div><Icon size={17} aria-hidden />{title}<span>{count ? counts.completed + ' / ' + count : 'Not scheduled'}</span></div>
          {count > 0 && <progress aria-label={title} value={counts.completed} max={count} />}
        </div>
      })}
    </div>
  </section>
}

type Update = { date: string; stepId: string; completed: boolean } | { date: string; carePlanId: string; text: string }

export function DailyRoutine() {
  const { user } = useAuth()
  const [date, setDate] = useState<string>()
  const lock = useRef(false)
  const client = useQueryClient()
  const prefix = ['account', user?.id, 'routine']
  const query = useQuery({
    queryKey: [...prefix, date],
    queryFn: ({ signal }) => getPatientRoutine(date, signal),
    retry: retryClinicalRead,
    refetchOnMount: 'always',
  })
  const save = useMutation({
    mutationFn: (input: Update) => 'text' in input
      ? saveRoutineFeedback(input.date, input.carePlanId, input.text)
      : saveRoutineStep(input.date, input.stepId, input.completed),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: prefix }) },
    onSettled: () => { lock.current = false },
    retry: false,
  })
  const data = query.isSuccess ? query.data : undefined
  const day = data?.day
  const busy = save.isPending
  function report(input: Update) {
    if (lock.current || !data || input.date > data.today) return
    lock.current = true
    save.mutate(input)
  }
  function choose(next?: string) {
    if (lock.current || !data || (next && next > data.today)) return
    save.reset()
    setDate(next)
    if (!next && !date) void query.refetch()
  }
  const feedback = save.variables && 'text' in save.variables
  const notice = save.isError
    ? <p role="alert" className={s.error}>{authErrorMessage(save.error, 'Could not save. Please try again.')}</p>
    : <span role="status">{busy ? 'Saving…' : save.isSuccess ? feedback ? 'Feedback saved.' : 'Step saved.' : ''}</span>

  return <div className={s.tracker}>
    <header><h1>Daily Skincare Tracker</h1><p>Small daily steps for healthier, happier skin.</p></header>
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {data && day && <>
      <Calendar data={data} busy={busy} choose={choose} />
      {day.plan ? <>
        <Progress day={day} />
        <div className={s.routines}>
          {periods.map(({ key, title, routine, Icon }) => {
            const counts = day.counts[key]
            const steps = day.steps.filter(step => step.routine === routine)
            const active = steps.filter(step => step.state !== 'unscheduled')
            return <section className={s.card} key={key}>
              <div className={s.toolbar}>
                <h2><span className={s.icon}><Icon size={20} aria-hidden /></span>{title} routine</h2>
                <span className={s.count}>{counts.completed} / {scheduled(counts)} complete</span>
              </div>
              {!active.length && <p>No steps scheduled for this {key}.</p>}
              {steps.map(step => {
                const done = step.state === 'completed'
                const off = step.state === 'unscheduled'
                const current = save.variables && 'stepId' in save.variables && save.variables.stepId === step.id
                return <article key={step.id} className={s.step} data-state={step.state}>
                  <div className={s.stepTitle}>
                    {!off && <span>{active.indexOf(step) + 1}</span>}
                    <h3>{step.product}</h3>
                    <small>{done && <Check size={15} aria-hidden />}{off ? 'Not scheduled' : step.state}</small>
                  </div>
                  {(step.amount || step.frequency) && <b>{[step.amount, step.frequency].filter(Boolean).join(' · ')}</b>}
                  {step.instructions && <p>{step.instructions}</p>}
                  {!off && <div className={s.actions}>
                    {!done && <button className={s.primary} disabled={busy} aria-label={'Mark Complete, ' + step.product}
                      onClick={() => report({ date: day.date, stepId: step.id, completed: true })}><Check size={16} aria-hidden />Mark Complete</button>}
                    {step.state !== 'incomplete' && <button disabled={busy} aria-label={'Mark Incomplete, ' + step.product}
                      onClick={() => report({ date: day.date, stepId: step.id, completed: false })}>Mark Incomplete</button>}
                    {current && notice}
                  </div>}
                </article>
              })}
            </section>
          })}
        </div>
        <form className={s.card} key={day.date + day.plan.id} onSubmit={event => {
          event.preventDefault()
          if (day.plan) report({ date: day.date, carePlanId: day.plan.id, text: String(new FormData(event.currentTarget).get('feedback') ?? '') })
        }}>
          <h2><MessageSquareHeart size={21} aria-hidden />Daily feedback</h2>
          <label>How did your skin feel today? (Optional)
            <textarea name="feedback" rows={3} maxLength={1000} defaultValue={day.feedback} disabled={busy}
              onChange={() => { if (feedback && !busy) save.reset() }} />
          </label>
          <div className={s.actions}><button className={s.primary} disabled={busy}>Save feedback</button>{feedback && notice}</div>
        </form>
      </> : <section className={s.card}>
        <h2>No routine for this date</h2>
        <p>{day.date === data.today ? 'The clinic has not published an active care plan for you yet.' : 'No care plan was published for this date.'}</p>
      </section>}
      {!!day.earlierPlans.length && <div className={s.card}><EarlierRoutineReports day={day} /></div>}
    </>}
  </div>
}
