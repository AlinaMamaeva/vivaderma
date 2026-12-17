import { bookingSettings } from '../config/booking.js'
import { prisma } from '../config/database.js'
import type { Prisma } from '../generated/prisma/client.js'
import { HttpError } from '../middleware/errors.js'
import { clinicDateKey } from './booking-schedule.js'

const dayMs = 86_400_000
const dateValue = (key: string) => new Date(key + 'T00:00:00.000Z')
const keyValue = (value: Date) => value.toISOString().slice(0, 10)
const shift = (key: string, days: number) => keyValue(new Date(dateValue(key).getTime() + days * dayMs))
const weekStart = (key: string) => shift(key, -((dateValue(key).getUTCDay() + 6) % 7))

const stepSelect = {
  id: true, product: true, instructions: true, amount: true, frequency: true,
  routine: true, weekdays: true, repeatEveryDays: true,
} as const
const planSelect = {
  id: true, title: true, publishedAt: true,
  steps: { select: stepSelect, orderBy: [{ routine: 'asc' }, { position: 'asc' }] },
} satisfies Prisma.CarePlanSelect
type Plan = Prisma.CarePlanGetPayload<{ select: typeof planSelect }> & { starts: string }
type Step = Plan['steps'][number]

function plansFor(db: Prisma.TransactionClient, patientProfileId: string, now: Date) {
  return db.carePlan.findMany({
    where: { patientProfileId, status: { in: ['ACTIVE', 'ARCHIVED'] }, publishedAt: { lte: now } },
    select: planSelect,
    orderBy: [{ publishedAt: 'desc' }, { status: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
  })
}

function timeline(rows: Omit<Plan, 'starts'>[]): Plan[] {
  return rows.flatMap((plan) => plan.publishedAt ? [{ ...plan, starts: clinicDateKey(plan.publishedAt) }] : [])
}

function planOn(plans: Plan[], day: string) {
  return plans.find((plan) => plan.starts <= day)
}

function scheduled(step: Step, plan: Plan, day: string) {
  const date = dateValue(day)
  if (step.repeatEveryDays) {
    const elapsedDays = (date.getTime() - dateValue(plan.starts).getTime()) / dayMs
    return elapsedDays % step.repeatEveryDays === 0
  }
  return step.weekdays.includes(date.getUTCDay())
}

type State = 'completed' | 'incomplete' | 'unscheduled' | 'unreported'
type Counts = Record<State, number>
const emptyCounts = (): Counts => ({ completed: 0, incomplete: 0, unscheduled: 0, unreported: 0 })

function counted(steps: { state: State; routine: Step['routine'] }[]) {
  const counts = { all: emptyCounts(), morning: emptyCounts(), evening: emptyCounts() }
  for (const { state, routine } of steps) {
    counts.all[state]++
    counts[routine === 'MORNING' ? 'morning' : 'evening'][state]++
  }
  return counts
}

function byDate<T extends { routineDate: Date }>(rows: T[]) {
  const result = new Map<string, T[]>()
  for (const row of rows) {
    const day = keyValue(row.routineDate)
    const group = result.get(day)
    if (group) group.push(row)
    else result.set(day, [row])
  }
  return result
}

async function readDays(patientProfileId: string, from: string, to: string, now: Date, detailDay?: string) {
  const where = { patientProfileId, routineDate: { gte: dateValue(from), lte: dateValue(to) } }
  const [rows, reports, feedback] = await prisma.$transaction([
    plansFor(prisma, patientProfileId, now),
    prisma.routineCompletion.findMany({
      where,
      select: { carePlanId: true, carePlanStepId: true, routineDate: true, completed: true, completedAt: true },
    }),
    prisma.routineFeedback.findMany({
      where, select: { carePlanId: true, routineDate: true, text: true },
    }),
  ], { isolationLevel: 'RepeatableRead' })
  const plans = timeline(rows)
  const reportsByDate = byDate(reports)
  const feedbackByDate = byDate(feedback)

  const days = []
  for (let date = from; date <= to; date = shift(date, 1)) {
    const plan = planOn(plans, date)
    const dayReports = reportsByDate.get(date) ?? []
    const dayFeedback = feedbackByDate.get(date) ?? []
    const recorded = new Map(dayReports.map((report) => [report.carePlanStepId, report]))
    const steps = (plan?.steps ?? []).map((step) => {
      const report = recorded.get(step.id)
      const state: State = plan && scheduled(step, plan, date)
        ? report ? (report.completed ? 'completed' : 'incomplete') : 'unreported'
        : 'unscheduled'
      return {
        id: step.id, product: step.product, routine: step.routine, state, completedAt: report?.completedAt ?? null,
        ...(date === detailDay ? { instructions: step.instructions, amount: step.amount, frequency: step.frequency } : {}),
      }
    })
    const earlierIds = new Set([...dayReports, ...dayFeedback].map(({ carePlanId }) => carePlanId))
    earlierIds.delete(plan?.id ?? '')
    const earlierPlans = plans.filter(({ id }) => earlierIds.has(id)).map((earlier) => ({
      id: earlier.id, title: earlier.title, feedback: dayFeedback.find(({ carePlanId }) => carePlanId === earlier.id)?.text ?? '',
      steps: earlier.steps.flatMap((step) => {
        const report = recorded.get(step.id)
        return report ? [{ id: step.id, product: step.product, routine: step.routine,
          state: report.completed ? 'completed' as const : 'incomplete' as const, completedAt: report.completedAt }] : []
      }),
    }))
    days.push({
      date, plan: plan ? { id: plan.id, title: plan.title } : null, steps, counts: counted(steps),
      feedback: dayFeedback.find(({ carePlanId }) => carePlanId === plan?.id)?.text ?? '',
      earlierPlans,
    })
  }
  return days
}

async function ownedProfile(userId: string) {
  const profile = await prisma.patientProfile.findUnique({ where: { userId }, select: { id: true } })
  if (!profile) throw new HttpError(404, 'PATIENT_NOT_FOUND', 'Patient profile not found.')
  return profile.id
}

function rejectFuture(date: string, today: string) {
  if (date > today) throw new HttpError(400, 'FUTURE_ROUTINE_DATE', 'Choose today or an earlier date in the clinic time zone.')
}

export async function readPatientRoutine(userId: string, requested?: string) {
  const now = new Date()
  const today = clinicDateKey(now)
  const selected = requested ?? today
  rejectFuture(selected, today)
  const start = weekStart(selected)
  const end = shift(start, 6)
  const days = await readDays(await ownedProfile(userId), start, end < today ? end : today, now, selected)
  const elapsed = new Map(days.map((day) => [day.date, day]))
  return {
    today, timeZone: bookingSettings.timeZone, day: elapsed.get(selected),
    week: Array.from({ length: 7 }, (_, offset) => {
      const date = shift(start, offset)
      return { date, counts: elapsed.get(date)?.counts.all ?? null }
    }),
  }
}

function summarize(days: Awaited<ReturnType<typeof readDays>>, group: (date: string) => string) {
  const periods = new Map<string, ReturnType<typeof counted>>()
  for (const day of days) {
    const key = group(day.date)
    const total = periods.get(key) ?? counted([])
    for (const routine of ['all', 'morning', 'evening'] as const) {
      for (const state of ['completed', 'incomplete', 'unscheduled', 'unreported'] as const) {
        total[routine][state] += day.counts[routine][state]
      }
    }
    periods.set(key, total)
  }
  return [...periods].map(([period, counts]) => ({ period, counts }))
}

export async function readAdminRoutine(patientProfileId: string, requestedFrom?: string, requestedTo?: string) {
  const now = new Date()
  const today = clinicDateKey(now)
  const to = requestedTo ?? today
  const from = requestedFrom ?? shift(to, -29)
  rejectFuture(to, today)
  if (from > to || (dateValue(to).getTime() - dateValue(from).getTime()) / dayMs >= 93) {
    throw new HttpError(400, 'INVALID_ROUTINE_RANGE', 'Choose a date range of up to 93 days.')
  }
  const exists = await prisma.patientProfile.findUnique({ where: { id: patientProfileId }, select: { id: true } })
  if (!exists) throw new HttpError(404, 'PATIENT_NOT_FOUND', 'Patient profile not found.')
  const days = await readDays(patientProfileId, from, to, now)
  return {
    today, from, to, timeZone: bookingSettings.timeZone, days: [...days].reverse(),
    weekly: summarize(days, weekStart), monthly: summarize(days, (date) => date.slice(0, 7)),
  }
}

async function withPlanOnDay<T>(userId: string, date: string, update: (tx: Prisma.TransactionClient, profileId: string, plan: Plan, now: Date) => Promise<T>) {
  const profileId = await ownedProfile(userId)
  return prisma.$transaction(async (tx) => {
    // Serialize schedule selection with plan publication and other updates for this patient.
    await tx.$queryRaw`SELECT id FROM patient_profiles WHERE id = ${profileId}::uuid FOR UPDATE`
    const now = new Date()
    rejectFuture(date, clinicDateKey(now))
    const plan = planOn(timeline(await plansFor(tx, profileId, now)), date)
    if (!plan) throw new HttpError(409, 'NO_ROUTINE_PLAN', 'There was no published care plan on this date.')
    return update(tx, profileId, plan, now)
  })
}

export function reportStep(userId: string, date: string, stepId: string, completed: boolean) {
  return withPlanOnDay(userId, date, async (tx, patientProfileId, plan, now) => {
    const step = plan.steps.find(({ id }) => id === stepId)
    if (!step) throw new HttpError(404, 'ROUTINE_STEP_NOT_FOUND', 'Step not found for this date.')
    if (!scheduled(step, plan, date)) throw new HttpError(400, 'UNSCHEDULED_STEP', 'This step is not scheduled for the selected date.')

    const identity = { patientProfileId, carePlanStepId: stepId, routineDate: dateValue(date) }
    const where = { patientProfileId_carePlanStepId_routineDate: identity }
    const existing = await tx.routineCompletion.findUnique({ where, select: { completed: true } })
    if (existing?.completed === completed) return
    const fields = { completed, completedAt: completed ? now : null }
    await tx.routineCompletion.upsert({
      where, create: { ...identity, carePlanId: plan.id, ...fields }, update: fields, select: { completed: true },
    })
  })
}

export function reportFeedback(userId: string, date: string, expectedPlanId: string, text: string) {
  return withPlanOnDay(userId, date, async (tx, patientProfileId, plan) => {
    if (plan.id !== expectedPlanId) {
      throw new HttpError(409, 'ROUTINE_PLAN_CHANGED', 'This day’s care plan changed. Reload the tracker before submitting feedback.')
    }
    const identity = { patientProfileId, carePlanId: plan.id, routineDate: dateValue(date) }
    if (!text) {
      await tx.routineFeedback.deleteMany({ where: identity })
      return
    }

    const where = { patientProfileId_carePlanId_routineDate: identity }
    await tx.routineFeedback.upsert({ where, create: { ...identity, text }, update: { text }, select: { routineDate: true } })
  })
}
