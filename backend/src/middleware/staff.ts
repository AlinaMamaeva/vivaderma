import type { RequestHandler } from 'express'
import { randomUUID } from 'node:crypto'
import { prisma } from '../config/database.js'
import type { StaffRole } from '../generated/prisma/client.js'
import { HttpError } from './errors.js'
import { diagnostic } from '../logging.js'

// A new endpoint receives no staff permission until explicitly listed.
export const matrix =
{
  "DELETE /admin/patients/:patientId/invitations/:id": "identity",
  "DELETE /admin/shop/products/:id": "shop",
  "DELETE /admin/shop/products/:id/images/:imageId": "shop",
  "GET /admin/appointments": "schedule",
  "GET /admin/appointments/:id": "schedule",
  "GET /admin/appointments/:id/schedule": "schedule",
  "GET /admin/callbacks": "desk",
  "GET /admin/dashboard": "owner",
  "GET /admin/messages": "desk",
  "GET /admin/messages/:id": "desk",
  "GET /admin/orders": "shop",
  "GET /admin/orders/:id": "shop",
  "GET /admin/patient-messages/conversations": "care",
  "GET /admin/patient-messages/conversations/:id": "care",
  "GET /admin/patient-messages/conversations/:id/voice": "care",
  "GET /admin/patient-messages/patients": "care",
  "GET /admin/patient-messages/patients/:patientId": "care",
  "GET /admin/patients": "care",
  "GET /admin/patients/:id": "care",
  "GET /admin/patients/:id/appointments": "care",
  "GET /admin/patients/:id/overview": "care",
  "GET /admin/patients/:patientId/care-plans": "care",
  "GET /admin/patients/:patientId/invitations": "owner",
  "GET /admin/patients/:patientId/photo-submissions": "care",
  "GET /admin/patients/:patientId/photo-submissions/:id/content": "care",
  "GET /admin/patients/:patientId/photos": "care",
  "GET /admin/patients/:patientId/photos/:id/content": "care",
  "GET /admin/patients/:patientId/routine-progress": "care",
  "GET /admin/patients/:patientId/visits": "care",
  "GET /admin/settings/schedule": "owner",
  "GET /admin/settings/shipping": "owner",
  "GET /admin/shop/categories": "shop",
  "GET /admin/shop/images/:imageId": "shop",
  "GET /admin/shop/products": "shop",
  "GET /admin/shop/products/:id": "shop",
  "GET /admin/shop/products/:id/inventory": "shop",
  "GET /admin/sms": "owner",
  "GET /admin/sms/preview/:patientId": "owner",
  "GET /admin/sms/settings": "owner",
  "GET /admin/treatment-categories": "owner",
  "GET /admin/treatments": "owner",
  "GET /admin/treatments/:id/image": "owner",
  "GET /admin/writing/voice": "owner",
  "POST /admin/writing/voice": "owner",
  "GET /admin/writing": "owner",
  "GET /notifications": "care",
  "PATCH /admin/appointments/:id/schedule": "schedule",
  "PATCH /admin/appointments/:id/status": "schedule",
  "PATCH /admin/callbacks/:id/status": "desk",
  "PATCH /admin/messages/:id/read": "desk",
  "PATCH /admin/orders/:id/status": "shop",
  "PATCH /admin/patients/:id": "identity",
  "PATCH /admin/patients/:patientId/care-plans/:id": "care",
  "PATCH /admin/patients/:patientId/visits/:id": "care",
  "PATCH /admin/writing/settings": "owner",
  "POST /admin/orders/:id/refunds": "refund",
  "POST /admin/orders/:id/test-payment": "owner",
  "POST /admin/patient-messages/conversations/:id/messages": "care",
  "POST /admin/patient-messages/conversations/:id/read": "care",
  "POST /admin/patient-messages/conversations/:id/voice": "care",
  "POST /admin/patient-messages/patients/:patientId/conversation": "care",
  "POST /admin/patient-messages/patients/:patientId/verify": "identity",
  "POST /admin/patients": "care",
  "POST /admin/patients/:patientId/care-plans": "care",
  "POST /admin/patients/:patientId/care-plans/:id/publish": "care",
  "POST /admin/patients/:patientId/invitations": "identity",
  "POST /admin/patients/:patientId/invitations/:id/link": "identity",
  "POST /admin/patients/:patientId/photo-submissions/:id/add-to-timeline": "care",
  "POST /admin/patients/:patientId/photo-submissions/:id/review": "care",
  "POST /admin/patients/:patientId/photos": "care",
  "POST /admin/patients/:patientId/photos/:id/publish": "care",
  "POST /admin/patients/:patientId/visits": "care",
  "POST /admin/patients/:patientId/visits/:id/correction": "care",
  "POST /admin/patients/:patientId/visits/:id/publish": "care",
  "POST /admin/settings/schedule/preview": "owner",
  "POST /admin/shop/categories": "shop",
  "POST /admin/shop/products": "shop",
  "POST /admin/shop/products/:id/archive": "shop",
  "POST /admin/shop/products/:id/images": "shop",
  "POST /admin/shop/products/:id/inventory": "shop",
  "POST /admin/sms/:id/retry": "owner",
  "POST /admin/sms/trigger": "owner",
  "POST /admin/treatment-categories": "owner",
  "POST /admin/treatments": "owner",
  "POST /admin/writing/classify": "owner",
  "POST /admin/writing/scribe": "owner",
  "POST /admin/writing/suggestions": "owner",
  "POST /notifications/:id/read": "care",
  "POST /notifications/read-all": "care",
  "PUT /admin/settings/schedule": "owner",
  "PUT /admin/settings/shipping": "owner",
  "PUT /admin/shop/categories/:id": "shop",
  "PUT /admin/shop/products/:id": "shop",
  "PUT /admin/shop/products/:id/images/:imageId": "shop",
  "PUT /admin/shop/products/:id/images/order": "shop",
  "PUT /admin/sms/settings": "owner",
  "PUT /admin/treatment-categories/:id": "owner",
  "PUT /admin/treatments/:id": "owner",
  "PUT /admin/treatments/:id/image": "owner"
} as const
const grants: Record<StaffRole, readonly string[]> = {
  OWNER: ['owner','schedule','desk','shop','care','identity','refund','codes','staff','reset','password'],
  CLINICIAN: ['schedule','care','codes','password'],
  SHOP_MANAGER: ['shop','codes','password'],
  RECEPTIONIST: ['schedule','desk','codes','password'],
}
export function permits(role: StaffRole, permission: string) {
  return grants[role]?.includes(permission) === true
}
const patterns = Object.entries(matrix).map(([action, permission]) => ({
  action, permission, match: new RegExp('^' + action.replace(/:\w+/g, '([^/]+)') + '/?$'),
}))
export const gate: RequestHandler = async (req, res, next) => {
  if (res.locals.user.role !== 'ADMIN' && req.baseUrl.endsWith('/notifications')) return next()
  const path = req.baseUrl.slice(4) + req.path
  const route = (req.method === 'HEAD' ? 'GET' : req.method) + ' ' + path
  const rule = /[%\\]/.test(path) ? undefined : patterns.find(p => p.match.test(route))
  const target = rule?.match.exec(route)?.slice(1).reverse().find(id => /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id))
  const action = rule?.action ?? 'UNKNOWN'
  const resource = action.endsWith('/visits') && req.method === 'GET' ? 'visits_with_private_notes'
    : action.split('/').filter(v => v && !v.startsWith(':')).at(-1) ?? 'UNKNOWN'
  await authorize(res, rule?.permission ?? '', action, resource, target)
  next()
}

export async function authorize(res: import('express').Response, permission: string, action: string, resource: string, target?: string) {
  const { user, sessionId } = res.locals
  const data = { actor: user.id, action, resource, target, correlation: String(res.getHeader('X-Request-ID') ?? randomUUID()) }
  const allowed = user.role === 'ADMIN' && permits(user.staffRole, permission)
  const step = ['identity','refund','codes','staff','reset','password'].includes(permission)
  const verified = !step || (allowed && await prisma.authSession.count({ where: {
    id: sessionId, userId: user.id, verifiedFor: permission, verifiedUntil: { gt: new Date() },
  } }))
  await prisma.accessEvent.create({ data: { ...data, outcome: !allowed ? 'DENIED' : !verified ? 'STEP_REQUIRED' : 'AUTHORIZED' } })
  if (!allowed) throw new HttpError(403, 'FORBIDDEN', 'Access denied.')
  if (!verified) res.set('X-Step-Actor', user.id)
  if (!verified) throw new HttpError(403, 'STEP_' + permission, 'Verify with a new authenticator code.')
  res.once('finish', () => {
    void prisma.accessEvent.create({ data: { ...data, outcome: res.statusCode < 400 ? 'SUCCESS' : 'FAILED' } })
      .catch(() => diagnostic('api', 'INTERNAL_ERROR', 'error', { context: res }))
  })
}
