import { Bell } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { NavLink } from 'react-router'
import { useAuth } from '../context/AuthContext'
import { getNotifications, notificationsKey } from '../services/api/messaging'
import styles from './NotificationBell.module.scss'

export function NotificationBell() {
  const { user } = useAuth()
  const query = useQuery({
    queryKey: [...notificationsKey, user?.id, 'badge'],
    queryFn: ({ signal }) => getNotifications(user!.id, 1, 1, signal),
    enabled: !!user, refetchInterval: 20_000, refetchIntervalInBackground: false, retry: false,
  })
  if (!user) return null
  const unread = query.data?.unread ?? 0
  return <NavLink end to={user.role === 'ADMIN' ? '/admin/notifications' : '/account/notifications'}
    className={styles.bell} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
    <Bell size={21} aria-hidden="true" />{!!unread && <span aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
  </NavLink>
}
