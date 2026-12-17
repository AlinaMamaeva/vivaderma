import { config } from 'dotenv'
import { environmentSchema } from '../schemas/environment.js'

config({ path: 'backend/.env', quiet: true })

const result = environmentSchema.safeParse(process.env)
if (!result.success) {
  const fields = result.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
  throw new Error(`Invalid backend configuration. ${fields.join('; ')}`)
}

export const environment = result.data
