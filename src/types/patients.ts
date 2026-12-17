import type { AppointmentStatus } from './admin'

export interface PatientProfile {
  id: string
  fullName: string
  email: string
  phone: string | null
  hasAccount: boolean
  createdAt: string
  updatedAt: string
}

export interface ProfileInput {
  fullName: string
  phone: string
  email?: string
}

export interface PatientAppointment {
  id: string
  startsAt: string
  endsAt: string
  treatmentDuration?: number
  status: AppointmentStatus
  treatment: { name: string }
}

export interface PatientAppointmentPage {
  items: PatientAppointment[]
  total: number
  timeZone: string
}

export type AppointmentPeriod = 'upcoming' | 'past'

export type PatientAccountFilter = 'registered' | 'without-account'

export interface PatientListRow extends PatientProfile {
  lastCompletedVisit: string | null
}

export interface PatientDirectoryStats {
  total: number
  registered: number
  withoutAccount: number
}

export interface PatientOverviewSummary {
  timeZone: string
  appointments: (Pick<PatientAppointment, 'id' | 'startsAt' | 'status'> & { treatmentName: string })[]
  activePlan: { id: string; title: string; publishedAt: string } | null
}
