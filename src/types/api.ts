export interface ApiRequestOptions {
  signal?: AbortSignal
}

export interface HealthResponse {
  status: 'ok'
  database: 'connected'
}

export interface ApiErrorResponse {
  error: {
    code: string
    message: string
  }
}

export interface CallbackRequest {
  name: string
  email: string
  phone: string
}

export interface CallbackResponse {
  id: string
}

export interface ContactRequest {
  fullName: string
  email: string
  subject: string
  message: string
}

export interface ContactResponse {
  id: string
}

export interface Treatment {
  id: string
  name: string
  duration: number
  priceCents: number | null
}

export interface TimeSlot {
  startsAt: string
  available: boolean
}

export interface AppointmentAvailability {
  timeZone: string
  firstDate: string
  lastDate: string
  days: { date: string; slots: TimeSlot[] }[]
}

export interface AppointmentRequest {
  treatmentId: string
  date: string
  startsAt: string
  clientName: string
  email: string
  phone: string
}

export interface AppointmentResponse {
  id: string
  status: 'PENDING'
  treatmentName: string
  startsAt: string
  timeZone: string
}

export type UserRole = 'ADMIN' | 'PATIENT'

export interface AuthUser {
  staffRole?: 'OWNER' | 'RECEPTIONIST' | 'CLINICIAN' | 'SHOP_MANAGER'
  id: string
  fullName: string
  email: string
  emailVerifiedAt: string | null
  role: UserRole
}

export interface LoginRequest {
  email: string
  password: string
}

export interface RegistrationCompletionRequest {
  token: string
  password: string
  fullName: string
}

export interface AuthResponse {
  user: AuthUser
}
