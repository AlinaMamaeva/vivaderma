import { useRef, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { TZDate } from '@date-fns/tz'
import { useSearchParams } from 'react-router'
import { isAxiosError } from 'axios'
import { AppointmentSuccessModal } from '../components/AppointmentSuccessModal'
import { useAuth } from '../context/AuthContext'
import { AppointmentCalendar } from '../components/AppointmentCalendar'
import { bookAppointment, getAppointmentAvailability, getTreatments } from '../services/api/appointments'
import type { ApiErrorResponse, AppointmentResponse } from '../types/api'
import styles from './BookingPage.module.scss'

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2, minimumFractionDigits: 0 })
const availabilityKey = ['appointments', 'availability']

function dateKey(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0'))
    .join('-')
}

function calendarDate(key: string, timeZone: string) {
  const [year, month, day] = key.split('-').map(Number)
  return new TZDate(year, month - 1, day, timeZone)
}

export function BookingPage() {
  const [params, setParams] = useSearchParams()
  const treatmentId = params.get('treatment') ?? ''
  const [date, setDate] = useState<Date>()
  const [time, setTime] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [appointment, setAppointment] = useState<AppointmentResponse | null>(null)
  const { user } = useAuth()
  const submitting = useRef(false)
  const submitButtonRef = useRef<HTMLButtonElement>(null)
  const queryClient = useQueryClient()
  const treatments = useQuery({ queryKey: ['treatments'], queryFn: ({ signal }) => getTreatments({ signal }) })
  const treatment = treatments.data?.find(({ id }) => id === treatmentId)
  const availability = useQuery({
    queryKey: [...availabilityKey, treatmentId],
    queryFn: ({ signal }) => getAppointmentAvailability(treatmentId, { signal }),
    enabled: Boolean(treatment),
    refetchInterval: 30_000,
  })
  const booking = useMutation({ mutationFn: bookAppointment })
  const schedule = availability.data
  const dateString = date ? dateKey(date) : ''
  const slots = schedule?.days.find((day) => day.date === dateString)?.slots ?? []
  const selectedTime = slots.find((slot) => slot.startsAt === time && slot.available)
  const availableDates = new Set(schedule?.days.filter((day) => day.slots.some((slot) => slot.available)).map((day) => day.date))

  const formatTime = (value: string) => new Intl.DateTimeFormat('en-US', {
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
    timeZone: schedule?.timeZone,
  }).format(new Date(value))

  function selectDate(nextDate: Date | undefined) {
    setDate(nextDate)
    setTime('')
    setErrorMessage('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current || appointment) return
    if (!treatment || !dateString || !selectedTime || !availability.isSuccess) {
      setErrorMessage('Select a treatment, an available date, and an available time.')
      return
    }

    const form = event.currentTarget
    const data = new FormData(form)
    submitting.current = true
    setErrorMessage('')
    try {
      const created = await booking.mutateAsync({
        treatmentId,
        date: dateString,
        startsAt: selectedTime.startsAt,
        clientName: String(data.get('name') ?? ''),
        email: String(data.get('email') ?? ''),
        phone: String(data.get('phone') ?? ''),
      })
      void queryClient.invalidateQueries({ queryKey: availabilityKey })
      form.reset()
      selectDate(undefined)
      setParams((previous) => {
        const next = new URLSearchParams(previous)
        next.delete('treatment')
        return next
      }, { replace: true, preventScrollReset: true })
      setAppointment(created)
    } catch (error) {
      const response = isAxiosError<ApiErrorResponse>(error) ? error.response?.data?.error : undefined
      setErrorMessage(response?.message ?? 'We could not submit your appointment request. Please try again.')
      if (response?.code === 'SLOT_UNAVAILABLE') {
        setTime('')
        void queryClient.invalidateQueries({ queryKey: availabilityKey })
      }
    } finally {
      submitting.current = false
    }
  }

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <h1>Book an Appointment</h1>
        <p className={styles.intro}>Choose a treatment, date, and time for your visit.</p>

        <form className={styles.layout} onSubmit={submit} onChange={() => setErrorMessage('')} aria-busy={booking.isPending}>
          <div className={styles.steps}>
            <section className={styles.card} aria-labelledby="treatment-heading">
              <h2 id="treatment-heading">Treatment</h2>
              <label>
                Select a treatment
                <select required disabled={!treatments.isSuccess || booking.isPending} value={treatment?.id ?? ''} onChange={(event) => {
                  setParams({ treatment: event.target.value }, { replace: true })
                  selectDate(undefined)
                }}>
                  <option value="" disabled>Choose a treatment</option>
                  {treatments.data?.map(({ id, name, priceCents }) => (
                    <option key={id} value={id}>{priceCents === null ? `${name} · Contact for pricing` : `${name} · ${currency.format(priceCents / 100)}`}</option>
                  ))}
                </select>
              </label>
              {treatments.isPending && <p role="status">Loading treatments…</p>}
              {treatments.isError && (
                <p role="alert">Treatments could not be loaded. <button type="button" onClick={() => void treatments.refetch()}>Try again</button></p>
              )}
              {treatments.isSuccess && treatmentId && !treatment && <p role="alert">This treatment is unavailable. Choose another treatment to continue.</p>}
              {treatments.isSuccess && treatments.data.length === 0 && <p>No treatments are available to book.</p>}
            </section>

            <section className={styles.card} aria-labelledby="date-heading">
              <h2 id="date-heading">Date and time</h2>
              {!treatment && <p>Choose a treatment to see available dates.</p>}
              {treatment && availability.isPending && <p role="status">Loading availability…</p>}
              {treatment && availability.isError && (
                <p role="alert">Availability could not be loaded. <button type="button" onClick={() => void availability.refetch()}>Try again</button></p>
              )}
              {treatment && schedule && availability.isSuccess && (
                <>
                  <p className={styles.notice}>Times are shown in the clinic’s time zone ({schedule.timeZone}).</p>
                  <AppointmentCalendar
                    selected={date}
                    onSelect={(next) => { if (!booking.isPending) selectDate(next) }}
                    firstDate={calendarDate(schedule.firstDate, schedule.timeZone)}
                    lastDate={calendarDate(schedule.lastDate, schedule.timeZone)}
                    isAvailable={(day) => availableDates.has(dateKey(day))}
                    timeZone={schedule.timeZone}
                  />
                  {availableDates.size === 0 && <p>No dates are available for this treatment.</p>}
                  <fieldset className={styles.times} disabled={booking.isPending}>
                    <legend>Available times</legend>
                    {slots.length > 0 ? (
                      <div className={styles.slotList}>
                        {slots.map((slot) => (
                          <label className={styles.slot} key={slot.startsAt}>
                            <input
                              type="radio"
                              name="appointment-time"
                              value={slot.startsAt}
                              required
                              disabled={!slot.available}
                              checked={time === slot.startsAt && slot.available}
                              onChange={() => setTime(slot.startsAt)}
                            />
                            <span>{formatTime(slot.startsAt)}</span>
                          </label>
                        ))}
                      </div>
                    ) : <p>{date ? 'No times are available on this date.' : 'Select an available date to see times.'}</p>}
                  </fieldset>
                </>
              )}
            </section>

            <section className={styles.card} aria-labelledby="patient-heading">
              <h2 id="patient-heading">Patient information</h2>
              <fieldset className={styles.fields} disabled={booking.isPending}>
                <label>Full name<input name="name" autoComplete="name" pattern=".*\S.*" maxLength={120} required /></label>
                <label>Email<input type="email" name="email" autoComplete="email" maxLength={254} required /></label>
                <label>Phone number<input type="tel" name="phone" autoComplete="tel" pattern="\+?(?:[ .\(\)\-]*[0-9]){7,15}[ .\(\)\-]*" maxLength={32} required /></label>
              </fieldset>
            </section>
          </div>

          <section className={`${styles.card} ${styles.summary}`} aria-labelledby="summary-heading">
            <h2 id="summary-heading">Appointment summary</h2>
            <dl>
              <div><dt>Treatment</dt><dd>{treatment?.name ?? 'Choose a treatment'}</dd></div>
              <div><dt>Date</dt><dd>{date && schedule ? new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeZone: schedule.timeZone }).format(date) : 'Choose a date'}</dd></div>
              <div><dt>Time</dt><dd>{selectedTime ? formatTime(selectedTime.startsAt) : 'Choose a time'}</dd></div>
              {treatment && <div><dt>Duration</dt><dd>{treatment.duration} min</dd></div>}
              {treatment && <div><dt>Price</dt><dd>{treatment.priceCents === null ? 'Contact for pricing — Angura will quote the price before confirmation.' : currency.format(treatment.priceCents / 100)}</dd></div>}
            </dl>
            <p id="booking-notice" className={styles.notice}>Online requests are for adults 18+. For minors, a parent or legal guardian must call +1 (929) 627-2128. Angura reviews requests the same day. Please wait for confirmation. A $50 fee applies to no-shows and cancellations with less than 24 hours’ notice. <a href="https://vivadermaclinic.com/terms-and-conditions">Booking and cancellation terms</a></p>
            <button ref={submitButtonRef} className={styles.submit} type="submit" aria-describedby="booking-notice" disabled={booking.isPending}>
              {booking.isPending ? 'Submitting…' : 'Book Appointment'}
            </button>
            <p className={styles.status} role="status" data-kind={errorMessage ? 'error' : undefined}>{errorMessage}</p>
          </section>
        </form>
      </div>
      <AppointmentSuccessModal appointment={appointment} showMyAppointments={user?.role === 'PATIENT'} returnFocus={submitButtonRef}
        onClose={() => setAppointment(null)} />
    </main>
  )
}
