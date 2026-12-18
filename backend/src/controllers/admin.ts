import type { Request, Response } from 'express'
import {
  adminRecordId, appointmentFilters, appointmentStatusUpdate, callbackFilters,
  callbackStatusUpdate, messageFilters, messageReadUpdate,
} from '../schemas/admin.js'
import {
  adminAppointment, adminMessage, adminOverview, listAdminAppointments, listAdminCallbacks, listAdminMessages,
  updateAppointmentStatus, updateCallbackStatus, updateMessageRead,
} from '../services/admin.js'
import type { AuthUser } from '../services/auth.js'

type AdminResponse = Response<unknown, { user: AuthUser }>

export async function getOverview(_req: Request, res: AdminResponse) {
  res.json(await adminOverview(res.locals.user.id))
}

export async function getAppointments(req: Request, res: Response) {
  res.json(await listAdminAppointments(appointmentFilters.parse(req.query)))
}

export async function getAppointment(req: Request, res: Response) {
  res.json(await adminAppointment(adminRecordId.parse(req.params.id)))
}

export async function patchAppointment(req: Request, res: AdminResponse) {
  const { status } = appointmentStatusUpdate.parse(req.body)
  await updateAppointmentStatus(adminRecordId.parse(req.params.id), status, res.locals.user.id)
  res.status(204).end()
}

export async function getMessages(req: Request, res: Response) {
  res.json(await listAdminMessages(messageFilters.parse(req.query)))
}

export async function getMessage(req: Request, res: Response) {
  res.json(await adminMessage(adminRecordId.parse(req.params.id)))
}

export async function patchMessage(req: Request, res: AdminResponse) {
  const { isRead } = messageReadUpdate.parse(req.body)
  await updateMessageRead(adminRecordId.parse(req.params.id), isRead, res.locals.user.id)
  res.status(204).end()
}

export async function getCallbacks(req: Request, res: Response) {
  res.json(await listAdminCallbacks(callbackFilters.parse(req.query)))
}

export async function patchCallback(req: Request, res: AdminResponse) {
  const { status } = callbackStatusUpdate.parse(req.body)
  await updateCallbackStatus(adminRecordId.parse(req.params.id), status, res.locals.user.id)
  res.status(204).end()
}
