import { z } from 'zod'
import { AppointmentStatus, CallbackStatus } from '../generated/prisma/enums.js'

const pagination = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
}
const search = z.string().trim().max(120).optional()

export const appointmentFilters = z.strictObject({
  ...pagination,
  search,
  status: z.enum(AppointmentStatus).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
}).refine(({ from, to }) => !from || !to || from <= to, { message: 'Invalid date range.', path: ['to'] })
export const messageFilters = z.strictObject({
  ...pagination, search,
  status: z.enum(['READ', 'UNREAD']).optional(),
})
export const callbackFilters = z.strictObject({
  ...pagination, search,
  status: z.enum(CallbackStatus).optional(),
})

export const adminRecordId = z.uuid()
export const appointmentStatusUpdate = z.strictObject({ status: z.enum(['CONFIRMED', 'CANCELLED', 'COMPLETED']) })
export const messageReadUpdate = z.strictObject({ isRead: z.boolean() })
export const callbackStatusUpdate = z.strictObject({ status: z.enum(CallbackStatus) })

export type AppointmentFilters = z.infer<typeof appointmentFilters>
export type MessageFilters = z.infer<typeof messageFilters>
export type CallbackFilters = z.infer<typeof callbackFilters>
