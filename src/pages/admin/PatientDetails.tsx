import { useMessagingPreview, usePhotoPreview, useClinicalPreview } from '../../context/ReleaseContext'
import { PatientInvitations } from './PatientInvitations'
import { lazy, Suspense, useId, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, NavLink, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { PatientAppointmentTable } from '../../components/PatientAppointmentTable'
import { PatientProfileForm } from '../../components/PatientProfileForm'
import { createAdminPatient, getAdminPatient, getAdminPatientAppointments, getAdminPatientOverview, updateAdminPatient } from '../../services/api/patients'
import { useAuth } from '../../context/AuthContext'
import { getMessagingPatient, messagesKey } from '../../services/api/messaging'
import { AdminFeedback, displayReceived, displayTime, Pagination, rowsPerPage, StatusBadge } from './AdminUi'
import { AdminSkincarePlans, AdminTreatmentHistory } from './ClinicalSections'
import { ArrowLeft, ArrowRight, MessageCircle, Pencil, X } from 'lucide-react'
import type { PatientProfile } from '../../types/patients'
import { useModalDialog } from '../../hooks/useModalDialog'
import { InitialsAvatar, PatientAccountBadge } from './AdminWorkspace'
import shared from './AdminWorkspace.module.scss'
import styles from './AdminPages.module.scss'
import workspace from './Patients.module.scss'

const AdminPatientPhotos = lazy(() => import('./PatientPhotos').then(({ AdminPatientPhotos }) => ({ default: AdminPatientPhotos })))

const PatientRoutineProgress = lazy(() => import('./PatientRoutineProgress').then(({ PatientRoutineProgress }) => ({ default: PatientRoutineProgress })))

const sections = [
  { path: '', label: 'Overview' },
  { path: 'appointments', label: 'Appointments' },
  { path: 'treatment-history', label: 'Skincare History' },
  { path: 'skincare-plan', label: 'Skincare Plans' },
  { path: 'photos', label: 'Before / After' },
  { path: 'routine-progress', label: 'Routine Progress' },
  { path: 'messages', label: 'Messages' },
  { path: 'account-linking', label: 'Account Linking' },
]

export function CreatePatient() {
  const navigate = useNavigate()
  const client = useQueryClient()

  return (
    <>
      <p><Link to="/admin/patients">Back to clients</Link></p>
      <h1 className={styles.heading}>Create Client</h1>
      <section className={`${styles.card} ${workspace.createCard}`}>
        <PatientProfileForm editableEmail onSave={async (input) => {
          const profile = await createAdminPatient(input)
          void client.invalidateQueries({ queryKey: ['admin', 'patients'] })
          navigate(`/admin/patients/${profile.id}`, { replace: true, state: { created: true } })
        }} />
      </section>
    </>
  )
}

function LinkedAppointments({ id }: { id: string }) {
  const [page, setPage] = useState(1)
  const query = useQuery({
    queryKey: ['admin', 'patient', id, 'appointments', page],
    queryFn: ({ signal }) => getAdminPatientAppointments(id, { page, limit: rowsPerPage }, signal),
  })
  return (
    <>
      <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
      {query.data && (
        <>
          <PatientAppointmentTable data={query.data} emptyMessage="No appointments are linked to this profile." />
          <Pagination page={page} total={query.data.total} onPage={setPage} />
        </>
      )}
    </>
  )
}

function MessagePatient({ patientId, overview = false }: { patientId: string; overview?: boolean }) {
  const { user } = useAuth()
  const status = useQuery({
    queryKey: [...messagesKey, user?.id, 'patient', patientId],
    queryFn: ({ signal }) => getMessagingPatient(user!.id, patientId, signal), enabled: !!user,
  })
  const patient = status.data
  if (!patient) return <AdminFeedback loading={status.isPending} error={status.error} retry={() => void status.refetch()} />
  const path = patient.conversationId ? `/admin/patient-messages/${patient.conversationId}` : `/admin/patient-messages?patient=${patientId}`
  const action = patient.hasAccount && (patient.eligible || user?.staffRole === 'OWNER') && <Link className={workspace.messageButton} to={path}>
    {patient.eligible ? (overview ? 'Message Client' : 'Open conversation') : 'Verify messaging account'}<ArrowRight size={16} aria-hidden="true" />
  </Link>
  const unavailable = !patient.eligible && <p>Messaging is unavailable until {patient.hasAccount ? 'the linked account is securely verified' : 'a client account is securely linked and verified'}.</p>
  if (overview) return <div className={workspace.summaryCommunication}>{unavailable}{action}</div>
  return <section className={workspace.communicationCard} aria-label="Private client communication">
    <span className={workspace.communicationIcon}><MessageCircle size={26} strokeWidth={1.65} aria-hidden="true" /></span>
    <div className={workspace.communicationContent}>
      <h3>Private conversation</h3>
      {patient.eligible ? <p>Open this client’s private messaging workspace.</p> : unavailable}
      {action}
    </div>
  </section>
}

function EditProfile({ profile, onClose }: { profile: PatientProfile; onClose: () => void }) {
  const client = useQueryClient()
  const titleId = useId()
  const title = useRef<HTMLHeadingElement>(null)
  const dialog = useModalDialog(true, title)
  return <dialog ref={dialog} className={shared.drawer} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose() }}>
    <section className={shared.drawerPanel}>
      <header className={shared.drawerHeader}>
        <h2 ref={title} tabIndex={-1} id={titleId}>Edit Profile</h2>
        <button type="button" onClick={onClose} className={shared.iconButton} aria-label="Close edit profile"><X size={20} aria-hidden="true" /></button>
      </header>
      <PatientProfileForm profile={profile} editableEmail={!profile.hasAccount} onSave={async (input) => {
        const updated = await updateAdminPatient(profile.id, input)
        client.setQueryData(['admin', 'patient', profile.id], updated)
        await Promise.all([
          client.invalidateQueries({ queryKey: ['admin', 'patients'] }),
          client.invalidateQueries({ queryKey: messagesKey }),
        ])
      }} />
    </section>
  </dialog>
}

function PatientOverview({ profile, base }: { profile: PatientProfile; base: string }) {
  const communications = useMessagingPreview()
  const clinical = useClinicalPreview()
  const query = useQuery({ queryKey: ['admin', 'patient', profile.id, 'overview'],
    queryFn: ({ signal }) => getAdminPatientOverview(profile.id, signal),
  })
  return <>
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    <div className={workspace.overviewGrid}>
      <section className={workspace.summaryCard}>
        <h3>Profile information</h3>
        <dl>
          <div><dt>Email address</dt><dd>{profile.email || 'Not provided'}</dd></div>
          <div><dt>Phone number</dt><dd>{profile.phone || 'Not provided'}</dd></div>
          <div><dt>Account status</dt><dd><PatientAccountBadge registered={profile.hasAccount} /></dd></div>
          <div><dt>Profile created</dt><dd>{displayReceived(profile.createdAt)}</dd></div>
          <div><dt>Last updated</dt><dd>{displayReceived(profile.updatedAt)}</dd></div>
        </dl>
        {(!clinical || communications) && <MessagePatient patientId={profile.id} overview />}
      </section>
      <section className={workspace.summaryCard}>
        <h3>Upcoming appointments</h3>
        {query.data && (query.data.appointments.length ? <ul>{query.data.appointments.map((item) => <li key={item.id}>
          <strong>{item.treatmentName}</strong><span>{displayTime(item.startsAt, query.data.timeZone, true)}</span>
          <StatusBadge status={item.status} />
        </li>)}</ul> : <p>No upcoming appointments.</p>)}
        <Link className={workspace.summaryLink} to={base + '/appointments'}>View appointments<ArrowRight size={15} aria-hidden="true" /></Link>
      </section>
      <section className={workspace.summaryCard}>
        <h3>Active skincare plan</h3>
        {query.data && (query.data.activePlan ? <>
          <strong>{query.data.activePlan.title}</strong>
          {query.data.activePlan.publishedAt && <p>Published {displayReceived(query.data.activePlan.publishedAt)}</p>}
        </> : <p>No active skincare plan.</p>)}
        <Link className={workspace.summaryLink} to={base + '/skincare-plan'}>View skincare plans<ArrowRight size={15} aria-hidden="true" /></Link>
      </section>
    </div>
  </>
}

export function AdminPatientDetails() {
  const owner = useAuth().user?.staffRole === 'OWNER'
  const clinical = useClinicalPreview()
  const communications = useMessagingPreview()
  const photos = usePhotoPreview()
  const available = sections.filter(item => (owner || item.path !== 'account-linking') &&
    (!clinical || ((communications || item.path !== 'messages') && (photos || item.path !== 'photos'))))
  const navigateSection = useNavigate()
  const { id = '', section = '' } = useParams()
  const { state } = useLocation()
  const [params, setParams] = useSearchParams()
  const base = `/admin/patients/${id}`
  const active = available.find(({ path }) => path === section)
  const query = useQuery({
    queryKey: ['admin', 'patient', id],
    queryFn: ({ signal }) => getAdminPatient(id, signal),
    enabled: Boolean(active && id),
  })

  function setEditing(open: boolean) {
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      if (open) next.set('edit', '1')
      else next.delete('edit')
      return next
    }, { replace: true, preventScrollReset: true })
  }

  if (!active) return <Navigate to={base} replace />

  const profile = query.data
  return <div className={shared.page}>
    <Link className={workspace.backLink} to="/admin/patients"><ArrowLeft size={16} aria-hidden="true" />Back to clients</Link>
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {profile && state?.created && <p role="status">Client profile created.</p>}
    {profile && <>
      <header className={workspace.profileHeader}>
        <div className={workspace.profileIdentity}>
          <span className={workspace.profileAvatar}><InitialsAvatar name={profile.fullName ?? ''} /></span>
          <div>
            <h1>{profile.fullName ?? 'Client Details'}</h1>
            <address>
              {profile.email && <a href={`mailto:${profile.email}`}>{profile.email}</a>}
              {profile.phone && <a href={`tel:${profile.phone}`}>{profile.phone}</a>}
            </address>
            <PatientAccountBadge registered={profile.hasAccount} />
          </div>
        </div>
        {owner && <button type="button" className={shared.secondary} onClick={() => setEditing(true)}><Pencil size={15} aria-hidden="true" /> Edit Profile</button>}
      </header>
      <section className={`${shared.card} ${workspace.detailBody}`}>
        <label className={workspace.sectionPicker}>Section
          <select value={section} onChange={({ target }) => navigateSection(target.value ? `${base}/${target.value}` : base)}>
            {available.map(({ label, path }) => <option key={path} value={path}>{label}</option>)}
          </select>
        </label>
        <nav className={`${workspace.profileTabs} ${shared.tabs}`} aria-label="Client sections">
          {available.map(({ label, path }) => <NavLink key={label} to={path ? `${base}/${path}` : base} end>{label}</NavLink>)}
        </nav>
        <div className={workspace.detailSection}>
          {section !== 'treatment-history' && section !== 'skincare-plan' && section !== 'photos' && <h2>{active.label}</h2>}
          {section === '' ? <PatientOverview profile={profile} base={base} />
            : section === 'appointments' ? <LinkedAppointments key={id} id={id} />
              : section === 'treatment-history' ? <AdminTreatmentHistory key={id} patientId={id} />
                : section === 'skincare-plan' ? <AdminSkincarePlans key={id} patientId={id} />
                  : section === 'routine-progress' ? <Suspense fallback={<p role="status">Loading progress…</p>}><PatientRoutineProgress key={id} patientId={id} /></Suspense>
                    : section === 'photos' ? <Suspense fallback={<p role="status">Loading photos…</p>}><AdminPatientPhotos key={id} patientId={id} /></Suspense>
                      : section === 'account-linking' ? <PatientInvitations key={id} patientId={id} />
                        : <MessagePatient patientId={id} />}
        </div>
      </section>
      {owner && params.get('edit') === '1' && <EditProfile key={id} profile={profile} onClose={() => setEditing(false)} />}
    </>}
  </div>
}
