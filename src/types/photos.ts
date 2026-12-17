export const photoTypes = {
  BEFORE: 'Before',
  AFTER: 'After',
  PROGRESS: 'Progress',
} as const

export const photoAngles = {
  FRONT: 'Front',
  LEFT_SIDE: 'Left side',
  RIGHT_SIDE: 'Right side',
  OTHER: 'Other',
} as const

export type PhotoType = keyof typeof photoTypes
export type PhotoAngle = keyof typeof photoAngles

export interface PatientPhoto {
  id: string
  photoDate: string
  type: PhotoType
  angle: PhotoAngle
  description: string | null
  status: 'DRAFT' | 'PUBLISHED'
  source: 'PATIENT' | 'CLINIC'
  visitDate: string | null
  createdAt: string
  publishedAt: string | null
}

export interface PhotoUpload {
  photoDate: string
  type: PhotoType
  angle: PhotoAngle
  description: string
  visitRecordId?: string
}

export const submissionStatuses = {
  PENDING_REVIEW: 'Pending Review',
  REVIEWED: 'Reviewed',
  ADDED_TO_TIMELINE: 'Added to Timeline',
} as const

export interface PhotoSubmission {
  id: string
  angle: PhotoAngle
  comments: string | null
  createdAt: string
  status: keyof typeof submissionStatuses
  timelinePhotoId: string | null
}
