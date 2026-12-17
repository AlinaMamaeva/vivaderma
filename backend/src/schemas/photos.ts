import { z } from 'zod'
import { PatientPhotoAngle, PatientPhotoType } from '../generated/prisma/enums.js'

export const photoId = z.uuid()
export const photoInput = z.strictObject({
  photoDate: z.iso.date(),
  type: z.enum(PatientPhotoType),
  angle: z.enum(PatientPhotoAngle),
  description: z.string().trim().max(1000).refine((text) => !text.includes('\0')).optional().transform((text) => text || null),
  visitRecordId: z.uuid().optional().transform((id) => id ?? null),
})
export type PhotoInput = z.infer<typeof photoInput>

export const photoSubmissionInput = z.strictObject({
  angle: z.enum(PatientPhotoAngle),
  comments: z.string().trim().max(1000).refine((text) => !text.includes('\0')).optional().transform((text) => text || null),
})
export type PhotoSubmissionInput = z.infer<typeof photoSubmissionInput>
