import { retryClinicalRead } from '../../services/api/clinical'
import { useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { PatientPhotoGallery } from '../../components/PatientPhotoGallery'
import { useAuth } from '../../context/AuthContext'
import { getPatientPhotos } from '../../services/api/photos'
import { PatientPhotoSubmissions } from './PhotoSubmissions'
import { AdminFeedback } from '../admin/AdminUi'
import history from '../../components/VisitHistory.module.scss'

export function MyPatientPhotos() {
  const { user } = useAuth()
  const [parameters] = useSearchParams()
  const record = parameters.get('record')
  const query = useQuery({
    queryKey: ['account', user?.id, 'photos'],
    queryFn: ({ signal }) => getPatientPhotos(signal),
    retry: retryClinicalRead,
    refetchOnMount: 'always',
    // Publication occurs in a separate staff session. Refresh only the visible timeline.
    enabled: !!user,
    refetchInterval: ({ state }) => state.status === 'success' ? 15_000 : false,
    refetchIntervalInBackground: false,
  })

  return (
    <section className={history.stack}>
      <header className={history.header}>
        <div><h1>Skin Progress Timeline</h1>
          <p>View the photos your clinic has shared and compare changes over time.</p></div>
      </header>
        <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
        {query.data && record && !query.data.some(({ id }) => id === record) && <p>The requested photo is unavailable in your account.</p>}
        {user && query.isSuccess && <PatientPhotoSubmissions key={user.id} userId={user.id} />}
        {query.isSuccess && <PatientPhotoGallery key={record} photos={query.data} initialPhoto={query.data.find(({ id }) => id === record)} />}
    </section>
  )
}
