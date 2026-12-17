import type { RoutineCounts, RoutineDay, RoutineTotals, StepProgress } from '../types/routine'
import { clinicalDate } from './ClinicalRecordContent'
import styles from './RoutineProgress.module.scss'

export function rate(counts: RoutineCounts) {
  const scheduled = counts.completed + counts.incomplete + counts.unreported
  return scheduled ? `${Math.round(counts.completed * 100 / scheduled)}%` : '—'
}

export function RoutineSummary({ counts }: { counts: RoutineTotals }) {
  return (
    <div className={styles.metrics}>
      <p>Daily <strong>{rate(counts.all)}</strong></p>
      <p>Morning <strong>{rate(counts.morning)}</strong></p>
      <p>Evening <strong>{rate(counts.evening)}</strong></p>
    </div>
  )
}

export function RoutineSteps({ steps, onReport, pending }: {
  steps: StepProgress[]
  onReport?: (id: string, completed: boolean) => void
  pending?: boolean
}) {
  return (
    <div className={styles.groups}>
      {(['MORNING', 'EVENING'] as const).map((routine) => (
        <section key={routine}>
          <h3>{routine === 'MORNING' ? 'Morning routine' : 'Evening routine'}</h3>
          {!steps.some((step) => step.routine === routine) && <p>No steps for this routine.</p>}
          <ul className={styles.steps}>
            {steps.filter((step) => step.routine === routine).map((step) => (
              <li key={step.id}>
                <strong>{step.product}</strong>
                <span className={styles.state} data-state={step.state}>{step.state}</span>
                {step.instructions && <p>{step.instructions}</p>}
                {(step.amount || step.frequency) && <p>{[step.amount, step.frequency].filter(Boolean).join(' · ')}</p>}
                {onReport && step.state !== 'unscheduled' && (
                  <div className={styles.actions}>
                    <button type="button" disabled={pending || step.state === 'completed'}
                      onClick={() => onReport(step.id, true)} aria-label={`Complete ${step.product}`}>Complete</button>
                    <button type="button" disabled={pending || step.state === 'incomplete'}
                      onClick={() => onReport(step.id, false)} aria-label={`Mark ${step.product} incomplete`}>Mark incomplete</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

export function EarlierRoutineReports({ day }: { day: RoutineDay }) {
  if (!day.earlierPlans.length) return null
  return (
    <section>
      <h3>Earlier plan reports · {clinicalDate(day.date)}</h3>
      <p>These reports are preserved separately from the daily percentage.</p>
      {day.earlierPlans.map((plan) => (
        <details key={plan.id}>
          <summary>{plan.title}</summary>
          <RoutineSteps steps={plan.steps} />
          {plan.feedback && <p className={styles.note}>Feedback: {plan.feedback}</p>}
        </details>
      ))}
    </section>
  )
}
