import { createServer } from 'node:http'
import { app } from './app.js'
import { env } from './config/env.js'
import { logger } from './logger.js'

const server = createServer(app)
let shuttingDown = false

function shutdown(signal: NodeJS.Signals) {
  if (shuttingDown) return
  shuttingDown = true
  logger.info({ signal }, 'Stopping API')

  const timeout = setTimeout(() => {
    logger.error('API shutdown timed out')
    process.exit(1)
  }, 10_000)
  timeout.unref()

  server.close(error => {
    clearTimeout(timeout)
    if (error) {
      logger.error('API shutdown failed')
      process.exitCode = 1
      return
    }
    logger.info('API stopped')
  })
}

server.on('error', (error: NodeJS.ErrnoException) => {
  logger.fatal({ code: error.code, port: env.PORT }, 'HTTP server error')
  process.exitCode = 1
})

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

server.listen(env.PORT, env.HOST, () => {
  logger.info({ port: env.PORT }, 'API listening')
})
