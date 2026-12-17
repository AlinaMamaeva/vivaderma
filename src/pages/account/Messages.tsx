import { useMutation, useQuery } from '@tanstack/react-query'
import { ConversationThread, messageDate, MessagingNotice } from '../../components/ConversationThread'
import { useAuth } from '../../context/AuthContext'
import { getOwnMessaging, issueMessagingCode, messagesKey, type MessagingIdentity } from '../../services/api/messaging'
import { AdminFeedback, UpdateFeedback } from '../admin/AdminUi'
import history from '../../components/VisitHistory.module.scss'
import styles from '../../components/PatientMessaging.module.scss'
import actions from '../admin/AdminWorkspace.module.scss'

function MessagingAccount({ user }: { user: MessagingIdentity }) {
  const query = useQuery({
    queryKey: [...messagesKey, user.id, 'own'], queryFn: ({ signal }) => getOwnMessaging(user.id, signal),
    refetchInterval: 15_000, refetchIntervalInBackground: false,
  })
  const code = useMutation({ mutationFn: () => issueMessagingCode(user.id) })

  return <section className={history.stack} aria-label="Private messages">
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {query.data?.conversationId ? <ConversationThread actor={user} id={query.data.conversationId} key={query.data.conversationId} />
      : <MessagingNotice />}
    {query.data?.eligible && !query.data.conversationId && <div className={history.empty}>
      <h3>No conversation yet</h3><p>The clinic has not started a conversation with you yet.</p>
    </div>}
    {query.data && !query.data.eligible && <div className={history.formCard}>
      <h2>Verify your account for messaging</h2>
      <p>Ask an administrator to verify your identity in person. Show them the code from this page while signed in.</p>
      <button className={actions.secondary} type="button" disabled={code.isPending} onClick={() => code.mutate()}>{code.isPending ? 'Generating…' : 'Generate verification code'}</button>
      {code.data && <p role="status"><strong>{code.data.code}</strong> · Expires {messageDate(code.data.expiresAt)}. Share it only with the clinic administrator verifying you.</p>}
      <UpdateFeedback pending={false} success={false} error={code.error} />
    </div>}
  </section>
}

export function MyMessages() {
  const { user } = useAuth()
  return <div className={styles.page}>
    <header className={history.header}><div><h1>Messages</h1><p>Message your care team privately.</p></div></header>
    {user && <MessagingAccount key={user.id} user={user} />}
  </div>
}
