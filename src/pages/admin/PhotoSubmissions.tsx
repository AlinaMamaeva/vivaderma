import { useMessagingPreview, usePhotoPreview } from '../../context/ReleaseContext'
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router'
import { CheckCircle2, Inbox } from 'lucide-react'
import { ConfirmPhotoAction, PhotoSubmissionCards } from '../../components/PhotoSubmissionCards'
import { getPhotoSubmissions, updatePhotoSubmission } from '../../services/api/photos'
import { authErrorMessage } from '../../services/api/auth'
import { AdminFeedback } from './AdminUi'
import actions from './AdminWorkspace.module.scss'
import history from '../../components/VisitHistory.module.scss'
import styles from '../../components/PatientPhotos.module.scss'

export function AdminPhotoSubmissions({ patientId }: { patientId: string }) {
  const communications = useMessagingPreview()
  const photos = usePhotoPreview()
  const [approval, setApproval] = useState<string>()
  const section = useRef<HTMLElement>(null)
  const { hash } = useLocation()
  const client = useQueryClient()
  const key = ['admin', 'patient', patientId, 'photo-submissions']
  const query = useQuery({
    queryKey: key, queryFn: ({ signal }) => getPhotoSubmissions(signal, patientId), refetchInterval: 15_000,
  })
  const update = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'review' | 'add-to-timeline' }) => updatePhotoSubmission(patientId, id, action),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: key }),
        client.invalidateQueries({ queryKey: ['admin', 'patient', patientId, 'photos'] }),
      ])
      section.current?.focus({ preventScroll: true })
    },
  })

  useEffect(() => {
    if (hash === '#patient-submitted-photos') section.current?.scrollIntoView()
  }, [hash])

  return <section ref={section} id="patient-submitted-photos" tabIndex={-1} className={history.formCard} aria-labelledby="submitted-photos-heading">
    <h3 id="submitted-photos-heading" className={history.formHeading}><Inbox size={20} aria-hidden="true" /> Patient Submitted Photos</h3>
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {query.data?.length === 0 && <p className={history.muted}>Photos this patient sends to the clinic will appear here for review.</p>}
    {update.isError && <p className={styles.error} role="alert">{authErrorMessage(update.error, 'Could not update this submission.')}</p>}
    {update.isSuccess && <p className={styles.success} role="status"><CheckCircle2 size={18} aria-hidden="true" />
      {update.variables.action === 'review' ? 'Photo marked as reviewed.' : 'Photo added to the private timeline.'}</p>}
    {query.data && <PhotoSubmissionCards items={query.data} patientId={patientId} controls={(photo) => <>
      {photo.status === 'PENDING_REVIEW' && <button type="button" className={actions.primary} disabled={update.isPending}
        onClick={() => update.mutate({ id: photo.id, action: 'review' })}>Mark Reviewed</button>}
      {photo.status === 'REVIEWED' && <button type="button" className={actions.primary} disabled={update.isPending}
        onClick={() => setApproval(photo.id)}>Add to Timeline</button>}
      {(!photos || communications) && <Link className={styles.messageLink} to={`/admin/patients/${patientId}/messages`}>Reply in Messages</Link>}
    </>} />}
    {approval && <ConfirmPhotoAction title="Add Photo to Timeline?"
      message="This will publish the approved photo to this patient’s private progress timeline. Submission comments stay in the review history."
      label="Add to Timeline" cancel={() => setApproval(undefined)} confirm={() => {
        setApproval(undefined)
        update.mutate({ id: approval, action: 'add-to-timeline' })
      }} />}
  </section>
}
