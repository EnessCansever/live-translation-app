import { transcriptionResponseSchema, type SupportedLanguage } from '@live-translation/shared'

export class TranscriptionError extends Error {
  readonly status: number
  constructor(status: number) {
    super('Transcription failed')
    this.status = status
  }
}

export async function transcribe(wav: Blob, language: SupportedLanguage, signal: AbortSignal) {
  signal.throwIfAborted()
  const body = new FormData()
  body.set('file', wav, 'segment.wav')
  body.set('language', language)
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
  const start = performance.now()
  const response = await fetch('http://127.0.0.1:4000/api/transcriptions', {
    method: 'POST',
    body,
    signal: deadline,
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
  })
  if (!response.ok) throw new TranscriptionError(response.status)
  const raw = await response.text()
  deadline.throwIfAborted()
  const roundTrip = performance.now() - start
  const parsed = transcriptionResponseSchema.safeParse(JSON.parse(raw))
  if (!parsed.success || parsed.data.language !== language) throw new TranscriptionError(0)
  return { ...parsed.data, roundTrip }
}
