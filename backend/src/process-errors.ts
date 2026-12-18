// Load before the API dependencies. A fatal error must stop the process without
// Node printing arbitrary exception data or continuing in an unknown state.
import { fatal } from './logging.js'

process.once('uncaughtException', (_error, origin) => {
  fatal(origin === 'unhandledRejection' ? 'UNHANDLED_REJECTION' : 'UNCAUGHT_EXCEPTION')
})
process.once('unhandledRejection', () => fatal('UNHANDLED_REJECTION'))
