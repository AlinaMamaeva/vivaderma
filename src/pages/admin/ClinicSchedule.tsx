import { clinicHoursKey } from '../../services/api/clinicHours'
import { useState } from 'react'
import { CalendarDays, Clock3, Plus, Save, Trash2 } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { changeClinicSchedule, getClinicSchedule, type ClinicSchedule, type Interval, type ScheduleDraft, type ScheduleException } from '../../services/api/clinicManagement'
import { useBookingPreview, useStoreAdmin } from '../../context/ReleaseContext'
import { SettingsNavigation } from './ShippingSettings'
import { AdminFeedback, displayTime, UpdateFeedback } from './AdminUi'
import styles from './AdminPages.module.scss'
import editor from './ClinicSchedule.module.scss'

const scheduleKey = ['admin', 'clinic-schedule']
const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const officeInterval = { start: '10:00', end: '17:00' }
const blockInterval = { start: '12:00', end: '13:00' }

function TimeInputs({ value, onChange }: { value: Interval; onChange: (value: Interval) => void }) {
  return <>
    <label>Start time<input type="time" required value={value.start} onChange={(event) => onChange({ ...value, start: event.target.value })} /></label>
    <label>End time<input type="time" required value={value.end} onChange={(event) => onChange({ ...value, end: event.target.value })} /></label>
  </>
}

function ScheduleEditor({ initial }: { initial: ClinicSchedule }) {
  const { timeZone, ...settings } = initial
  const [draft, setDraft] = useState<ScheduleDraft>(settings)
  const client = useQueryClient()
  const update = useMutation({
    mutationFn: ({ schedule, save }: { schedule: ScheduleDraft; save: boolean }) => changeClinicSchedule(schedule, save),
    onSuccess: async (result, { save }) => {
      if (!save) return
      const { timeZone: savedZone, ...saved } = result.settings
      setDraft(saved)
      client.setQueryData(scheduleKey, { ...saved, timeZone: savedZone })
      await Promise.all([
        client.invalidateQueries({ queryKey: ['appointments', 'availability'] }),
        client.invalidateQueries({ queryKey: clinicHoursKey }),
      ])
    },
  })

  function edit(change: Partial<ScheduleDraft>) {
    update.reset()
    setDraft((previous) => ({ ...previous, ...change }))
  }

  function editDay(index: number, intervals: Interval[]) {
    edit({ weekly: draft.weekly.map((day, dayIndex) => dayIndex === index ? intervals : day) })
  }

  function editBlock(index: number, item: ScheduleException) {
    edit({ exceptions: draft.exceptions.map((entry, entryIndex) => entryIndex === index ? item : entry) })
  }

  const conflicts = update.data?.conflicts ?? []
  return <div className={editor.schedule}>
    <header className={editor.intro}>
      <h2>Schedule</h2>
      <p><Clock3 size={16} aria-hidden="true" /> Clinic time zone <strong>{timeZone}</strong></p>
    </header>
    <form className={editor.form} onSubmit={(event) => {
      event.preventDefault()
      const submitter = (event.nativeEvent as SubmitEvent).submitter
      if (!update.isPending) update.mutate({ schedule: draft, save: submitter?.getAttribute('value') === 'save' })
    }}>
      <section className={`${styles.card} ${editor.card}`} aria-labelledby="booking-preferences">
        <h3 id="booking-preferences">Booking preferences</h3>
        <fieldset className={editor.fields} disabled={update.isPending} aria-label="Booking rules">
          <label>Slot interval in minutes<input type="number" min={5} max={120} required value={draft.slotMinutes} onChange={(event) => edit({ slotMinutes: event.target.valueAsNumber })} /></label>
          <label>Minimum notice in minutes<input type="number" min={0} max={259200} required value={draft.minAdvanceMinutes} onChange={(event) => edit({ minAdvanceMinutes: event.target.valueAsNumber })} /></label>
          <label>Booking window in days<input type="number" min={1} max={180} required value={draft.maxBookingDays} onChange={(event) => edit({ maxBookingDays: event.target.valueAsNumber })} /></label>
        </fieldset>
      </section>
      <section className={`${styles.card} ${editor.card} ${editor.weekly}`} aria-labelledby="weekly-hours">
        <h3 id="weekly-hours">Weekly working hours</h3>
        <p className={editor.muted}>Add separate intervals to leave breaks between them.</p>
        <div className={editor.weekRows}>
          {draft.weekly.map((intervals, index) => <fieldset className={editor.day} key={days[index]} disabled={update.isPending}>
            <legend className={editor.srOnly}>{days[index]}</legend>
            <div className={editor.dayName}>
              <strong aria-hidden="true">{days[index]}</strong>
              <label className={editor.switch}>
                <input type="checkbox" role="switch" aria-label={`${days[index]} working day`} checked={!!intervals.length}
                  onChange={(event) => editDay(index, event.target.checked ? [officeInterval] : [])} />
                <span className={editor.track} aria-hidden="true" />
                <span>{intervals.length ? 'Working' : 'Closed'}</span>
              </label>
            </div>
            <div className={editor.intervals}>
              {intervals.map((interval, intervalIndex) => <div className={editor.interval} key={intervalIndex}>
                <TimeInputs value={interval} onChange={(value) => editDay(index, intervals.map((entry, i) => i === intervalIndex ? value : entry))} />
                <div className={editor.intervalActions}>
                  {intervalIndex === intervals.length - 1 && <button className={editor.add} type="button" disabled={intervals.length >= 8} onClick={() => editDay(index, [...intervals, blockInterval])}>
                    <Plus size={16} aria-hidden="true" /> Add interval
                  </button>}
                  <button className={editor.remove} type="button" aria-label="Remove interval" onClick={() => editDay(index, intervals.filter((_, i) => i !== intervalIndex))}>
                    <Trash2 size={16} aria-hidden="true" /> <span>Remove</span>
                  </button>
                </div>
              </div>)}
              {!intervals.length && <p className={editor.closed}>No working hours</p>}
            </div>
          </fieldset>)}
        </div>
      </section>
      <section className={`${styles.card} ${editor.card}`} aria-labelledby="blocked-time">
        <h3 id="blocked-time">Holidays, vacations and blocked time</h3>
        {!draft.exceptions.length && <p className={editor.muted}>No dates or times are blocked.</p>}
        <div className={editor.blocks}>
          {draft.exceptions.map((item, index) => <fieldset className={editor.block} key={index} disabled={update.isPending}>
            <legend className={editor.srOnly}>Block {index + 1}</legend>
            <div className={editor.blockHeader}>
              <label>Label<input maxLength={120} value={item.label} onChange={(event) => editBlock(index, { ...item, label: event.target.value })} /></label>
              <button className={editor.remove} type="button" onClick={() => edit({ exceptions: draft.exceptions.filter((_, i) => i !== index) })}>
                <Trash2 size={16} aria-hidden="true" /> Remove block
              </button>
            </div>
            <div className={editor.blockDates}>
              <label>First date<input type="date" required value={item.from} onChange={(event) => editBlock(index, { ...item, from: event.target.value, to: !item.to || item.to < event.target.value ? event.target.value : item.to })} /></label>
              <label>Last date<input type="date" required min={item.from} value={item.to} onChange={(event) => editBlock(index, { ...item, to: event.target.value })} /></label>
              <label className={editor.check}><input type="checkbox" checked={!item.interval} onChange={(event) => editBlock(index, { ...item, interval: event.target.checked ? null : blockInterval })} /> All day</label>
              {item.interval && <TimeInputs value={item.interval} onChange={(interval) => editBlock(index, { ...item, interval })} />}
            </div>
          </fieldset>)}
        </div>
        <button className={editor.add} type="button" disabled={update.isPending || draft.exceptions.length >= 500} onClick={() => edit({
          exceptions: [...draft.exceptions, { from: '', to: '', interval: null, label: '' }],
        })}><Plus size={17} aria-hidden="true" /> Add blocked dates or times</button>
      </section>
      <section className={`${styles.card} ${editor.card} ${editor.footer}`} aria-label="Schedule actions">
        <div className={editor.actions}>
          <button className={editor.secondary} type="submit" value="preview" disabled={update.isPending}><CalendarDays size={18} aria-hidden="true" /> Check conflicts</button>
          <button className={editor.primary} type="submit" value="save" disabled={update.isPending}><Save size={18} aria-hidden="true" /> Save schedule</button>
        </div>
        <UpdateFeedback pending={update.isPending} error={update.error} success={update.isSuccess && !!update.variables?.save} />
        {update.data && !conflicts.length && !update.variables?.save && <p role="status">No existing appointments conflict with this schedule.</p>}
        {!!conflicts.length && <div className={editor.warning} role="status">
          <p>{conflicts.length} {conflicts.length === 1 ? 'appointment conflicts' : 'appointments conflict'} with these hours. Existing appointments stay in place.</p>
          <ul>{conflicts.map(({ id, startsAt, endsAt, treatmentName }) => <li key={id}>
            {displayTime(startsAt, timeZone, true)}–{displayTime(endsAt, timeZone)} · {treatmentName}
          </li>)}</ul>
        </div>}
      </section>
    </form>
  </div>
}

export function AdminClinicSchedule() {
  const storeAdmin = useStoreAdmin()
  const booking = useBookingPreview()
  const schedule = useQuery({ queryKey: scheduleKey, queryFn: ({ signal }) => getClinicSchedule(signal) })
  return <>
    <h1 className={styles.heading}>Settings</h1>
    {(!booking || storeAdmin) && <div className={styles.card}><SettingsNavigation /></div>}
    <AdminFeedback loading={schedule.isPending} error={schedule.error} retry={() => void schedule.refetch()} />
    {schedule.data && <ScheduleEditor initial={schedule.data} />}
  </>
}
