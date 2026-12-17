import { useId, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useModalDialog } from '../../hooks/useModalDialog'
import { getAdminAppointment, getAdminRescheduleAvailability, rescheduleAdminAppointment, setAppointmentStatus } from '../../services/api/admin'
import type { AppointmentStatus } from '../../types/admin'
import { AdminFeedback, displayTime, StatusBadge, UpdateFeedback, useAdminUpdate } from './AdminUi'
import styles from './AdminWorkspace.module.scss'

const actions = {
  CONFIRMED: { label: 'Confirm appointment', success: 'Appointment confirmed.', prompt: 'Confirm this appointment for the client?' },
  RESCHEDULE: { label: 'Reschedule', success: 'Appointment rescheduled.', prompt: '' },
  COMPLETED: { label: 'Mark as completed', success: 'Appointment marked as completed.', prompt: 'Mark this appointment as completed?' },
  CANCELLED: { label: 'Cancel appointment', success: 'Appointment cancelled.', prompt: 'Cancel this appointment? The time slot will become available.' },
} as const

export type AppointmentAction = keyof typeof actions

export function appointmentActions(status: AppointmentStatus) {
  const available: AppointmentAction[] = status === 'PENDING' ? ['CONFIRMED', 'CANCELLED']
    : status === 'CONFIRMED' ? ['RESCHEDULE', 'COMPLETED', 'CANCELLED'] : []
  return available.map((action) => ({ action, ...actions[action] }))
}

function RescheduleForm({ id, currentStart, onCancel, onSuccess }: {
  id: string; currentStart: string; onCancel: () => void; onSuccess: () => void
}) {
  const [date, setDate] = useState('')
  const [startsAt, setStartsAt] = useState('')
  const query = useQuery({ queryKey: ['admin', 'reschedule', id], queryFn: ({ signal }) => getAdminRescheduleAvailability(id, signal) })
  const update = useAdminUpdate(rescheduleAdminAppointment, true)
  const schedule = query.data
  const days = schedule?.days.filter(({ slots }) => slots.some((slot) => slot.available && slot.startsAt !== currentStart)) ?? []
  const times = days.find((day) => day.date === date)?.slots.filter((slot) => slot.available && slot.startsAt !== currentStart) ?? []
  return <div className={styles.changePanel}>
    <h3>Reschedule appointment</h3>
    <AdminFeedback loading={query.isPending} error={query.error} retry={() => void query.refetch()} />
    {schedule && (days.length ? <form onSubmit={(event) => {
      event.preventDefault()
      if (!update.isPending && startsAt) update.mutate({ id, date, startsAt }, { onSuccess })
    }} className={styles.reschedule}>
      <label>New date<select required disabled={update.isPending} value={date} onChange={(event) => { setDate(event.target.value); setStartsAt('') }}>
        <option value="">Choose a date</option>{days.map((day) => <option key={day.date} value={day.date}>{day.date}</option>)}
      </select></label>
      <label>New time<select required disabled={!date || update.isPending} value={startsAt} onChange={(event) => setStartsAt(event.target.value)}>
        <option value="">Choose a time</option>{times.map((slot) => <option key={slot.startsAt} value={slot.startsAt}>
          {displayTime(slot.startsAt, schedule.timeZone)}
        </option>)}
      </select></label>
      <div className={styles.drawerActions}><button className={styles.primary} type="submit" disabled={update.isPending || !startsAt}>Save new time</button></div>
    </form> : <p>No alternate times are available.</p>)}
    <UpdateFeedback pending={update.isPending} error={update.error} success={false} />
    <button className={styles.secondary} type="button" disabled={update.isPending} onClick={onCancel}>Back to details</button>
  </div>
}

export type DrawerSelection = { id: string; action?: AppointmentAction }

export function AppointmentDrawer({ selection, onClose, onSuccess }: {
  selection: DrawerSelection; onClose: () => void; onSuccess: (message: string) => void
}) {
  const titleId = useId()
  const title = useRef<HTMLHeadingElement>(null)
  const backdropPress = useRef(false)
  const dialog = useModalDialog(true, title)
  const [action, setAction] = useState(selection.action)
  const detail = useQuery({
    queryKey: ['admin', 'appointment', selection.id],
    queryFn: ({ signal }) => getAdminAppointment(selection.id, signal),
  })
  const statusUpdate = useAdminUpdate(setAppointmentStatus, true)
  const result = detail.data
  const item = result?.appointment
  const currentActions = item ? appointmentActions(item.status) : []
  const selectedAction = currentActions.find((entry) => entry.action === action)

  return <dialog ref={dialog} aria-labelledby={titleId} className={styles.drawer}
    onCancel={(event) => { event.preventDefault(); onClose() }}
    onPointerDown={(event) => { backdropPress.current = event.currentTarget === event.target }}
    onClick={(event) => {
      if (backdropPress.current && event.target === event.currentTarget) onClose()
      backdropPress.current = false
    }}>
    <section className={styles.drawerPanel}>
      <header className={styles.drawerHeader}>
        <h2 id={titleId} ref={title} tabIndex={-1}>Appointment details</h2>
        <button type="button" className={styles.iconButton} aria-label="Close appointment details" onClick={onClose}><X size={21} aria-hidden="true" /></button>
      </header>
      <AdminFeedback loading={detail.isPending} error={detail.error} retry={() => void detail.refetch()} />
      {item && result && <>
        <div className={styles.drawerClient}><h3>{item.clientName}</h3><StatusBadge status={item.status} /></div>
        <dl className={styles.details}>
          <div><dt>Email</dt><dd><a href={`mailto:${item.email}`}>{item.email}</a></dd></div>
          <div><dt>Phone</dt><dd><a href={`tel:${item.phone}`}>{item.phone}</a></dd></div>
          <div><dt>Treatment</dt><dd>{item.treatment.name}</dd></div>
          <div><dt>Date</dt><dd><time dateTime={item.startsAt}>{new Intl.DateTimeFormat('en-US', {
            dateStyle: 'full', timeZone: result.timeZone,
          }).format(new Date(item.startsAt))}</time></dd></div>
          <div><dt>Start time</dt><dd><time dateTime={item.startsAt}>{displayTime(item.startsAt, result.timeZone)}</time></dd></div>
          <div><dt>End time</dt><dd><time dateTime={item.endsAt}>{displayTime(item.endsAt, result.timeZone)}</time></dd></div>
          <div><dt>Duration</dt><dd>{item.treatmentDuration} min</dd></div>
        </dl>
        <p className={styles.muted}>Clinic time · {result.timeZone}</p>
        {action && !selectedAction && !statusUpdate.isPending && <p role="status">This action is no longer available for the current status.</p>}
        {selectedAction?.action === 'RESCHEDULE' ? <RescheduleForm id={item.id} currentStart={item.startsAt}
          onCancel={() => setAction(undefined)} onSuccess={() => onSuccess(actions.RESCHEDULE.success)} />
          : selectedAction ? <div className={styles.changePanel}>
            <h3>{selectedAction.label}</h3>
            <p>{selectedAction.prompt}</p>
            <div className={styles.drawerActions}>
              <button type="button" className={selectedAction.action === 'CANCELLED' ? styles.danger : styles.primary}
                disabled={statusUpdate.isPending}
                onClick={() => {
                  const nextStatus = selectedAction.action
                  if (nextStatus === 'RESCHEDULE') return
                  statusUpdate.mutate({ id: item.id, status: nextStatus }, { onSuccess: () => onSuccess(selectedAction.success) })
                }}>{selectedAction.label}</button>
              <button type="button" className={styles.secondary} disabled={statusUpdate.isPending} onClick={() => {
                statusUpdate.reset()
                setAction(undefined)
              }}>Back to details</button>
            </div>
            <UpdateFeedback pending={statusUpdate.isPending} error={statusUpdate.error} success={false} />
          </div>
            : currentActions.length > 0 && <div className={styles.drawerActions}>
              {currentActions.map((entry) => <button type="button" className={styles.secondary} key={entry.action}
                onClick={() => setAction(entry.action)}>{entry.label}</button>)}
            </div>}
      </>}
    </section>
  </dialog>
}
