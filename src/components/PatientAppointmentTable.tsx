import { displayTime, StatusBadge } from '../pages/admin/AdminUi'
import styles from '../pages/admin/AdminPages.module.scss'
import type { PatientAppointmentPage } from '../types/patients'

export function PatientAppointmentTable({ data, emptyMessage }: { data: PatientAppointmentPage; emptyMessage: string }) {
  if (!data.items.length) return <p>{emptyMessage}</p>

  return (
    <>
      <p className={styles.muted}>Clinic time · {data.timeZone}</p>
      <div className={styles.tableWrap} role="region" aria-label="Patient appointments" tabIndex={0}>
        <table className={styles.patientTable}>
          <thead><tr><th scope="col">Treatment</th><th scope="col">Date and time</th><th scope="col">Status</th></tr></thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.id}>
                <th scope="row">{item.treatment.name}</th>
                <td>{displayTime(item.startsAt, data.timeZone, true)}<br />Ends {displayTime(item.endsAt, data.timeZone)}</td>
                <td><StatusBadge status={item.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
