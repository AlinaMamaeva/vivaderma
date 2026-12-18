import type { ErrorRequestHandler, RequestHandler } from 'express'
import { types } from 'node:util'
import { ZodError } from 'zod'
import { Prisma } from '../generated/prisma/client.js'
import { diagnostic } from '../logging.js'

// Only application-authored public messages belong here, never exception text.
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

export const notFound: RequestHandler = (_req, _res, next) => {
  next(new HttpError(404, 'NOT_FOUND', 'Endpoint not found.'))
}

function internalError() {
  return new HttpError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.')
}

function publicError(error: unknown) {
  if (types.isProxy(error)) return internalError()
  if (error instanceof HttpError) return error
  if (error instanceof ZodError) return new HttpError(400, 'INVALID_REQUEST', 'Invalid request data.')
  if (error instanceof SyntaxError && 'status' in error && error.status === 400) {
    return new HttpError(400, 'INVALID_JSON', 'Invalid JSON body.')
  }
  if (error instanceof Error && 'status' in error && error.status === 413) {
    return new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.')
  }
  return internalError()
}

export const handleError: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  if (res.headersSent) {
    // Express's default handler would print the original exception and stack.
    diagnostic('api', 'RESPONSE_INTERRUPTED', 'error', { context: res })
    res.destroy()
    return
  }
  try {
    const { status, code, message } = publicError(error)
    if (code === 'INTERNAL_ERROR' && !types.isProxy(error) && error instanceof Prisma.PrismaClientKnownRequestError) {
      diagnostic('database', error.code, 'error', { context: res, status })
    } else {
      diagnostic('api', code, status >= 500 ? 'error' : 'warn', { context: res, status })
    }
    res.status(status).json({ error: { code, message } })
  } catch {
    // A throwing property on an unknown exception must not escape into finalhandler.
    diagnostic('api', 'INTERNAL_ERROR', 'error', { context: res, status: 500 })
    if (res.headersSent) res.destroy()
    else res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' } })
  }
}
