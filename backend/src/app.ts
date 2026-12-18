import { requestCorrelation } from './logging.js'
import cors from 'cors'
import express from 'express'
import { environment } from './config/environment.js'
import { handleError, notFound } from './middleware/errors.js'
import { apiRouter } from './routes/index.js'

export const app = express()

app.disable('x-powered-by')
app.use(requestCorrelation)
app.use(cors({
  origin: environment.CORS_ORIGINS,
  credentials: true,
  exposedHeaders: ['X-Step-Actor'],
}))
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  next()
})
app.use('/api', apiRouter)
app.use(notFound)
app.use(handleError)
