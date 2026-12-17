import { ShieldCheck, Smartphone, Calendar, CalendarCheck, ClipboardList, Image, House, Mail, Package, Sparkles, UserRound } from 'lucide-react'
import { DashboardShell } from './DashboardShell'

const groups = [
  { label: 'Overview', items: [
    { label: 'Overview', to: '/account', icon: House, ready: true },
  ] },
  { label: 'My Care', items: [
    { label: 'My Appointments', to: '/account/appointments', icon: Calendar, ready: true },
    { label: 'Treatment History', to: '/account/treatment-history', icon: ClipboardList, ready: true },
    { label: 'My Skincare Routine', to: '/account/skincare-routine', icon: Sparkles, ready: true },
    { label: 'Daily Skincare Tracker', to: '/account/daily-routine', icon: CalendarCheck, ready: true },
    { label: 'Before / After', to: '/account/photos', icon: Image, ready: true },
  ] },
  { label: 'Communication', items: [
    { label: 'Messages', to: '/account/messages', icon: Mail, ready: true },
  ] },
  { label: 'Shopping', items: [
    { label: 'My Orders', to: '/account/orders', icon: Package, ready: true },
  ] },
  { label: 'Account', items: [
    { label: 'My Profile', to: '/account/profile', icon: UserRound, ready: true },
    { label: 'SMS Preferences', to: '/account/sms', icon: Smartphone, ready: true },
    { label: 'Account Security', to: '/account/security', icon: ShieldCheck, ready: true },
  ] },
]

export const upcomingPatientSections = groups.flatMap(({ items }) => items).filter(({ ready }) => !ready)

export function PatientLayout() {
  return <DashboardShell area="patient" groups={groups} />
}
