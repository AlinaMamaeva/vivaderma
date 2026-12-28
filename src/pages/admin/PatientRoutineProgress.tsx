import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { clinicalDate } from '../../components/ClinicalRecordContent'
import { EarlierRoutineReports, rate, RoutineSteps, RoutineSummary } from '../../components/RoutineProgress'
import { getAdminRoutine } from '../../services/api/routine'
import type { RoutineTotals } from '../../types/routine'
import { AdminFeedback } from './AdminUi'
import page from './AdminPages.module.scss'
import styles from '../../components/RoutineProgress.module.scss'

function Rollup({ title, items, label }: { title: string; items: { period: string; counts: RoutineTotals }[]; label: (period: string) => string }) {
  return (
    <section>
      <h3>{title}</h3>
      <div className={page.tableWrap} role="region" aria-label={title} tabIndex={0}>
        <table className={page.patientTable}>
          <thead><tr><th scope="col">Period</th><th scope="col">Overall</th><th scope="col">Morning</th><th scope="col">Evening</th></tr></thead>
          <tbody>{items.map(({ period, counts }) => (
            <tr key={period}><th scope="row">{label(period)}</th><td>{rate(counts.all)}</td><td>{rate(counts.morning)}</td><td>{rate(counts.evening)}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  )
}

export function PatientRoutineProgress({ patientId }: { patientId: string }) {
  const [range, setRange] = useState<{ from?: string; to?: string }>({})
  const query = useQuery({
    queryKey: ['admin', 'patient', patientId, 'routine-progress', range],
    queryFn: ({ signal }) => getAdminRoutine(patientId, range, signal),
  })
  const report = query.data

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const from = String(data.get('from') ?? '')
    const to = String(data.get('to') ?? '')
    setRange({ from: from || undefined, to: to || undefined })
  }

  return (
    <>
      <form className={styles.actions} onSubmit={filter}>
        <label>From date<input key={report?.from ?? 'from'} type="date" name="from" defaultValue={report?.from ?? range.from} max={report?.today} /></label>
        <label>To date<input key={report?.to ?? 'to'} type="date" name="to" defaultValue={report?.to ?? range.to} max={report?.today} /></label>
        <button type="submit">Apply date range</button>
      </form>
      <p className={page.muted}>Completion measures self-reported routine activity, not skin health outcomes. Percentages include scheduled steps only.</p>
      <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
      {report && (
        <>
          <p className={page.muted}>{clinicalDate(report.from)} to {clinicalDate(report.to)} · {report.timeZone}</p>
          <Rollup title="Weekly completion" items={report.weekly} label={(period) => 'Week of ' + clinicalDate(period)} />
          <Rollup title="Monthly completion" items={report.monthly} label={(period) => new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(period + '-01T00:00:00Z'))} />
          <section>
            <h3>Daily reports</h3>
            {!report.days.some((day) => day.plan || day.earlierPlans.length) && <p>No published routine was in effect during this date range.</p>}
            {report.days.filter((day) => day.plan || day.earlierPlans.length).map((day) => (
              <details key={day.date} className={styles.details}>
                <summary>{clinicalDate(day.date)} · {rate(day.counts.all)} overall · {rate(day.counts.morning)} morning · {rate(day.counts.evening)} evening</summary>
                <p>{day.plan?.title} · {day.counts.all.completed} completed · {day.counts.all.incomplete} incomplete · {day.counts.all.unreported} unreported · {day.counts.all.unscheduled} unscheduled</p>
                <RoutineSummary counts={day.counts} />
                <RoutineSteps steps={day.steps} />
                <p className={styles.note}>{day.feedback ? 'Feedback: ' + day.feedback : 'No feedback was submitted.'}</p>
                <EarlierRoutineReports day={day} />
              </details>
            ))}
          </section>
        </>
      )}
    </>
  )
}
