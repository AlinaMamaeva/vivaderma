export interface VisitFields {
  visitDate: string
  reason: string
  skinAssessment: string
  treatment: string
  progress: string
  recommendations: string
  followUpDate: string | null
}

export interface VisitDraft extends VisitFields {
  appointmentId: string | null
  privateNote: string
}

export interface PublishedVisit extends VisitFields {
  id: string
  supersedesId: string | null
  updatedAt: string
  publishedAt: string | null
}

export interface AdminVisit extends PublishedVisit {
  appointmentId: string | null
  createdAt: string
  status: 'DRAFT' | 'PUBLISHED'
  privateNote: { content: string } | null
  revision: { id: string; status: 'DRAFT' | 'PUBLISHED' } | null
}

export interface RoutineStep {
  product: string
  instructions: string
  amount: string | null
  frequency: string
  weekdays: number[]
  repeatEveryDays: number | null
}

export interface PlanDraft {
  title: string
  visitRecordId: string | null
  instructions: string
  precautions: string
  morning: RoutineStep[]
  evening: RoutineStep[]
}

export interface CarePlanView {
  id: string
  title: string
  instructions: string
  precautions: string
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED'
  updatedAt: string
  publishedAt: string | null
  steps: (RoutineStep & { id: string; routine: 'MORNING' | 'EVENING'; position: number })[]
}

export interface AdminCarePlan extends CarePlanView {
  visitRecordId: string | null
  createdAt: string
}
