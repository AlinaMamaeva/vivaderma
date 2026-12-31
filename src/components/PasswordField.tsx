import { useId, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import styles from './PasswordField.module.scss'

export function PasswordField({ label, name, current = false, invalid = false, describedBy }: {
  label: string; name: string; current?: boolean; invalid?: boolean; describedBy?: string
}) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  return <div>
    <label htmlFor={id}>{label}</label>
    <div className={styles.passwordInput}>
      <input id={id} name={name} type={visible ? 'text' : 'password'} autoComplete={current ? 'current-password' : 'new-password'}
        required minLength={current ? undefined : 12} maxLength={72} aria-invalid={invalid || undefined} aria-describedby={describedBy} />
      <button className={styles.toggle} type="button" aria-label={`${visible ? 'Hide' : 'Show'} ${name === 'confirm' ? 'password confirmation' : label.toLowerCase()}`}
        aria-controls={id} onClick={() => setVisible(value => !value)}>
        {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </div>
  </div>
}
