import { useEffect, useState } from 'react'
import { ArrowLeft, MessageCircle, Plus, Search, ShieldCheck } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ConversationThread, messageDate, MessagingNotice } from '../../components/ConversationThread'
import messaging from '../../components/PatientMessaging.module.scss'
import { useAuth } from '../../context/AuthContext'
import { getConversations, getMessagingPatient, getMessagingPatients, messagesKey, startConversation, verifyMessagingAccount, type MessagingIdentity } from '../../services/api/messaging'
import { InitialsAvatar } from './AdminWorkspace'
import actions from './AdminWorkspace.module.scss'
import history from '../../components/VisitHistory.module.scss'
import { AdminFeedback, rowsPerPage, UpdateFeedback } from './AdminUi'
import styles from './AdminPages.module.scss'

const inbox = '/admin/patient-messages'
export const messagingUnavailable = 'Messaging is unavailable until the linked account is verified.'

function PatientMessagingSetup({ patientId, actor }: { patientId: string; actor: MessagingIdentity }) {
  const owner = useAuth().user?.staffRole === 'OWNER'
  const client = useQueryClient()
  const navigate = useNavigate()
  const query = useQuery({
    queryKey: [...messagesKey, actor.id, 'patient', patientId],
    queryFn: ({ signal }) => getMessagingPatient(actor.id, patientId, signal),
  })
  const verify = useMutation({
    mutationFn: (code: string) => verifyMessagingAccount(actor.id, patientId, code),
    onSuccess: () => client.invalidateQueries({ queryKey: [...messagesKey, actor.id] }),
  })
  const start = useMutation({
    mutationFn: () => startConversation(actor.id, patientId), onSuccess: ({ id }) => {
      void client.invalidateQueries({ queryKey: [...messagesKey, actor.id] })
      navigate(`${inbox}/${id}`)
    },
  })
  const patient = query.data

  return <>
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {patient && <>
      <h2>{patient.fullName}</h2>
      <Link className={messaging.profileLink} to={`/admin/patients/${patientId}`}>View Patient Profile</Link>
      {!patient.eligible && <p>{patient.hasAccount ? messagingUnavailable : 'Messaging is unavailable until a patient account is securely linked and verified.'}</p>}
      {owner && patient.hasAccount && !patient.eligible && <form className={history.visitForm} onSubmit={(event) => {
        event.preventDefault()
        if (!verify.isPending) verify.mutate(String(new FormData(event.currentTarget).get('code')))
      }}>
        <p>Confirm this patient’s identity in person. Ask them to open Messages in their signed-in account and show you the verification code.</p>
        <div className={styles.filters}>
          <label>Patient’s verification code<input name="code" inputMode="numeric" autoComplete="off" required pattern="[0-9]{8}" maxLength={8} /></label>
          <button className={actions.primary} type="submit" disabled={verify.isPending}>{verify.isPending ? 'Verifying…' : 'Verify for messaging'}</button>
        </div>
        <UpdateFeedback pending={false} error={verify.error} success={false} />
      </form>}
      {verify.isSuccess && <p role="status">Patient account verified for messaging.</p>}
      {patient.eligible && (patient.conversationId
        ? <Link className={messaging.profileLink} to={`${inbox}/${patient.conversationId}`}>Open conversation</Link>
        : <button className={actions.primary} type="button" disabled={start.isPending} onClick={() => start.mutate()}>{start.isPending ? 'Opening…' : 'Start conversation'}</button>)}
      <UpdateFeedback pending={false} error={start.error} success={false} />
    </>}
  </>
}

function InboxList({ actor, selected, patientId, findingPatient }: {
  actor: MessagingIdentity; selected?: string; patientId: string | null; findingPatient: boolean
}) {
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [params] = useSearchParams()
  const [unread, setUnread] = useState(params.get('unread') === 'true')
  const [page, setPage] = useState(1)
  const conversations = useQuery({
    queryKey: [...messagesKey, actor.id, 'list', page, search, unread],
    queryFn: ({ signal }) => getConversations(actor.id, page, search, signal, unread),
    enabled: !findingPatient, refetchInterval: 15_000, refetchIntervalInBackground: false,
  })
  const patients = useQuery({
    queryKey: [...messagesKey, actor.id, 'patients', page, search],
    queryFn: ({ signal }) => getMessagingPatients(actor.id, page, search, signal), enabled: findingPatient,
  })
  const query = findingPatient ? patients : conversations
  const pages = Math.max(1, Math.ceil((query.data?.total ?? 0) / rowsPerPage))
  const currentPage = Math.min(page, pages)

  useEffect(() => {
    if (query.isSuccess && page > pages) setPage(pages)
  }, [query.isSuccess, page, pages])

  function filterOnlyUnread(value: boolean) {
    setUnread(value)
    setPage(1)
  }

  return <section className={messaging.inbox} aria-label={findingPatient ? 'Find a patient' : 'Messaging inbox'}>
    <header>
      <h2>{findingPatient ? 'Find a Patient' : 'Inbox'}</h2>
      {findingPatient ? <Link className={messaging.profileLink} to={inbox}><ArrowLeft size={16} aria-hidden="true" /> Inbox</Link>
        : <Link className={messaging.primaryLink} to={`${inbox}?compose=1`}><Plus size={16} aria-hidden="true" /> New Conversation</Link>}
    </header>
    <form className={messaging.search} role="search" onSubmit={(event) => {
      event.preventDefault()
      setPage(1)
      setSearch(input.trim())
    }}>
      <label className={messaging.visuallyHidden} htmlFor="patient-inbox-search">Search by patient name</label>
      <input id="patient-inbox-search" type="search" maxLength={120} value={input} onChange={(event) => {
        setInput(event.target.value)
        if (!event.target.value) { setSearch(''); setPage(1) }
      }} placeholder="Search patient names" />
      <button className={actions.secondary} type="submit" aria-label="Search"><Search size={16} aria-hidden="true" /></button>
    </form>
    {!findingPatient && <div className={messaging.listControls} role="group" aria-label="Conversation filters">
      <button type="button" aria-pressed={!unread} onClick={() => filterOnlyUnread(false)}>All</button>
      <button type="button" aria-pressed={unread} onClick={() => filterOnlyUnread(true)}>Unread</button>
    </div>}
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {query.data?.items.length === 0 && <p className={messaging.inboxEmpty}>
      {findingPatient ? 'No patients match your search.' : unread ? 'No unread conversations.' : search ? 'No conversations match your search.' : 'No private conversations yet.'}
    </p>}
    {!findingPatient && !!conversations.data?.items.length && <ul className={messaging.inboxList}>{conversations.data.items.map((item) => <li key={item.id}>
      <Link className={messaging.inboxItem} to={`${inbox}/${item.id}`} aria-current={selected === item.id ? 'page' : undefined}>
        <InitialsAvatar name={item.patient.fullName} className={messaging.avatar} />
        <span className={messaging.inboxSummary}>
          <strong>{item.patient.fullName}</strong>
          <small>{item.latest?.senderRole === 'PATIENT' ? 'Private message from patient'
            : item.latest ? 'Private message from care team' : item.unread ? 'Unread private message' : 'Private conversation'}</small>
          <time dateTime={item.latest?.createdAt ?? item.updatedAt}>{messageDate(item.latest?.createdAt ?? item.updatedAt)}</time>
        </span>
        {item.unread > 0 && <span className={messaging.unread} aria-label={`${item.unread} unread`}>{item.unread}</span>}
      </Link>
    </li>)}</ul>}
    {findingPatient && !!patients.data?.items.length && <ul className={messaging.inboxList}>{patients.data.items.map((item) => <li key={item.id}>
      <Link className={messaging.inboxItem} to={item.conversationId ? `${inbox}/${item.conversationId}` : `${inbox}?patient=${item.id}`}
        aria-current={patientId === item.id ? 'page' : undefined}>
        <InitialsAvatar name={item.fullName} className={messaging.avatar} />
        <span className={messaging.inboxSummary}>
          <strong>{item.fullName}</strong>
          <small>{item.eligible ? 'Verified for messaging' : item.hasAccount ? 'Verification required' : 'Secure account linking required'}</small>
        </span>
        {item.eligible && <ShieldCheck className={messaging.verified} size={17} aria-hidden="true" />}
      </Link>
    </li>)}</ul>}
    {pages > 1 && <nav className={messaging.pagination} aria-label="Inbox pages">
      <button className={actions.secondary} type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Previous</button>
      <span>{currentPage} / {pages}</span>
      <button className={actions.secondary} type="button" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}>Next</button>
    </nav>}
  </section>
}

export function AdminPatientMessages() {
  const { user } = useAuth()
  const [parameters] = useSearchParams()
  const { conversationId } = useParams()
  const patient = parameters.get('patient')
  const findingPatient = Boolean(patient || parameters.has('compose'))
  if (!user) return null
  return <div className={messaging.page}>
    <header className={history.header}><div><h1>Patient Messages</h1><p>Manage private conversations with your patients.</p></div></header>
    <div className={messaging.panelGrid} data-has-detail={Boolean(conversationId || patient)}>
      <InboxList key={`${user.id}-${findingPatient}`} actor={user} selected={conversationId} patientId={patient} findingPatient={findingPatient} />
      <div className={messaging.detail}>
        <Link className={`${messaging.profileLink} ${messaging.back}`} to={findingPatient ? `${inbox}?compose=1` : inbox}>
          <ArrowLeft size={16} aria-hidden="true" /> {findingPatient ? 'Find a Patient' : 'Back to Inbox'}
        </Link>
        {conversationId ? <ConversationThread key={user.id + conversationId} actor={user} id={conversationId} />
          : <section className={`${history.formCard} ${messaging.setup}`}>
            {patient ? <PatientMessagingSetup key={patient} patientId={patient} actor={user} /> : <>
              <span className={history.icon}><MessageCircle size={21} aria-hidden="true" /></span>
              <h2>{findingPatient ? 'Choose a Patient' : 'Private Conversations'}</h2>
              <p>{findingPatient ? 'Select a patient to open messaging or check their verification.' : 'Select a conversation to read and reply.'}</p>
              <MessagingNotice />
            </>}
          </section>}
      </div>
    </div>
  </div>
}
