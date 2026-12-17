import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, ClipboardList, Eye, LockKeyhole, Plus } from 'lucide-react'
import { useBlocker } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { clinicalDate, PlanContent, VisitContent } from '../../components/ClinicalRecordContent'
import {
  createVisitCorrection, getAdminPlans, getAdminVisits, publishAdminPlan, publishAdminVisit,
  saveAdminPlan, saveAdminVisit,
} from '../../services/api/clinical'
import { authErrorMessage } from '../../services/api/auth'
import { AdminFeedback, StatusBadge } from './AdminUi'
import { PlanEditor, VisitEditor } from './ClinicalEditors'
import styles from '../../components/ClinicalRecords.module.scss'
import history from '../../components/VisitHistory.module.scss'
import workspace from './AdminWorkspace.module.scss'
import plans from './SkincarePlans.module.scss'

function useEditor(patientId: string, area: string) {
  const client = useQueryClient()
  const key = ['admin', 'patient', patientId, area]
  const [selected, setSelected] = useState('')
  const [preview, setPreview] = useState(false)
  const [pending, setPending] = useState(false)
  const busy = useRef(false)
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>()

  function select(id: string) {
    setSelected(id)
    setPreview(false)
    setFeedback(undefined)
  }

  async function act(action: () => Promise<{ id: string } | void>, success: string, closeAfterSave = false) {
    if (busy.current) return false
    busy.current = true
    setPending(true)
    setFeedback(undefined)
    try {
      const result = await action()
      await client.invalidateQueries({ queryKey: key })
      if (closeAfterSave) setSelected('')
      else if (result) setSelected(result.id)
      setPreview(false)
      setFeedback({ error: false, text: success })
      return true
    } catch (error) {
      setFeedback({ error: true, text: authErrorMessage(error, 'Could not save this record. Check the fields and try again.') })
      return false
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  return { key, selected, select, preview, setPreview, pending, feedback, act }
}

function Feedback({ result }: { result?: { error: boolean; text: string } }) {
  return result && <p role={result.error ? 'alert' : 'status'} className={result.error ? styles.feedback : undefined}>{result.text}</p>
}

export function AdminTreatmentHistory({ patientId }: { patientId: string }) {
  const editor = useEditor(patientId, 'visits')
  const [dirty, setDirty] = useState(false)
  const detail = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const query = useQuery({ queryKey: editor.key, queryFn: ({ signal }) => getAdminVisits(patientId, signal) })
  const current = query.data?.items.find(({ id }) => id === editor.selected)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => (dirty || editor.pending) &&
    (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search))
  const discardMessage = 'Discard your unsaved visit changes?'

  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (!editor.pending && window.confirm(discardMessage)) blocker.proceed()
    else blocker.reset()
  }, [blocker, editor.pending])

  useEffect(() => {
    if (!dirty && !editor.pending) return
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [dirty, editor.pending])

  useEffect(() => {
    if (editor.selected) detail.current?.focus()
  }, [editor.selected])

  function select(id: string) {
    if (editor.pending || editor.selected === id || (dirty && !window.confirm(discardMessage))) return
    setDirty(false)
    editor.select(id)
    if (!id) heading.current?.focus()
  }

  return <div className={history.stack}>
    <header className={history.header}>
      <div><h2 ref={heading} tabIndex={-1}>Treatment History</h2>
        <p>Review visits, document patient care, and publish visit records when they are ready.</p></div>
      <button type="button" className={workspace.primary} disabled={!query.data || editor.pending} onClick={() => select('new')}>
        <Plus size={18} aria-hidden="true" />Add Visit
      </button>
    </header>
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {query.data && <>
      {query.data.items.length ? <ul className={history.visitList}>
        {query.data.items.map((visit) => <li key={visit.id} className={history.visitCard} data-selected={editor.selected === visit.id}>
          <div>
            <time className={history.muted} dateTime={visit.visitDate}>{clinicalDate(visit.visitDate)}</time>
            <h3>{visit.reason || (visit.status === 'DRAFT' ? 'Visit draft' : 'Visit record')}</h3>
            {visit.treatment && <p className={history.summary}>{visit.treatment}</p>}
          </div>
          <div className={history.visitActions}>
            <StatusBadge status={visit.status} />
            {visit.supersedesId && <span className={history.meta}>Correction</span>}
            <button type="button" className={workspace.secondary} disabled={editor.pending}
              aria-pressed={editor.selected === visit.id} onClick={() => select(visit.id)}>
              {visit.status === 'DRAFT' ? 'Edit draft' : 'View visit'}
            </button>
          </div>
        </li>)}
      </ul> : editor.selected !== 'new' && <div className={history.empty}>
        <span className={history.icon}><ClipboardList size={23} aria-hidden="true" /></span>
        <h3>No visit records yet</h3><p>Add a visit to start this patient’s treatment history.</p>
        <button type="button" className={workspace.secondary} disabled={editor.pending} onClick={() => select('new')}>Add First Visit</button>
      </div>}

      {(editor.selected === 'new' || current) && <section ref={detail} tabIndex={-1} className={history.detail}
        aria-label={current?.status === 'PUBLISHED' ? 'Published visit record' : 'Visit record editor'}>
        <div className={history.header}>
          <div><h3>{current?.status === 'PUBLISHED' ? 'Published visit' : current ? 'Edit visit draft' : 'New visit'}</h3>
            {current && <p>{clinicalDate(current.visitDate)}</p>}</div>
          {current?.status === 'PUBLISHED' && <button type="button" className={workspace.secondary} onClick={() => select('')}>Close visit</button>}
        </div>
        <Feedback result={editor.feedback} />
        {(editor.selected === 'new' || current?.status === 'DRAFT') && <>
          <VisitEditor patientId={patientId} key={current?.id ?? 'new'} record={current}
            appointments={query.data.appointments} timeZone={query.data.timeZone} pending={editor.pending}
            cancel={() => select('')} onDirtyChange={setDirty}
            save={(input) => editor.act(() => saveAdminVisit(patientId, input, current?.id), 'Visit draft saved.')} />
          {current && <>
            <div className={history.previewActions}>
              <button type="button" className={workspace.secondary} disabled={editor.pending || dirty}
                onClick={() => editor.setPreview(!editor.preview)} aria-expanded={editor.preview}>Preview saved visit</button>
              {dirty && <small>Save your changes before previewing or publishing.</small>}
            </div>
            {editor.preview && !dirty && <section className={history.formCard}>
              <h3>Patient preview</h3>
              <p className={history.muted}>This is what the authorized patient can see after publication.</p>
              <VisitContent visit={current} />
              <div><button type="button" className={workspace.primary} disabled={editor.pending}
                onClick={() => void editor.act(() => publishAdminVisit(patientId, current.id), 'Visit published.')}>Publish visit</button></div>
            </section>}
          </>}
        </>}
        {current?.status === 'PUBLISHED' && <>
          <div className={history.formCard}><VisitContent visit={current} /></div>
          {current.privateNote && <section className={`${history.formCard} ${history.confidential}`}>
            <h3 className={history.formHeading}><LockKeyhole size={20} aria-hidden="true" />Private Clinical Notes</h3>
            <p className={styles.text}>{current.privateNote.content}</p>
          </section>}
          <div className={history.previewActions}>
            {current.revision ? <button className={workspace.secondary} type="button" onClick={() => select(current.revision!.id)}>Open correction</button>
              : <button className={workspace.secondary} type="button" disabled={editor.pending}
                onClick={() => void editor.act(() => createVisitCorrection(patientId, current.id), 'Correction draft created.')}>Create correction draft</button>}
          </div>
        </>}
      </section>}
    </>}
  </div>
}

export function AdminSkincarePlans({ patientId }: { patientId: string }) {
  const editor = useEditor(patientId, 'care-plans')
  const [dirty, setDirty] = useState(false)
  const detail = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const query = useQuery({ queryKey: editor.key, queryFn: ({ signal }) => getAdminPlans(patientId, signal) })
  const current = query.data?.items.find(({ id }) => id === editor.selected)
  const editing = editor.selected === 'new' || current?.status === 'DRAFT'
  const blocker = useBlocker(({ currentLocation, nextLocation }) => (dirty || editor.pending) &&
    (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search))
  const discardMessage = 'Discard your unsaved care plan changes?'

  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (!editor.pending && window.confirm(discardMessage)) blocker.proceed()
    else blocker.reset()
  }, [blocker, editor.pending])

  useEffect(() => {
    if (!dirty && !editor.pending) return
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [dirty, editor.pending])

  useEffect(() => {
    if (editor.selected) detail.current?.focus()
  }, [editor.selected])

  function select(id: string) {
    if (editor.pending || editor.selected === id || (dirty && !window.confirm(discardMessage))) return
    setDirty(false)
    editor.select(id)
    if (!id) heading.current?.focus()
  }

  return <div className={history.stack}>
    <header className={history.header}>
      <div><h2 ref={heading} tabIndex={-1}>Skincare Plans</h2>
        <p>Build daily skincare routines and publish care plans for this patient.</p></div>
      <button type="button" className={workspace.primary} disabled={!query.data || editor.pending || editor.selected === 'new'} onClick={() => select('new')}>
        <Plus size={18} aria-hidden="true" /> Add Care Plan
      </button>
    </header>
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {editor.feedback && !editor.feedback.error && <p className={plans.success} role="status">
      <CheckCircle2 size={18} aria-hidden="true" />{editor.feedback.text}
    </p>}
    {query.data && <>
      {query.data.items.length > 0 ? <ul className={history.visitList}>
        {query.data.items.map((plan) => <li key={plan.id} className={history.visitCard} data-selected={editor.selected === plan.id}>
          <div>
            <p className={plans.timestamp}>Updated <time dateTime={plan.updatedAt}>{clinicalDate(plan.updatedAt)}</time></p>
            <h3>{plan.title}</h3>
            {plan.instructions && <p className={history.summary}>{plan.instructions}</p>}
          </div>
          <div className={history.visitActions}>
            <span className={plans.status}><StatusBadge status={plan.status} /></span>
            <button type="button" className={workspace.secondary} disabled={editor.pending}
              aria-pressed={editor.selected === plan.id} onClick={() => select(plan.id)}>
              {plan.status === 'DRAFT' ? 'Edit draft' : 'View plan'}
            </button>
          </div>
        </li>)}
      </ul> : !editing && <div className={history.empty}>
        <span className={history.icon}><ClipboardList size={23} aria-hidden="true" /></span>
        <h3>No care plans yet</h3>
        <p>Create a care plan to give this patient a morning and evening skincare routine.</p>
        <button type="button" className={workspace.secondary} onClick={() => select('new')}>Add First Care Plan</button>
      </div>}

      {(editing || current) && <section ref={detail} tabIndex={-1} className={history.detail}
        aria-label={editing ? 'Care plan editor' : 'Saved care plan'}>
        <div className={history.header}>
          <div><h3>{editing ? (current ? 'Edit care plan draft' : 'New care plan') : current?.title}</h3>
            {current && <p>Updated {clinicalDate(current.updatedAt)}</p>}</div>
          {!editing && <button type="button" className={workspace.secondary} onClick={() => select('')}>Close plan</button>}
        </div>
        {editor.feedback?.error && <Feedback result={editor.feedback} />}
        {editing && <>
          <PlanEditor patientId={patientId} key={current?.id ?? 'new'} record={current} visits={query.data.visits}
            pending={editor.pending} cancel={() => select('')} onDirtyChange={() => {
              setDirty(true)
              editor.setPreview(false)
            }} save={async (input) => {
              if (await editor.act(() => saveAdminPlan(patientId, input, current?.id), 'Care plan draft saved.', true)) {
                setDirty(false)
                heading.current?.focus()
              }
            }} />
          {current && <>
            <div className={history.previewActions}>
              <button type="button" className={workspace.secondary} disabled={editor.pending || dirty}
                onClick={() => editor.setPreview(!editor.preview)} aria-expanded={editor.preview}>
                <Eye size={16} aria-hidden="true" /> Preview saved plan
              </button>
              {dirty && <small>Save your changes before previewing or publishing.</small>}
            </div>
            {editor.preview && !dirty && <section className={history.formCard} aria-label="Patient preview">
              <h3>Patient preview · {current.title}</h3>
              <p className={history.muted}>This is what the authorized patient can see after publication.</p>
              <PlanContent plan={current} adminPreview />
              <p className={history.muted}>Publishing archives the current active plan, if one exists.</p>
              <div><button type="button" className={workspace.primary} disabled={editor.pending}
                onClick={() => void editor.act(() => publishAdminPlan(patientId, current.id), 'Care plan published.')}>Publish plan</button></div>
            </section>}
          </>}
        </>}
        {!editing && current && <div className={history.formCard}><PlanContent plan={current} adminPreview /></div>}
      </section>}
    </>}
  </div>
}
