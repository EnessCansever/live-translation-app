import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import { env } from './config/env.js'
import { errorHandler } from './middleware/error-handler.js'
import { notFound } from './middleware/not-found.js'
import { health } from './routes/health.js'

export const app = express()

app.disable('x-powered-by')
app.use(helmet())
app.use(cors({ origin: [env.CLIENT_ORIGIN] }))
app.use(express.json({ limit: '100kb' }))
app.get('/health', health)
app.use(notFound)
app.use(errorHandler)
