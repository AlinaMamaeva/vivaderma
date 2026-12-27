import { useEffect, useRef } from 'react'
import { ArrowLeft, ArrowRight, CalendarCheck, CalendarDays, ChevronDown, ClipboardList, History, Moon, NotebookPen, ShieldAlert, Sparkles, Sun } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { clinicalDate, orderedRoutineSteps, PublicationDates, visitSections } from '../../components/ClinicalRecordContent'
import { useAuth } from '../../context/AuthContext'
import { authErrorMessage } from '../../services/api/auth'
import { getPublishedPlans, getPublishedVisits, retryClinicalRead } from '../../services/api/clinical'
import type { CarePlanView, PublishedVisit } from '../../types/clinical'
import history from '../../components/VisitHistory.module.scss'
import actions from './PatientOverview.module.scss'
import styles from './ClinicalPages.module.scss'

const visitsPath = '/account/treatment-history'
const plansPath = '/account/skincare-routine'

function ClinicalFeedback({ loading, description, error, retry }: {
  loading: boolean; description: string; error: Error | null; retry: () => void
}) {
  if (loading) return <div className={history.formCard} role="status">Loading {description}…</div>
  if (error) return <div className={history.formCard} role="alert">
    <p>{authErrorMessage(error, `Could not load ${description}.`)}</p>
    <button className={actions.secondary} type="button" onClick={retry}>Try again</button>
  </div>
  return null
}

function VisitCard({ visit, direct, version }: { visit: PublishedVisit; direct: boolean; version?: string }) {
  const summary = useRef<HTMLElement>(null)
  useEffect(() => {
    if (direct) summary.current?.focus()
  }, [direct])

  return <details className={styles.visitCard} open={direct || undefined}>
    <summary ref={summary} className={styles.visitSummary}>
      <span className={history.icon}><CalendarDays size={19} aria-hidden="true" /></span>
      <span className={styles.visitIdentity}>
        <time dateTime={visit.visitDate}>{clinicalDate(visit.visitDate)}</time>
        <strong>{visit.reason || 'Visit record'}</strong>
      </span>
      {version && <span className={history.meta}>{version}</span>}
      <ChevronDown className={styles.disclosure} size={20} aria-hidden="true" />
    </summary>
    <div className={styles.visitDetails}>
      <PublicationDates updatedAt={visit.updatedAt} publishedAt={visit.publishedAt} />
      {visit.supersedesId && <p className={history.muted}>Corrected version of an earlier visit record.</p>}
      {visitSections.map(({ field, title, icon: Icon }) => visit[field] && <section className={styles.visitField} key={field}>
        <h3 className={history.formHeading}><Icon size={19} aria-hidden="true" />{title}</h3>
        <p className={styles.clinicalText}>{visit[field]}</p>
      </section>)}
      {visit.followUpDate && <section className={styles.followUp}>
        <span className={history.icon}><CalendarCheck size={19} aria-hidden="true" /></span>
        <div>
          <h3>Recommended Follow-up</h3>
          <p><time dateTime={visit.followUpDate}>{clinicalDate(visit.followUpDate)}</time></p>
        </div>
      </section>}
    </div>
  </details>
}

export function TreatmentHistory() {
  const { user } = useAuth()
  const [parameters] = useSearchParams()
  const record = parameters.get('record')
  const query = useQuery({
    queryKey: ['account', user?.id, 'visits'],
    queryFn: ({ signal }) => getPublishedVisits(signal),
    retry: retryClinicalRead,
    refetchOnMount: 'always',
  })
  const visits = query.isSuccess ? query.data.filter(({ id }) => !record || id === record) : undefined
  const previousVersions = new Set(query.data?.map(({ supersedesId }) => supersedesId))

  return <div className={`${history.stack} ${styles.page}`}>
    <header className={history.header}>
      <div><h1>Treatment History</h1><p>Review your past visits and the recommendations your care team has shared.</p></div>
      <Link to="/book-appointment" className={actions.primary}><CalendarDays size={18} aria-hidden="true" /> Book an Appointment</Link>
    </header>
    {record && <Link className={actions.secondary} to={visitsPath}><ArrowLeft size={17} aria-hidden="true" /> All Published Visits</Link>}
    <ClinicalFeedback loading={query.isPending} error={query.error} description="treatment history" retry={() => void query.refetch()} />
    {visits && (visits.length > 0 ? <ol className={styles.timeline} aria-label="Published visits, newest first" key={record ?? 'all'}>
      {visits.map((visit) => <li key={visit.id}>
        <VisitCard visit={visit} direct={Boolean(record)}
          version={previousVersions.has(visit.id) ? 'Previous version' : visit.supersedesId ? 'Correction' : undefined} />
      </li>)}
    </ol> : <div className={history.empty}>
      <span className={history.icon}><ClipboardList size={23} aria-hidden="true" /></span>
      <h2>{record ? 'Visit unavailable' : 'No published visits yet'}</h2>
      <p>{record ? 'This visit is unavailable in your account.' : 'Your visit records will appear here when the clinic shares them.'}</p>
    </div>)}
  </div>
}

function RoutineCard({ plan, morning }: { plan: CarePlanView; morning: boolean }) {
  const title = morning ? 'Morning Routine' : 'Evening Routine'
  const Icon = morning ? Sun : Moon
  const steps = orderedRoutineSteps(plan, morning ? 'MORNING' : 'EVENING')

  return <section className={`${history.formCard} ${styles.routine}`} aria-label={title}>
    <h3 className={history.formHeading}><span className={history.icon}><Icon size={20} aria-hidden="true" /></span>{title}</h3>
    {steps.length > 0 ? <ol className={styles.steps}>
      {steps.map((step, index) => <li key={step.id} className={styles.step}>
        <span aria-hidden="true" className={styles.stepNumber}>{index + 1}</span>
        <div className={styles.stepBody}>
          <h4>{step.product}</h4>
          <dl className={styles.dates}>
            {step.amount && <div><dt>Amount</dt><dd>{step.amount}</dd></div>}
            {step.frequency && <div><dt>Frequency</dt><dd>{step.frequency}</dd></div>}
          </dl>
          <p className={styles.clinicalText}>{step.instructions}</p>
        </div>
      </li>)}
    </ol> : <p className={history.muted}>No steps in this routine.</p>}
  </section>
}

function PlanStatus({ archived }: { archived: boolean }) {
  return <span className={`${history.meta} ${styles.planStatus}`} data-archived={archived}>
    {archived ? 'Archived' : 'Active'}
  </span>
}

function RoutinePlan({ plan, titleRef }: { plan: CarePlanView; titleRef: React.Ref<HTMLHeadingElement> }) {
  const archived = plan.status === 'ARCHIVED'
  return <div className={history.stack}>
    <section className={`${history.formCard} ${styles.planOverview}`} data-archived={archived} aria-labelledby="plan-title">
      <div className={styles.planTitle}><h2 ref={titleRef} id="plan-title" tabIndex={-1}>{plan.title}</h2><PlanStatus archived={archived} /></div>
      {archived && <p className={history.muted}>This plan is part of your published care history.</p>}
      <dl className={styles.dates}>
        {plan.publishedAt && <div><dt>Published</dt><dd><time dateTime={plan.publishedAt}>{clinicalDate(plan.publishedAt)}</time></dd></div>}
        <div><dt>Updated</dt><dd><time dateTime={plan.updatedAt}>{clinicalDate(plan.updatedAt)}</time></dd></div>
      </dl>
    </section>
    {plan.instructions && <section className={history.formCard}>
      <h3 className={history.formHeading}><NotebookPen size={20} aria-hidden="true" /> General Instructions</h3>
      <p className={styles.clinicalText}>{plan.instructions}</p>
    </section>}
    <div className={styles.routineGrid}>
      <RoutineCard plan={plan} morning />
      <RoutineCard plan={plan} morning={false} />
    </div>
    {plan.precautions && <section className={`${history.formCard} ${styles.precautions}`}>
      <h3 className={history.formHeading}><ShieldAlert size={20} aria-hidden="true" /> Precautions</h3>
      <p className={styles.clinicalText}>{plan.precautions}</p>
    </section>}
  </div>
}

export function MySkincareRoutine() {
  const { user } = useAuth()
  const [parameters] = useSearchParams()
  const record = parameters.get('record')
  const previousSelection = useRef<string | null>(null)
  const query = useQuery({
    queryKey: ['account', user?.id, 'care-plans'],
    queryFn: ({ signal }) => getPublishedPlans(signal),
    retry: retryClinicalRead,
    refetchOnMount: 'always',
  })
  const plans = query.isSuccess ? query.data.filter(({ status }) => status === 'ACTIVE' || status === 'ARCHIVED') : undefined
  const selected = plans?.find(({ id, status }) => record ? id === record : status === 'ACTIVE')
  const previous = plans?.filter(({ id, status }) => status === 'ARCHIVED' && id !== selected?.id) ?? []
  const planTitle = useRef<HTMLHeadingElement>(null)
  const selectedId = selected?.id
  useEffect(() => {
    if (selectedId && (record || previousSelection.current)) planTitle.current?.focus()
    previousSelection.current = record
  }, [record, selectedId])

  return <div className={`${history.stack} ${styles.page}`}>
    <header className={history.header}>
      <div><h1>My Skincare Routine</h1><p>Follow your clinic’s morning and evening routines and revisit previously shared plans.</p></div>
      <Link to="/account/daily-routine" className={actions.primary}><CalendarCheck size={18} aria-hidden="true" /> Open Daily Skincare Tracker</Link>
    </header>
    {(record || previous.length > 0) && <nav className={history.visitActions} aria-label="Care plan navigation">
      {record && <Link className={actions.secondary} to={plansPath}><ArrowLeft size={17} aria-hidden="true" /> Current Routine</Link>}
      {previous.length > 0 && <a className={actions.secondary} href="#previous-care-plans"><History size={17} aria-hidden="true" /> Previous Care Plans</a>}
    </nav>}
    <ClinicalFeedback loading={query.isPending} error={query.error} description="skincare routines" retry={() => void query.refetch()} />
    {selected && <RoutinePlan plan={selected} titleRef={planTitle} />}
    {plans && !selected && <div className={history.empty}>
      <span className={history.icon}><Sparkles size={23} aria-hidden="true" /></span>
      <h2>{record ? 'Care plan unavailable' : 'No active care plan yet'}</h2>
      <p>{record ? 'This care plan is unavailable in your account.' : 'Your current routine will appear here when the clinic publishes a plan.'}</p>
    </div>}
    {previous.length > 0 && <section id="previous-care-plans" className={history.stack} aria-labelledby="previous-plans-heading">
      <h2 id="previous-plans-heading" className={styles.sectionTitle}>Previous Care Plans</h2>
      <ul className={history.visitList}>
        {previous.map((plan) => <li key={plan.id} className={history.visitCard}>
          <div>
            <h3>{plan.title}</h3>
            <PublicationDates updatedAt={plan.updatedAt} publishedAt={plan.publishedAt} />
          </div>
          <div className={history.visitActions}>
            <PlanStatus archived />
            <Link to={`${plansPath}?record=${encodeURIComponent(plan.id)}`} className={actions.secondary}
              aria-label={`View archived plan: ${plan.title}`}>View Plan <ArrowRight size={16} aria-hidden="true" /></Link>
          </div>
        </li>)}
      </ul>
    </section>}
  </div>
}
