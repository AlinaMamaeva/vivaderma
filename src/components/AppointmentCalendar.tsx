import { DayPicker } from 'react-day-picker'
import 'react-day-picker/style.css'
import styles from './AppointmentCalendar.module.scss'

type AppointmentCalendarProps = {
  timeZone: string
  selected: Date | undefined
  onSelect: (date: Date | undefined) => void
  firstDate: Date
  lastDate: Date
  isAvailable: (date: Date) => boolean
}

export function AppointmentCalendar({
  timeZone,
  selected,
  onSelect,
  firstDate,
  lastDate,
  isAvailable,
}: AppointmentCalendarProps) {
  return (
    <div className={styles.calendar}>
      <DayPicker
        mode="single"
        timeZone={timeZone}
        selected={selected}
        onSelect={onSelect}
        defaultMonth={firstDate}
        startMonth={firstDate}
        endMonth={lastDate}
        disabled={(date) => date < firstDate || date > lastDate || !isAvailable(date)}
        modifiers={{ available: (date) => date >= firstDate && date <= lastDate && isAvailable(date) }}
        modifiersClassNames={{ available: styles.available }}
      />
      <ul className={styles.legend}>
        <li><span className={styles.availableSwatch} /> Available</li>
        <li><span className={styles.selectedSwatch} /> Selected</li>
        <li><span className={styles.unavailableSwatch} /> Unavailable</li>
      </ul>
    </div>
  )
}
