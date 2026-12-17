import { prisma } from '../config/database.js'
import { HttpError } from '../middleware/errors.js'
import type { ContactInput } from '../schemas/contact.js'

export async function saveContactMessage(input: ContactInput) {
  try {
    return await prisma.contactMessage.create({
      data: input,
      select: { id: true },
    })
  } catch (error) {
    console.error('Failed to save contact message:', error instanceof Error ? error.name : 'Unknown error')
    throw new HttpError(500, 'CONTACT_SAVE_FAILED', 'We could not save your message. Please try again.')
  }
}
