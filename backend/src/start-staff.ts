// Deploy only with this entry point. A missing setting must not enable the full API.
import { staffPortal } from './config/environment.js'
if (!staffPortal || process.env.NODE_ENV !== 'production') throw new Error('Staff portal startup denied')
await import('./index.js')
