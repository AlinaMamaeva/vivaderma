import { fatal } from '../logging.js'
import { config } from 'dotenv'
import { environmentSchema } from '../schemas/environment.js'

config({ path: 'backend/.env', quiet: true })

// Express and the Prisma driver adapter have independent debug sinks that
// can include request URLs and raw parameters even with Prisma log: [].
if (process.env.DEBUG || process.env.NODE_DEBUG || process.env.NODE_DEBUG_NATIVE) {
  fatal('UNSAFE_DEBUG_CONFIGURATION')
}

const result = environmentSchema.safeParse(process.env)
if (!result.success) {
  const fields = result.error.issues.map(({ path }) => path.join('.'))
  throw new Error(`Invalid backend configuration. ${fields.join('; ')}`)
}

export const environment = result.data
