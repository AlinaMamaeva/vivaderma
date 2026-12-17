import { useId, useRef, type ReactNode } from 'react'
import { Ellipsis, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router'
import styles from './AdminWorkspace.module.scss'

export function InitialsAvatar({ name, className = styles.avatar }: { name: string; className?: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]?.toLocaleUpperCase()).join('')
  return <span className={className} aria-hidden="true">{initials || '—'}</span>
}

export function PatientAccountBadge({ registered }: { registered: boolean }) {
  return <span className={styles.accountBadge} data-registered={registered}>
    {registered ? 'Registered' : 'Without account'}
  </span>
}

type MenuItem = { label: string; destructive?: boolean; disabled?: boolean } & (
  { to: string; onSelect?: never } | { to?: never; onSelect: () => void }
)

export function AdminActionMenu({ label, items, trigger, triggerClassName }: {
  label: string; items: MenuItem[]; trigger?: ReactNode; triggerClassName?: string
}) {
  const menuId = useId()
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)

  function close() {
    menu.current?.hidePopover()
    button.current?.focus({ preventScroll: true })
  }

  return <>
    <button ref={button} className={triggerClassName ?? styles.iconButton} type="button" popoverTarget={menuId}
      aria-label={label} onClick={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect()
        if (!menu.current) return
        const spaceBelow = window.innerHeight - bounds.bottom
        menu.current.style.setProperty('--menu-right', Math.max(8, window.innerWidth - bounds.right) + 'px')
        menu.current.style.top = spaceBelow < 220 ? 'auto' : bounds.bottom + 6 + 'px'
        menu.current.style.bottom = spaceBelow < 220 ? window.innerHeight - bounds.top + 6 + 'px' : 'auto'
      }}>{trigger ?? <Ellipsis size={20} aria-hidden="true" />}</button>
    <div ref={menu} id={menuId} popover="auto" className={styles.menu} aria-label={label}>
      {items.map((item) => item.to ? <Link key={item.label} to={item.to} onClick={close}>{item.label}</Link>
        : <button type="button" key={item.label} disabled={item.disabled} data-destructive={item.destructive} onClick={() => {
          close()
          item.onSelect?.()
        }}>{item.label}</button>)}
    </div>
  </>
}

export function WorkspaceMetrics({ label, items }: { label: string; items: {
  label: string; value?: number; icon: LucideIcon; category?: string
}[] }) {
  return <dl className={styles.metrics} aria-label={label} style={{ '--metric-columns': items.length } as React.CSSProperties}>
    {items.map(({ label: name, value, icon: Icon, category }) => <div key={name}>
      <span className={styles.metricIcon} data-category={category}><Icon size={18} aria-hidden="true" /></span>
      <dt>{name}</dt><dd>{value?.toLocaleString('en-US') ?? '—'}</dd>
    </div>)}
  </dl>
}
