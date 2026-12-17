import { useId, useRef, type RefObject } from 'react'
import { X } from 'lucide-react'
import { Link } from 'react-router'
import { useModalDialog } from '../hooks/useModalDialog'
import type { AppointmentResponse } from '../types/api'
import modalStyles from './ContactModal.module.scss'
import styles from './AppointmentSuccessModal.module.scss'

type Props = {
  appointment: AppointmentResponse | null
  showMyAppointments: boolean
  onClose: () => void
  returnFocus: RefObject<HTMLButtonElement | null>
}

const statusLabels: Record<AppointmentResponse['status'], string> = {
  PENDING: 'Pending confirmation',
}

export function AppointmentSuccessModal({ appointment, showMyAppointments, onClose, returnFocus }: Props) {
  const titleId = useId()
  const descriptionId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const dialogRef = useModalDialog(appointment !== null, titleRef, returnFocus)
  const backdropPress = useRef(false)

  const start = appointment ? new Date(appointment.startsAt) : undefined
  const dateText = appointment && new Intl.DateTimeFormat('en-US', {
    dateStyle: 'full', timeZone: appointment.timeZone,
  }).format(start)
  const timeText = appointment && new Intl.DateTimeFormat('en-US', {
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone: appointment.timeZone,
  }).format(start)

  return (
    <dialog ref={dialogRef} className={`${modalStyles.dialog} ${styles.dialog}`} aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onPointerDown={(event) => { backdropPress.current = event.target === event.currentTarget }}
      onClick={(event) => {
        if (backdropPress.current && event.target === event.currentTarget) onClose()
        backdropPress.current = false
      }}>
      {appointment && <div className={styles.content}>
        <button className={`${modalStyles.close} ${styles.close}`} type="button" aria-label="Close appointment message" onClick={onClose}><X size={21} aria-hidden="true" /></button>
        <div className={styles.mark} aria-hidden="true">
          <svg viewBox="0 0 24 24" width="30" height="30" fill="none">
            <path d="M5 12.5l4.2 4.2L19 7" pathLength="1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <h2 id={titleId} ref={titleRef} tabIndex={-1}>Thank you for booking!</h2>
        <p id={descriptionId}>Your appointment request has been successfully received.</p>
        <dl className={styles.details}>
          <div><dt>Treatment</dt><dd>{appointment.treatmentName}</dd></div>
          <div><dt>Date</dt><dd><time dateTime={appointment.startsAt}>{dateText}</time></dd></div>
          <div><dt>Time</dt><dd><time dateTime={appointment.startsAt}>{timeText}</time></dd></div>
          <div><dt>Appointment status</dt><dd><span className={styles.badge}>{statusLabels[appointment.status]}</span></dd></div>
        </dl>
        <p className={styles.note}>Our team will review your request and confirm your appointment. We look forward to seeing you!</p>
        <div className={styles.actions}>
          <Link className={styles.primary} to="/">Back to Home</Link>
          {showMyAppointments && <Link className={styles.secondary} to="/account/appointments">My Appointments</Link>}
        </div>
      </div>}
    </dialog>
  )
}
