import type { ErrorRequestHandler } from 'express'
import { logger } from '../logger.js'

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) return next(error)

  if (error instanceof Error && 'type' in error) {
    if (error.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON' })
      return
    }
    if (error.type === 'entity.too.large') {
      res.status(413).json({ error: 'Payload too large' })
      return
    }
  }

  logger.error('Unexpected request error')
  res.status(500).json({ error: 'Internal server error' })
}
