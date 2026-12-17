import { prisma } from '../config/database.js'
import { HttpError } from '../middleware/errors.js'
import type { CallbackInput } from '../schemas/callback.js'

export async function createCallback(input: CallbackInput) {
  try {
    return await prisma.customerRequest.create({
      data: {
        ...input,
        kind: 'callback',
        callbackStatus: 'PENDING',
        notifications: { create: [{ channel: 'email' }, { channel: 'sms' }] },
      },
      select: { id: true },
    })
  } catch (error) {
    console.error('Failed to save callback:', error instanceof Error ? error.name : 'Unknown error')
    throw new HttpError(500, 'CALLBACK_SAVE_FAILED', 'We could not save your request. Please try again.')
  }
}
