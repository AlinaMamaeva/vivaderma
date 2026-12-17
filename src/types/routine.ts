export type RoutineState = 'completed' | 'incomplete' | 'unscheduled' | 'unreported'
export type RoutineCounts = Record<RoutineState, number>
export interface RoutineTotals {
  all: RoutineCounts
  morning: RoutineCounts
  evening: RoutineCounts
}

export interface StepProgress {
  id: string
  product: string
  routine: 'MORNING' | 'EVENING'
  state: RoutineState
  completedAt: string | null
  instructions?: string
  amount?: string | null
  frequency?: string
}

export interface RoutineDay {
  date: string
  plan: { id: string; title: string } | null
  steps: StepProgress[]
  counts: RoutineTotals
  feedback: string
  earlierPlans: { id: string; title: string; steps: StepProgress[]; feedback: string }[]
}

export interface PatientRoutine {
  today: string
  timeZone: string
  day: RoutineDay
  week: { date: string; counts: RoutineCounts | null }[]
}

export interface AdminRoutine {
  today: string
  timeZone: string
  from: string
  to: string
  days: RoutineDay[]
  weekly: { period: string; counts: RoutineTotals }[]
  monthly: { period: string; counts: RoutineTotals }[]
}
