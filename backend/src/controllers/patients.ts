import type { Request, Response } from 'express'
import { adminHistoryQuery, adminProfileInput, clinicProfileInput, patientHistoryQuery, patientListQuery, patientProfileInput, profileId } from '../schemas/patients.js'
import { createClinicProfile, findPatientProfiles, getPatientOverview, getPatientProfile, listProfileAppointments, updateAdminProfile, updateOwnProfile } from '../services/patients.js'
import type { AuthUser } from '../services/auth.js'

type AccountResponse = Response<unknown, { user: AuthUser; sessionId: string }>

export async function getAdminProfiles(req: Request, res: Response) {
  res.json(await findPatientProfiles(patientListQuery.parse(req.query)))
}

export async function postAdminProfile(req: Request, res: AccountResponse) {
  res.status(201).json(await createClinicProfile(clinicProfileInput.parse(req.body), res.locals.user.id))
}

export async function getAdminProfile(req: Request, res: Response) {
  res.json(await getPatientProfile({ id: profileId.parse(req.params.id) }))
}

export async function getAdminPatientOverview(req: Request, res: Response) {
  res.json(await getPatientOverview(profileId.parse(req.params.id)))
}

export async function patchAdminProfile(req: Request, res: AccountResponse) {
  res.json(await updateAdminProfile(profileId.parse(req.params.id), adminProfileInput.parse(req.body), res.locals.user.id, res.locals.sessionId))
}

export async function getAdminPatientAppointments(req: Request, res: Response) {
  const filters = adminHistoryQuery.parse(req.query)
  const profile = await getPatientProfile({ id: profileId.parse(req.params.id) })
  res.json(await listProfileAppointments(profile.id, filters))
}

export async function getOwnProfile(_req: Request, res: AccountResponse) {
  res.json(await getPatientProfile({ userId: res.locals.user.id }))
}

export async function patchOwnProfile(req: Request, res: AccountResponse) {
  res.json(await updateOwnProfile(res.locals.user.id, patientProfileInput.parse(req.body)))
}

export async function getOwnAppointments(req: Request, res: AccountResponse) {
  const filters = patientHistoryQuery.parse(req.query)
  const profile = await getPatientProfile({ userId: res.locals.user.id })
  res.json(await listProfileAppointments(profile.id, filters, filters.period, filters.record))
}
