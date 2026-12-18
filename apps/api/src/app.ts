import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import { env } from './config/env.js'
import { errorHandler } from './middleware/error-handler.js'
import { notFound } from './middleware/not-found.js'
import { health } from './routes/health.js'
import { transcriptions } from './routes/transcriptions.js'
import { whisperProvider } from './transcription/whisper.js'

export const app = express()

app.disable('x-powered-by')
app.use(helmet())
app.use(cors({ origin: [env.CLIENT_ORIGIN] }))
app.post('/api/transcriptions', transcriptions(whisperProvider(env.WHISPER_BASE_URL)))
app.use(express.json({ limit: '100kb' }))
app.get('/health', health)
app.use(notFound)
app.use(errorHandler)
