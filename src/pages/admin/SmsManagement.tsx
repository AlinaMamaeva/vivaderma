import { useMessagingPreview } from '../../context/ReleaseContext'
import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, CalendarClock, CheckCircle2, ChevronDown, Clock3, FlaskConical, History, RotateCcw, Search, Send, Settings } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useModalDialog } from '../../hooks/useModalDialog'
import { authErrorMessage } from '../../services/api/auth'
import { getClinicSchedule } from '../../services/api/clinicManagement'
import { getAdminPatients } from '../../services/api/patients'
import { getSmsAdmin, getSmsNoticePreview, getSmsSettings, retrySms, saveSmsSettings, smsEvents, smsStatuses, triggerSms,
  type SmsEvent, type SmsNoticePreview, type SmsSettings } from '../../services/api/sms'
import type { PatientListRow } from '../../types/patients'
import history from '../../components/VisitHistory.module.scss'
import filters from '../Notifications.module.scss'
import { displayReceived, Pagination, rowsPerPage, StatusBadge, statusLabel } from './AdminUi'
import { InitialsAvatar, WorkspaceMetrics } from './AdminWorkspace'
import actions from './AdminWorkspace.module.scss'
import sms from './Sms.module.scss'

const tabs = [
  { id: 'history', label: 'Delivery History', icon: History },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'send', label: 'Send Notification', icon: Send },
] as const

const eventGroups: { label: string; events: readonly SmsEvent[] }[] = [
  { label: 'Appointments', events: ['APPOINTMENT_REQUESTED', 'APPOINTMENT_CONFIRMED', 'APPOINTMENT_CANCELLED', 'APPOINTMENT_RESCHEDULED', 'APPOINTMENT_REMINDER'] },
  { label: 'Patient Messages', events: ['PATIENT_MESSAGE'] },
  { label: 'Care Updates', events: ['VISIT_PUBLISHED', 'SKINCARE_PLAN_PUBLISHED', 'ACCOUNT_NOTICE'] },
  { label: 'Orders', events: ['ORDER_PAID', 'ORDER_SHIPPED', 'ORDER_PICKUP'] },
]
const hourFormat = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })

function Toggle({ label, checked, change }: { label: string; checked: boolean; change: (checked: boolean) => void }) {
  return <label className={sms.toggleRow}>
    <span>{label}</span>
    <span className={sms.switch}><input type="checkbox" role="switch" checked={checked} onChange={(event) => change(event.target.checked)} /><span aria-hidden="true" /></span>
  </label>
}

function Feedback({ loading, error, subject, retry }: { loading: boolean; error: Error | null; subject: string; retry: () => void }) {
  if (loading) return <p role="status">Loading {subject}…</p>
  if (!error) return null
  return <div className={sms.error} role="alert">
    <p>{authErrorMessage(error, `Could not load ${subject}.`)}</p>
    <button className={actions.secondary} type="button" onClick={retry}>Try again</button>
  </div>
}

function SettingsEditor({ userId, initial }: { userId: string; initial: SmsSettings }) {
  const client = useQueryClient()
  const preview = useMessagingPreview()
  const [settings, setSettings] = useState<SmsSettings>(() => ({
    reminders: initial.reminders, reminderHours: initial.reminderHours, quietStart: initial.quietStart,
    quietEnd: initial.quietEnd, enabledEvents: initial.enabledEvents, shortTemplates: initial.shortTemplates,
  }))
  const [reminderHours, setReminderHours] = useState(String(initial.reminderHours))
  const schedule = useQuery({ queryKey: ['sms', userId, 'clinic-time'], queryFn: ({ signal }) => getClinicSchedule(signal) })
  const save = useMutation({
    mutationFn: () => saveSmsSettings(userId, { ...settings, reminderHours: Number(reminderHours) }),
    onSuccess: (updated) => {
      client.setQueryData(['sms', userId, 'settings'], updated)
      void client.invalidateQueries({ queryKey: ['sms', userId, 'preview'] })
      void client.invalidateQueries({ queryKey: ['sms', userId, 'admin'] })
    },
  })
  function toggle(field: 'enabledEvents' | 'shortTemplates', type: SmsEvent, checked: boolean) {
    setSettings((value) => ({ ...value, [field]: checked ? [...value[field], type] : value[field].filter((item) => item !== type) }))
  }
  return <form className={sms.stack} onSubmit={(event) => { event.preventDefault(); if (!save.isPending) save.mutate() }} onChange={() => { if (save.isSuccess || save.isError) save.reset() }}>
    <fieldset className={sms.stack} disabled={save.isPending}>
      <section className={sms.card}>
        <h2><CalendarClock size={20} aria-hidden="true" /> Appointment Reminders</h2>
        <Toggle label="Enable appointment reminders" checked={settings.reminders} change={(reminders) => setSettings({ ...settings, reminders })} />
        <p className={sms.muted}>Reminders also require Appointment Reminder delivery under Appointments.</p>
        <label className={sms.field}>Hours before appointment
          <input type="number" min="1" max="168" required value={reminderHours} onChange={(event) => setReminderHours(event.target.value)} />
        </label>
      </section>
      <section className={sms.card}>
        <h2><Clock3 size={20} aria-hidden="true" /> Quiet Hours</h2>
        <p className={sms.muted}>Times use the clinic time zone{schedule.data ? ` (${schedule.data.timeZone})` : ''}. Choose the same start and end time to turn off quiet hours.</p>
        <div className={sms.timeFields}>
          {(['quietStart', 'quietEnd'] as const).map((field) => <label key={field} className={sms.field}>{field === 'quietStart' ? 'Quiet hours start' : 'Quiet hours end'}
            <select value={settings[field]} onChange={(event) => setSettings({ ...settings, [field]: Number(event.target.value) })}>
              {Array.from({ length: 24 }, (_, hour) => <option value={hour} key={hour}>{hourFormat.format(hour * 3_600_000)}</option>)}
            </select>
          </label>)}
        </div>
      </section>
      {eventGroups.filter(group => !preview || group.label !== 'Orders').map(({ label, events }) => <section key={label} className={sms.card}>
        <h2>{label}</h2>
        {events.map((type) => <details className={sms.event} key={type}>
          <summary><span>{statusLabel(type)}</span><span className={sms.eventState}>{settings.enabledEvents.includes(type) ? 'On' : 'Off'}</span><ChevronDown size={17} aria-hidden="true" /></summary>
          <div className={sms.eventFields}>
            <Toggle label="Enable delivery" checked={settings.enabledEvents.includes(type)} change={(checked) => toggle('enabledEvents', type, checked)} />
            <Toggle label="Use generic short template" checked={settings.shortTemplates.includes(type)} change={(checked) => toggle('shortTemplates', type, checked)} />
          </div>
        </details>)}
      </section>)}
    </fieldset>
    <div className={sms.actions}>
      <button className={actions.primary} type="submit" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save SMS settings'}</button>
      {save.isSuccess && <p role="status" className={sms.success}>SMS settings saved.</p>}
      {save.isError && <p role="alert" className={sms.error}>{authErrorMessage(save.error, 'Could not save SMS settings.')}</p>}
    </div>
  </form>
}

function previewIssue(preview: SmsNoticePreview) {
  if (!preview.linked) return 'This patient profile has no linked patient account.'
  if (preview.provider === 'disabled') return 'SMS delivery is disabled.'
  if (preview.alreadyQueued) return 'An account notice has already been queued today.'
  if (!preview.enabled) return 'Account notice delivery is off in Settings.'
  if (preview.suppressed) return 'This number has opted out through the carrier.'
  if (!preview.verified || !preview.consent) return 'The patient needs a verified phone and consent for account SMS.'
  return null
}

function SendNotification({ userId }: { userId: string }) {
  const client = useQueryClient()
  const [input, setInput] = useState('')
  const [search, setSearch] = useState<string>()
  const [page, setPage] = useState(1)
  const [patient, setPatient] = useState<PatientListRow>()
  const [confirm, setConfirm] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  const review = useRef<HTMLButtonElement>(null)
  const queued = useRef<HTMLParagraphElement>(null)
  const dialog = useModalDialog(confirm, cancel, review)
  const patients = useQuery({
    queryKey: ['sms', userId, 'patients', search, page], enabled: search !== undefined && !patient,
    queryFn: ({ signal }) => getAdminPatients({ page, limit: rowsPerPage, search: search || undefined }, signal),
  })
  const preview = useQuery({
    queryKey: ['sms', userId, 'preview', patient?.id], enabled: !!patient,
    queryFn: ({ signal }) => getSmsNoticePreview(userId, patient!.id, signal),
  })
  const send = useMutation({
    mutationFn: (id: string) => triggerSms(userId, id),
    onSuccess: () => {
      setConfirm(false)
      requestAnimationFrame(() => queued.current?.focus({ preventScroll: true }))
      void client.invalidateQueries({ queryKey: ['sms', userId, 'preview'] })
      void client.invalidateQueries({ queryKey: ['sms', userId, 'admin'] })
    },
  })
  return <section className={sms.card}>
    <h2>Send an Account Notice</h2>
    <p className={sms.muted}>Choose a patient to review the approved SMS that directs them to their private account.</p>
    {!patient && <>
      <form className={sms.searchForm} onSubmit={(event) => { event.preventDefault(); setPage(1); setSearch(input.trim()) }}>
        <label className={sms.field}>Find a patient<input type="search" value={input} maxLength={120} placeholder="Search by name or email" onChange={(event) => setInput(event.target.value)} /></label>
        <button className={actions.secondary} type="submit"><Search size={17} aria-hidden="true" /> Search</button>
      </form>
      {search !== undefined && <Feedback loading={patients.isPending} error={patients.error} subject="patients" retry={() => void patients.refetch()} />}
      {patients.data && (patients.data.items.length ? <ul className={sms.results}>
        {patients.data.items.map((item) => <li key={item.id}><button type="button" onClick={() => { send.reset(); setPatient(item) }}>
          <InitialsAvatar name={item.fullName} /><span><strong>{item.fullName}</strong><small>{item.email || 'No email on file'}</small></span>
        </button></li>)}
      </ul> : <p>No patients match your search.</p>)}
      {!!patients.data && patients.data.total > rowsPerPage && <Pagination page={page} total={patients.data.total} onPage={setPage} />}
    </>}
    {patient && <>
      <div className={sms.recipient}><InitialsAvatar name={patient.fullName} /><strong>{patient.fullName}</strong>
        <button className={actions.secondary} type="button" disabled={send.isPending} onClick={() => { setPatient(undefined); send.reset() }}>Change patient</button>
      </div>
      <Feedback loading={preview.isPending} error={preview.error} subject="SMS eligibility" retry={() => void preview.refetch()} />
      {preview.data && <>
        <ul className={sms.eligibility}>
          <li data-eligible={preview.data.verified}>{preview.data.verified ? 'SMS phone verified' : 'SMS phone unverified for this provider'}</li>
          <li data-eligible={preview.data.consent}>{preview.data.consent ? 'Account SMS consent on file' : 'No active account SMS consent'}</li>
        </ul>
        {!send.isSuccess && previewIssue(preview.data) && <p className={sms.muted}>{previewIssue(preview.data)}</p>}
        {preview.data.message && <div className={sms.preview}><h3>Approved message preview</h3><p>{preview.data.message}</p></div>}
        <button ref={review} className={actions.primary} type="button" disabled={!preview.data.eligible || send.isPending || send.isSuccess}
          onClick={() => { send.reset(); setConfirm(true) }}>Review and confirm</button>
      </>}
      {send.isSuccess && <p ref={queued} tabIndex={-1} role="status" className={sms.success}>Account notice queued.</p>}
      {confirm && <dialog ref={dialog} className={sms.dialog} aria-labelledby="confirm-sms-title" onCancel={(event) => {
        event.preventDefault()
        if (!send.isPending) setConfirm(false)
      }}>
        <h2 id="confirm-sms-title">Confirm Account Notice</h2>
        <p>Queue this approved SMS for <strong>{patient.fullName}</strong>?</p>
        {preview.data?.provider === 'mock' && <p className={sms.muted}>Mock provider · no real SMS is sent.</p>}
        <p className={sms.preview}>{preview.data?.message}</p>
        {send.isError && <p role="alert" className={sms.error}>{authErrorMessage(send.error, 'Could not queue this notice.')}</p>}
        <div className={sms.actions}>
          <button ref={cancel} className={actions.secondary} type="button" disabled={send.isPending} onClick={() => setConfirm(false)}>Cancel</button>
          <button className={actions.primary} type="button" disabled={send.isPending || !preview.data?.eligible}
            onClick={() => send.mutate(patient.id)}>{send.isPending ? 'Queuing…' : 'Confirm and queue'}</button>
        </div>
      </dialog>}
    </>}
  </section>
}

export function SmsManagement() {
  const local = useMessagingPreview()
  const { user } = useAuth()
  const userId = user?.id ?? ''
  const [tab, setTab] = useState<typeof tabs[number]['id']>('history')
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('')
  const [eventType, setEventType] = useState('')
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const client = useQueryClient()
  const settings = useQuery({ queryKey: ['sms', userId, 'settings'], enabled: !!userId && tab === 'settings',
    queryFn: ({ signal }) => getSmsSettings(userId, signal) })
  const query = useQuery({
    queryKey: ['sms', userId, 'admin', page, status, eventType, search], enabled: !!userId, refetchInterval: 15_000,
    queryFn: ({ signal }) => getSmsAdmin(userId, { page, status: status || undefined, event: eventType || undefined, search: search || undefined }, signal),
  })
  const retry = useMutation({
    mutationFn: (id: string) => retrySms(userId, id),
    onSuccess: () => client.invalidateQueries({ queryKey: ['sms', userId, 'admin'] }),
  })
  const data = query.data
  const provider = data?.provider
  const activeFilters = Boolean(status || eventType || search)

  return <div className={`${sms.page} ${sms.stack}`}>
    <header className={history.header}>
      <div><h1>SMS Notifications</h1><p>Review deliveries, manage clinic SMS preferences, and queue approved account notices.</p></div>
    </header>
    {provider && <div className={sms.provider} data-mode={provider} role="status">
      {provider === 'mock' ? <FlaskConical size={18} aria-hidden="true" /> : <AlertCircle size={18} aria-hidden="true" />}
      {provider === 'mock' ? 'Mock provider · no real SMS is sent.' : provider === 'disabled' ? 'SMS delivery is disabled.' : 'Twilio provider enabled.'}
    </div>}
    <div className={`${filters.filters} ${sms.tabs}`} role="group" aria-label="SMS sections">
      {tabs.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-pressed={id === tab} onClick={() => setTab(id)}>
        <Icon size={16} aria-hidden="true" /> {label}
      </button>)}
    </div>

    <div className={sms.stack} hidden={tab !== 'history'}>
      <WorkspaceMetrics label="SMS totals" items={[
        { label: 'Submitted', value: data?.stats.submitted, icon: Send },
        { label: 'Delivered', value: data?.stats.delivered, icon: CheckCircle2, category: 'confirmed' },
        { label: 'Failed', value: data?.stats.failed, icon: AlertCircle, category: 'cancelled' },
        { label: 'Pending', value: data?.stats.pending, icon: Clock3, category: 'pending' },
      ]} />
      <section className={sms.card}>
        <h2>Delivery History</h2>
        <div className={sms.historyFilters}>
          <form className={sms.searchForm} onSubmit={(event) => { event.preventDefault(); setPage(1); setSearch(input.trim()) }}>
            <label className={sms.field}>Phone ending<input value={input} onChange={(event) => setInput(event.target.value)} inputMode="numeric"
              pattern="[0-9]{1,4}" maxLength={4} placeholder="Last 4 digits" /></label>
            <button className={actions.secondary} type="submit"><Search size={17} aria-hidden="true" /> Search</button>
          </form>
          <label className={sms.field}>Status<select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1) }}>
            <option value="">All statuses</option>{smsStatuses.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}
          </select></label>
          <label className={sms.field}>Notification<select value={eventType} onChange={(event) => { setEventType(event.target.value); setPage(1) }}>
            <option value="">All notifications</option>{smsEvents.filter(value => !local || !value.startsWith('ORDER_')).map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}
          </select></label>
          {activeFilters && <button className={actions.secondary} type="button" onClick={() => { setStatus(''); setEventType(''); setInput(''); setSearch(''); setPage(1) }}>Clear filters</button>}
        </div>
        <Feedback loading={query.isPending} error={query.error} subject="deliveries" retry={() => void query.refetch()} />
        {retry.isSuccess && <p role="status" className={sms.success}>Delivery queued for retry.</p>}
        {retry.isError && <p role="alert" className={sms.error}>{authErrorMessage(retry.error, 'Could not retry this delivery.')}</p>}
        {data && (data.items.length ? <ul className={sms.deliveries}>
          {data.items.map((item) => <li key={item.id} className={sms.delivery}>
            <div><h3>{statusLabel(item.event)}</h3><p className={sms.muted}>Phone ending in {item.phoneSuffix}</p></div>
            <dl><div><dt>Created</dt><dd>{displayReceived(item.createdAt)}</dd></div>
              {item.deliveredAt && <div><dt>Delivered</dt><dd>{displayReceived(item.deliveredAt)}</dd></div>}</dl>
            <div className={sms.deliveryStatus}><StatusBadge status={item.status} />{item.failure && <small>{statusLabel(item.failure)}</small>}
              {item.status === 'FAILED' && item.failure === 'RATE_LIMIT' && item.attempts < 5 &&
                <button className={actions.secondary} type="button" disabled={retry.isPending || provider === 'disabled'} onClick={() => retry.mutate(item.id)}>
                  <RotateCcw size={15} aria-hidden="true" />{retry.isPending && retry.variables === item.id ? 'Queuing…' : 'Retry'}
                </button>}
            </div>
          </li>)}
        </ul> : <div className={sms.empty}><History size={24} aria-hidden="true" /><h3>{activeFilters ? 'No matching deliveries' : 'No SMS deliveries yet'}</h3>
          <p>{activeFilters ? 'Clear or adjust the filters to see more results.' : 'Queued and sent notifications will appear here.'}</p></div>)}
        {data && data.total > rowsPerPage && <Pagination page={page} total={data.total} onPage={setPage} />}
      </section>
    </div>
    <div className={sms.stack} hidden={tab !== 'settings'}>
      {tab === 'settings' && <Feedback loading={settings.isPending} error={settings.error} subject="SMS settings" retry={() => void settings.refetch()} />}
      {settings.data && <SettingsEditor key={userId} userId={userId} initial={settings.data} />}
    </div>
    {tab === 'send' && <SendNotification key={userId} userId={userId} />}
  </div>
}
