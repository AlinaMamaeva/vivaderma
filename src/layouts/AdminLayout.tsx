import {
  CalendarDays, ClipboardList, LayoutDashboard, Mail, MessageCircle, Package, Phone, Settings,
  ShieldCheck, ShoppingBag, Smartphone, Sparkles, Users,
} from 'lucide-react'
import { DashboardShell } from './DashboardShell'

const groups = [
  { label: 'Overview', items: [
    { label: 'Dashboard', to: '/admin', icon: LayoutDashboard, ready: true },
  ] },
  { label: 'Clinic', items: [
    { label: 'Appointments', to: '/admin/appointments', icon: CalendarDays, ready: true },
    { label: 'Patients', to: '/admin/patients', icon: Users, ready: true },
    { label: 'Treatments', to: '/admin/treatments', icon: ClipboardList, ready: true },
  ] },
  { label: 'Communication', items: [
    { label: 'Patient Messages', to: '/admin/patient-messages', icon: MessageCircle, ready: true },
    { label: 'Contact Messages', to: '/admin/messages', icon: Mail, ready: true },
    { label: 'Callback Requests', to: '/admin/callbacks', icon: Phone, ready: true },
    { label: 'SMS Notifications', to: '/admin/sms', icon: Smartphone, ready: true },
  ] },
  { label: 'Commerce', items: [
    { label: 'Shop', to: '/admin/shop', icon: ShoppingBag, ready: true },
    { label: 'Orders', to: '/admin/orders', icon: Package, ready: true },
  ] },
  { label: 'Preferences', items: [
    { label: 'AI Assistant', to: '/admin/writing', icon: Sparkles, ready: true },
    { label: 'Settings', to: '/admin/settings', icon: Settings, ready: true },
    { label: 'Account Security', to: '/admin/security', icon: ShieldCheck, ready: true },
  ] },
]
export const upcomingAdminSections = groups.flatMap(({ items }) => items).filter(({ ready }) => !ready)
export function AdminLayout() {
  return <DashboardShell area="admin" groups={groups} />
}
