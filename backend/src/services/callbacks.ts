import { randomUUID } from 'node:crypto'
import { prisma } from '../config/database.js'
import { HttpError } from '../middleware/errors.js'
import type { CallbackInput } from '../schemas/callback.js'
import { callbackBinding } from './notification-senders.js'

export async function createCallback(input: CallbackInput, env = process.env) {
  try {
    const alerts = (['email', 'sms'] as const).map(channel => {
      const policyHash = callbackBinding(channel, env)
      return policyHash
        ? { channel, policyHash, deliveryKey: randomUUID(), deliveryState: 'PENDING' as const }
        : { channel, deliveryState: 'QUARANTINED' as const }
    })
    return await prisma.customerRequest.create({
      data: {
        name: input.name, phone: input.phone, email: input.email,
        kind: 'callback', callbackStatus: 'PENDING',
        notifications: { create: alerts },
      },
      select: { id: true },
    })
  } catch {
    throw new HttpError(500, 'CALLBACK_SAVE_FAILED', 'We could not save your request. Please try again.')
  }
}
