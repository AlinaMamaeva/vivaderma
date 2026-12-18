export type AppointmentStatus = 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED'
export type CallbackStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED'
export type ReadStatus = 'READ' | 'UNREAD'

export interface AdminFilters<T extends string> {
  page: number
  limit: number
  status?: T
  search?: string
}

export interface AdminPageResult<T> {
  items: T[]
  total: number
}

export interface AppointmentFilters extends AdminFilters<AppointmentStatus> {
  from?: string
  to?: string
}

export interface AppointmentStats {
  total: number
  pending: number
  confirmed: number
  cancelled: number
}

export interface AdminAppointment {
  id: string
  clientName: string
  email: string
  phone: string
  treatment: { name: string }
  treatmentDuration: number
  startsAt: string
  endsAt: string
  status: AppointmentStatus
}

export interface AdminMessage {
  id: string
  fullName: string
  email: string
  subject: string
  createdAt: string
  isRead: boolean
}

export interface AdminCallback {
  id: string
  name: string
  email: string
  phone: string
  createdAt: string
  callbackStatus: CallbackStatus
}

export interface AdminOverview {
  asOf: string
  timeZone: string
  stats: {
    todayAppointments: number
    pendingAppointments: number
    registeredPatients: number
    unreadMessages: number
    pendingCallbacks: number
    unreadPatientMessages: number
    ordersToFulfill: number
    activeProducts: number
    lowStockProducts: number
  }
  schedule: Pick<AdminAppointment, 'clientName' | 'startsAt' | 'status' | 'treatment'>[]
  messages: Omit<AdminMessage, 'id' | 'email'>[]
}
