import { z } from 'zod'

export const messageUuid = z.uuid()
const pagination = {
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
}
export const messagingSearch = z.strictObject({
  ...pagination, search: z.string().trim().max(120).refine((value) => !value.includes('\0')).optional(),
})
export const conversationSearch = messagingSearch.extend({
  filter: z.enum(['all', 'unread']).default('all'),
})
export const notificationPage = z.strictObject({ ...pagination, filter: z.enum(['all', 'unread', 'read']).default('all') })
export const messageHistory = z.strictObject({
  before: messageUuid.optional(), limit: z.coerce.number().int().min(1).max(50).default(25),
})
export const sendMessageInput = z.strictObject({
  content: z.string().trim().min(1).max(4000).refine((value) => !value.includes('\0')),
  requestId: messageUuid,
})
export const markReadInput = z.union([
  z.strictObject({ through: messageUuid }),
  z.strictObject({ viewed: z.array(messageUuid).min(1).max(50) }),
])
export const messagingCodeInput = z.strictObject({ code: z.string().regex(/^\d{8}$/) })
