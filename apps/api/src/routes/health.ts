import type { HealthResponse } from '@live-translation/shared'
import type { RequestHandler } from 'express'

export const health: RequestHandler = (_req, res) => {
  res.json({ status: 'ok' } satisfies HealthResponse)
}
