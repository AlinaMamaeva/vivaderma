import { prisma } from '../config/database.js'
import { HttpError } from '../middleware/errors.js'
import type { ContactInput } from '../schemas/contact.js'

export async function saveContactMessage(input: ContactInput) {
  try {
    return await prisma.contactMessage.create({
      data: input,
      select: { id: true },
    })
  } catch {
    throw new HttpError(500, 'CONTACT_SAVE_FAILED', 'We could not save your message. Please try again.')
  }
}
