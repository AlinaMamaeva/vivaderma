import { ClipboardList, Moon, NotebookPen, ScanLine, Sparkles, Sun, TrendingUp } from 'lucide-react'
import type { CarePlanView, PublishedVisit } from '../types/clinical'
import styles from './ClinicalRecords.module.scss'

export function clinicalDate(value: string) {
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value))
}

export function PublicationDates({ updatedAt, publishedAt }: { updatedAt: string; publishedAt: string | null }) {
  return (
    <p className={styles.muted}>
      {publishedAt && <>Published <time dateTime={publishedAt}>{clinicalDate(publishedAt)}</time> · </>}
      Updated <time dateTime={updatedAt}>{clinicalDate(updatedAt)}</time>
    </p>
  )
}

export const visitSections = [
  { field: 'reason', title: 'Reason for visit', icon: ClipboardList },
  { field: 'skinAssessment', title: 'Skin assessment', icon: ScanLine },
  { field: 'treatment', title: 'Treatment performed', icon: Sparkles },
  { field: 'progress', title: 'Treatment progress', icon: TrendingUp },
  { field: 'recommendations', title: 'Patient-facing recommendations', icon: NotebookPen },
] as const

export function orderedRoutineSteps(plan: CarePlanView, routine: 'MORNING' | 'EVENING') {
  return plan.steps.filter((step) => step.routine === routine).sort((a, b) => a.position - b.position)
}

export function VisitContent({ visit }: { visit: PublishedVisit }) {
  return (
    <div className={styles.record}>
      <p>Visit date <time dateTime={visit.visitDate}>{clinicalDate(visit.visitDate)}</time></p>
      {visit.supersedesId && <p>Corrected version of an earlier visit record.</p>}
      <PublicationDates updatedAt={visit.updatedAt} publishedAt={visit.publishedAt} />
      {visitSections.map(({ field, title }) => visit[field] && (
        <section key={field}><h3>{title}</h3><p className={styles.text}>{visit[field]}</p></section>
      ))}
      {visit.followUpDate && <p>Recommended follow-up <time dateTime={visit.followUpDate}>{clinicalDate(visit.followUpDate)}</time></p>}
    </div>
  )
}

export function PlanContent({ plan, adminPreview = false }: { plan: CarePlanView; adminPreview?: boolean }) {
  return (
    <div className={styles.record}>
      <PublicationDates updatedAt={plan.updatedAt} publishedAt={plan.publishedAt} />
      {plan.instructions && <section><h3>General instructions</h3><p className={styles.text}>{plan.instructions}</p></section>}
      {plan.precautions && <section><h3>Precautions</h3><p className={styles.text}>{plan.precautions}</p></section>}
      <div className={styles.routines}>
        {(['MORNING', 'EVENING'] as const).map((routine) => {
          const steps = orderedRoutineSteps(plan, routine)
          const Icon = routine === 'MORNING' ? Sun : Moon
          return (
            <section key={routine} className={adminPreview ? styles.previewRoutine : undefined}>
              <h3>{adminPreview && <Icon size={19} aria-hidden="true" />}{routine === 'MORNING' ? 'Morning routine' : 'Evening routine'}</h3>
              {!steps.length ? <p>No steps for this routine.</p> : (
                <ol>
                  {steps.map((step) => (
                    <li key={step.id}>
                      <strong>{step.product}</strong>
                      <p className={styles.text}>{step.instructions}</p>
                      <p className={styles.muted}>{step.amount ? `${step.amount} · ` : ''}{step.frequency}</p>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}
