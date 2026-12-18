import type { TranscriptionResponse } from '@live-translation/shared'
import type { RequestHandler } from 'express'
import { env } from '../config/env.js'
import { readUpload, UploadError } from '../transcription/upload.js'
import type { TranscriptionProvider } from '../transcription/whisper.js'

export function transcriptions(provider: TranscriptionProvider): RequestHandler {
  let busy = false
  return async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const origin = req.get('origin')
    if (
      (origin !== undefined && origin !== env.CLIENT_ORIGIN) ||
      !['localhost', '127.0.0.1', '[::1]', env.HOST].includes(req.hostname)
    ) {
      res.status(403).json({ error: 'Forbidden' })
      return
    }
    if (busy) {
      res.status(429).json({ error: 'Transcription busy' })
      return
    }

    busy = true
    const controller = new AbortController()
    const disconnect = () => controller.abort()
    res.once('close', disconnect)
    let timeout: NodeJS.Timeout | undefined
    try {
      const { audio, language } = await readUpload(req, env.MAX_AUDIO_BYTES, controller.signal)
      if (controller.signal.aborted) return

      timeout = setTimeout(() => controller.abort(), env.WHISPER_TIMEOUT_MS)
      const start = performance.now()
      const text = await provider.transcribe(audio, language, controller.signal)
      const durationMs = Math.round(performance.now() - start)
      if (!res.destroyed) res.json({ text, language, durationMs } satisfies TranscriptionResponse)
    } catch (error) {
      if (res.destroyed) return
      if (error instanceof UploadError) {
        res.status(error.status).json({ error: error.message })
      } else if (!timeout) {
        res.status(400).json({ error: 'Invalid multipart upload' })
      } else if (controller.signal.aborted) {
        res.status(504).json({ error: 'Transcription timed out' })
      } else {
        res.status(502).json({ error: 'Transcription failed' })
      }
    } finally {
      clearTimeout(timeout)
      res.off('close', disconnect)
      busy = false
    }
  }
}
