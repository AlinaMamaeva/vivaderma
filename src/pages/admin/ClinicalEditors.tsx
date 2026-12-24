import { ArrowDown, ArrowUp, ClipboardList, LockKeyhole, Moon, NotebookPen, Plus, ShieldAlert, Sparkles, Sun, Trash2 } from 'lucide-react'
import { ClinicalScribe } from '../../components/ClinicalScribe'
import { AssistedTextarea } from '../../components/WritingAssistant'
import type { WritingContext } from '../../services/api/writing'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { clinicalDate } from '../../components/ClinicalRecordContent'
import type { AdminCarePlan, AdminVisit, PlanDraft, RoutineStep, VisitDraft } from '../../types/clinical'
import { displayTime } from './AdminUi'
import plans from './SkincarePlans.module.scss'

import history from '../../components/VisitHistory.module.scss'
import admin from './AdminWorkspace.module.scss'

type VisitText = 'reason' | 'skinAssessment' | 'treatment' | 'progress' | 'recommendations'

function initialVisit(record?: AdminVisit): VisitDraft {
  return {
    visitDate: record?.visitDate.slice(0, 10) ?? '',
    appointmentId: record?.appointmentId ?? null,
    reason: record?.reason ?? '',
    skinAssessment: record?.skinAssessment ?? '',
    treatment: record?.treatment ?? '',
    progress: record?.progress ?? '',
    recommendations: record?.recommendations ?? '',
    followUpDate: record?.followUpDate?.slice(0, 10) ?? null,
    privateNote: record?.privateNote?.content ?? '',
  }
}

export function VisitEditor({ patientId, record, appointments, timeZone, pending, save, cancel, onDirtyChange }: {
  patientId: string
  record?: AdminVisit
  appointments: { id: string; startsAt: string; treatment: { name: string } }[]
  timeZone: string
  pending: boolean
  save: (input: VisitDraft) => Promise<boolean>
  cancel: () => void
  onDirtyChange: (dirty: boolean) => void
}) {
  const [draft, setDraft] = useState(() => initialVisit(record))
  const baseline = useRef(draft)
  const scope: WritingContext = { context: 'visit', patientId, id: record?.id }

  function change<Key extends keyof VisitDraft>(key: Key, value: VisitDraft[Key]) {
    const next = { ...draft, [key]: value }
    setDraft(next)
    onDirtyChange(JSON.stringify(next) !== JSON.stringify(baseline.current))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || !(await save(draft))) return
    baseline.current = draft
    onDirtyChange(false)
  }

  const destinations = {
    Reason: 'reason', Assessment: 'skinAssessment', Treatment: 'treatment', Progress: 'progress',
    Recommendations: 'recommendations', 'Private note': 'privateNote',
  } as const
  function assisted(name: VisitText, label: string, placeholder: string) {
    return <AssistedTextarea compact scope={scope} label={label} name={name} rows={3} maxLength={3000}
      placeholder={placeholder} value={draft[name]} onValue={(value) => change(name, value)} />
  }

  return <form className={history.visitForm} onSubmit={(event) => void submit(event)} aria-busy={pending}>
    <fieldset className={history.formCard} disabled={pending} aria-labelledby="visit-information-heading">
      <h3 id="visit-information-heading" className={history.formHeading}><ClipboardList size={20} aria-hidden="true" />Visit Information</h3>
      <div className={history.shortFields}>
        <label>Visit date<input name="visitDate" type="date" value={draft.visitDate} onChange={event => change('visitDate', event.target.value)} required /></label>
        <label>Associated appointment
          <select name="appointmentId" value={draft.appointmentId ?? ''} onChange={event => change('appointmentId', event.target.value || null)}>
            <option value="">No associated appointment</option>
            {appointments.map(({ id, startsAt, treatment }) => <option key={id} value={id}>
              {displayTime(startsAt, timeZone, true)} · {treatment.name}
            </option>)}
          </select>
        </label>
      </div>
      <ClinicalScribe scope={scope} disabled={pending}
        labels={Object.entries(destinations).filter(([, key]) => !draft[key]).map(([label]) => label)}
        apply={fields => {
          const next = { ...draft }
          for (const [label, key] of Object.entries(destinations)) {
            if (fields[label] && !next[key]) next[key] = fields[label]
          }
          setDraft(next)
          onDirtyChange(true)
        }} />
      {assisted('reason', 'Reason for visit', 'What brought the patient in today?')}
    </fieldset>
    <fieldset className={history.formCard} disabled={pending} aria-labelledby="visit-assessment-heading">
      <h3 id="visit-assessment-heading" className={history.formHeading}><Sparkles size={20} aria-hidden="true" />Skin Assessment &amp; Treatment</h3>
      {assisted('skinAssessment', 'Skin assessment', 'Record relevant observations from the visit.')}
      {assisted('treatment', 'Treatment performed', 'Summarize the treatment provided.')}
      {assisted('progress', 'Treatment progress', 'Describe changes observed since the previous visit.')}
    </fieldset>
    <fieldset className={history.formCard} disabled={pending} aria-labelledby="visit-recommendations-heading">
      <h3 id="visit-recommendations-heading" className={history.formHeading}><NotebookPen size={20} aria-hidden="true" />Patient Recommendations</h3>
      <p className={history.muted}>After publication, these recommendations are visible only to this patient when their account has permission to view clinical records.</p>
      {assisted('recommendations', 'Patient-facing recommendations', 'Summarize the next steps for the patient.')}
      <label className={history.dateField}>Recommended follow-up date
        <input name="followUpDate" type="date" value={draft.followUpDate ?? ''} onChange={event => change('followUpDate', event.target.value || null)} />
      </label>
    </fieldset>
    <fieldset className={`${history.formCard} ${history.confidential}`} disabled={pending} aria-labelledby="visit-private-heading">
      <h3 id="visit-private-heading" className={history.formHeading}><LockKeyhole size={20} aria-hidden="true" />Private Clinical Notes</h3>
      <p className={history.muted}>Confidential. Visible only to authorized clinic administrators and excluded from patient previews, published records and the AI assistant.</p>
      <label>Private note<textarea name="privateNote" rows={4} maxLength={3000} value={draft.privateNote}
        onChange={event => change('privateNote', event.target.value)} placeholder="Add confidential notes for the clinic team." /></label>
    </fieldset>
    <div className={history.formActions}>
      <button className={admin.secondary} type="button" disabled={pending} onClick={cancel}>Cancel</button>
      <button className={admin.primary} type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save Draft'}</button>
    </div>
  </form>
}

type EditorStep = RoutineStep & { key: string }

const weekdayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function StepEditor({ scope, morning, steps, change }: {
  scope: WritingContext
  morning: boolean
  steps: EditorStep[]
  change: (items: EditorStep[]) => void
}) {
  const sequence = useRef(0)
  const [added, setAdded] = useState('')
  const newProduct = useRef<HTMLInputElement>(null)
  useEffect(() => { newProduct.current?.focus() }, [added])
  const heading = morning ? 'Morning Routine' : 'Evening Routine'
  const Icon = morning ? Sun : Moon

  function update(key: string, fields: Partial<RoutineStep>) {
    change(steps.map((step) => step.key === key ? { ...step, ...fields } : step))
  }

  function move(index: number, offset: number) {
    const target = index + offset
    if (target < 0 || target >= steps.length) return
    const reordered = [...steps]
    ;[reordered[index], reordered[target]] = [reordered[target], reordered[index]]
    change(reordered)
  }

  function add() {
    const key = 'new-' + ++sequence.current
    setAdded(key)
    change([...steps, { key, product: '', amount: null, frequency: '', instructions: '', weekdays: [], repeatEveryDays: null }])
  }

  return <section className={history.formCard} aria-label={heading}>
    <h3 className={history.formHeading}><Icon size={20} aria-hidden="true" />{heading}</h3>
    {steps.length === 0 && <p className={history.muted}>No steps added yet.</p>}
    <ol className={plans.steps}>
      {steps.map((step, index) => <li key={step.key} className={plans.step}>
        <div className={plans.stepHeading}>
          <span className={plans.stepNumber}>{index + 1}</span>
          <h4>{step.product.trim() || 'New step'}</h4>
        </div>
        <dl className={plans.stepDetails}>
          <div><dt>Amount</dt><dd>{step.amount || '—'}</dd></div>
          <div><dt>Frequency</dt><dd>{step.frequency || '—'}</dd></div>
          <div><dt>Instructions</dt><dd>{step.instructions || '—'}</dd></div>
        </dl>
        <details className={plans.stepEditor} open={step.key === added}
          onInvalidCapture={(event) => { event.currentTarget.open = true }}>
          <summary className={admin.secondary}>Edit step <span className={plans.visuallyHidden}>{index + 1}</span></summary>
          <div className={plans.stepFields}>
            <label>Product name<input required maxLength={120} value={step.product} ref={step.key === added ? newProduct : undefined} onChange={(event) => update(step.key, { product: event.target.value })} /></label>
            <div className={history.shortFields}>
              <label>Amount<input maxLength={80} value={step.amount ?? ''} onChange={(event) => update(step.key, { amount: event.target.value || null })} /></label>
              <label>Frequency<input required maxLength={120} value={step.frequency} onChange={(event) => update(step.key, { frequency: event.target.value })} /></label>
            </div>
            <AssistedTextarea compact scope={scope} label="Application instructions" required maxLength={3000} rows={3} value={step.instructions} onValue={(instructions) => update(step.key, { instructions })} />
            <label>Tracker schedule
              <select value={step.repeatEveryDays ? 'interval' : 'weekdays'} onChange={(event) => update(step.key,
                event.target.value === 'interval' ? { weekdays: [], repeatEveryDays: 2 } : { repeatEveryDays: null })}>
                <option value="weekdays">Selected weekdays</option>
                <option value="interval">Every N days</option>
              </select>
            </label>
            {step.repeatEveryDays !== null ? (
              <label>Repeat every (days)
                <input type="number" min={2} max={30} required value={step.repeatEveryDays}
                  onChange={(event) => update(step.key, { repeatEveryDays: Number(event.target.value) || 2 })} />
              </label>
            ) : (
              <fieldset className={plans.schedule}>
                <legend>Scheduled weekdays</legend>
                <div className={plans.weekdays}>
                  {weekdayLabels.map((day, dayIndex) => (
                    <label key={day}>
                      <input type="checkbox" checked={step.weekdays.includes(dayIndex)}
                        onChange={(event) => update(step.key, { weekdays: event.target.checked
                          ? [...step.weekdays, dayIndex].sort() : step.weekdays.filter((value) => value !== dayIndex) })} />
                      {day}
                    </label>
                  ))}
                </div>
                <p className={history.muted}>Leave all days unchecked to exclude this step from tracking.</p>
              </fieldset>
            )}
          </div>
        </details>
        <div className={history.visitActions}>
          <button className={admin.secondary} type="button" aria-label={'Move step ' + (index + 1) + ' up'} title="Move up" disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={16} aria-hidden="true" /></button>
          <button className={admin.secondary} type="button" aria-label={'Move step ' + (index + 1) + ' down'} title="Move down" disabled={index === steps.length - 1} onClick={() => move(index, 1)}><ArrowDown size={16} aria-hidden="true" /></button>
          <button className={admin.danger} type="button" aria-label={'Remove step ' + (index + 1)} onClick={() => change(steps.filter(({ key }) => key !== step.key))}><Trash2 size={16} aria-hidden="true" /> Remove</button>
        </div>
      </li>)}
    </ol>
    <div><button className={admin.secondary} type="button" disabled={steps.length >= 12} onClick={add}>
      <Plus size={16} aria-hidden="true" /> Add {morning ? 'morning' : 'evening'} step
    </button></div>
  </section>
}

export function PlanEditor({ patientId, record, visits, pending, save, cancel, onDirtyChange }: {
  patientId: string
  record?: AdminCarePlan
  visits: { id: string; visitDate: string; reason: string }[]
  pending: boolean
  save: (input: PlanDraft) => void
  cancel: () => void
  onDirtyChange: () => void
}) {
  const scope: WritingContext = { context: 'plan', patientId, id: record?.id }
  function initialSteps(routine: 'MORNING' | 'EVENING') {
    return record?.steps.filter((step) => step.routine === routine).sort((a, b) => a.position - b.position)
      .map(({ id, product, amount, frequency, instructions, weekdays, repeatEveryDays }) => ({
        key: id, product, amount, frequency, instructions, weekdays, repeatEveryDays,
      })) ?? []
  }
  const [instructions, setInstructions] = useState(record?.instructions ?? '')
  const [precautions, setPrecautions] = useState(record?.precautions ?? '')
  const [morning, setMorning] = useState(() => initialSteps('MORNING'))
  const [evening, setEvening] = useState(() => initialSteps('EVENING'))

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const data = new FormData(event.currentTarget)
    const value = (name: string) => String(data.get(name) ?? '')
    const fields = ({ product, amount, frequency, instructions, weekdays, repeatEveryDays }: EditorStep) => ({ product, amount, frequency, instructions, weekdays, repeatEveryDays })
    save({
      title: value('title'), visitRecordId: value('visitRecordId') || null,
      instructions: value('instructions'), precautions: value('precautions'),
      morning: morning.map(fields), evening: evening.map(fields),
    })
  }

  return <form className={history.visitForm} onSubmit={submit} aria-busy={pending}>
    <fieldset className={history.formCard} disabled={pending} aria-labelledby="plan-details-heading">
      <h3 id="plan-details-heading" className={history.formHeading}><ClipboardList size={20} aria-hidden="true" />Care Plan Details</h3>
      <ClinicalScribe scope={scope} disabled={pending}
        labels={[...(!instructions ? ['Instructions'] : []), ...(!precautions ? ['Precautions'] : []), 'Morning', 'Evening']}
        apply={fields => {
          if (fields.Instructions) setInstructions(fields.Instructions)
          if (fields.Precautions) setPrecautions(fields.Precautions)
          for (const period of ['Morning', 'Evening']) {
            if (!fields[period]) continue
            const [product, amount, frequency, instructions] = fields[period].split('|').map(value => value.trim())
            const step = { key: crypto.randomUUID(), product, amount: amount || null, frequency, instructions,
              weekdays: [0, 1, 2, 3, 4, 5, 6], repeatEveryDays: null }
            const append = period === 'Morning' ? setMorning : setEvening
            append(current => [...current, step])
          }
          onDirtyChange()
        }} />
      <div className={history.shortFields}>
        <label>Plan title<input name="title" required maxLength={120} defaultValue={record?.title} onChange={onDirtyChange} /></label>
        <label>Associated visit
          <select name="visitRecordId" defaultValue={record?.visitRecordId ?? ''} onChange={onDirtyChange}>
            <option value="">No associated visit</option>
            {visits.map(({ id, visitDate, reason }) => <option key={id} value={id}>{clinicalDate(visitDate)} · {reason || 'Visit draft'}</option>)}
          </select>
        </label>
      </div>
    </fieldset>
    <fieldset className={history.formCard} disabled={pending} aria-labelledby="plan-instructions-heading">
      <h3 id="plan-instructions-heading" className={history.formHeading}><NotebookPen size={20} aria-hidden="true" />General Instructions</h3>
      <AssistedTextarea compact scope={scope} label="Patient instructions" name="instructions" rows={3} maxLength={3000}
        value={instructions} onValue={(value) => { setInstructions(value); onDirtyChange() }} />
    </fieldset>
    <fieldset className={history.formCard} disabled={pending} aria-labelledby="plan-precautions-heading">
      <h3 id="plan-precautions-heading" className={history.formHeading}><ShieldAlert size={20} aria-hidden="true" />Precautions</h3>
      <AssistedTextarea compact scope={scope} label="Patient precautions" name="precautions" rows={3} maxLength={3000} value={precautions} onValue={(value) => { setPrecautions(value); onDirtyChange() }} />
    </fieldset>
    <fieldset className={plans.routines} disabled={pending} aria-label="Daily routines">
      <StepEditor scope={scope} morning steps={morning} change={(steps) => { setMorning(steps); onDirtyChange() }} />
      <StepEditor scope={scope} morning={false} steps={evening} change={(steps) => { setEvening(steps); onDirtyChange() }} />
    </fieldset>
    <div className={history.formActions}>
      <button className={admin.secondary} type="button" disabled={pending} onClick={cancel}>Cancel</button>
      <button className={admin.primary} type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save Draft'}</button>
    </div>
  </form>
}
