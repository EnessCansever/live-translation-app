import { Busboy } from '@fastify/busboy'
import { supportedLanguageSchema, type SupportedLanguage } from '@live-translation/shared'
import type { Request } from 'express'
import { isSupportedWav } from './wav.js'

type Upload = { audio: Buffer; language: SupportedLanguage }

export class UploadError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export function readUpload(req: Request, maxBytes: number, signal: AbortSignal): Promise<Upload> {
  const invalid = new UploadError(400, 'Expected one WAV file and one language (tr or en)')
  const oversized = new UploadError(413, 'Audio upload too large')
  const bodyLimit = maxBytes + 16 * 1024
  const contentType = req.headers['content-type']
  if (!contentType || !req.is('multipart/form-data') || req.headers['content-encoding']) {
    throw new UploadError(415, 'Expected multipart/form-data')
  }
  if (Number(req.headers['content-length']) > bodyLimit) throw oversized

  return new Promise((resolve, reject) => {
    const parser = new Busboy({
      headers: { 'content-type': contentType },
      limits: {
        files: 1,
        fields: 1,
        parts: 2,
        fileSize: maxBytes,
        fieldSize: 2,
        headerSize: 4096,
        headerPairs: 12,
      },
    })
    let received = 0
    let language: SupportedLanguage | undefined
    const chunks: Buffer[] = []

    function cleanup() {
      clearTimeout(timer)
      req.off('data', count)
      req.off('error', fail)
      signal.removeEventListener('abort', fail)
      req.unpipe(parser)
    }
    function fail(error: unknown) {
      cleanup()
      req.resume()
      reject(error instanceof UploadError ? error : invalid)
    }
    function count(chunk: Buffer) {
      received += chunk.length
      if (received > bodyLimit) fail(oversized)
    }
    const timer = setTimeout(() => fail(new UploadError(408, 'Upload timed out')), 15_000)
    signal.addEventListener('abort', fail, { once: true })
    req.once('error', fail)
    parser.on('error', fail)
    parser.on('partsLimit', fail)
    parser.on('filesLimit', fail)
    parser.on('fieldsLimit', fail)
    parser.on('field', (name, value, nameTruncated, truncated) => {
      const parsed = supportedLanguageSchema.safeParse(value)
      if (name !== 'language' || nameTruncated || truncated || !parsed.success) return fail(invalid)
      language = parsed.data
    })
    parser.on('file', (name, stream) => {
      stream.on('error', fail)
      stream.on('limit', () => fail(oversized))
      if (name !== 'file') {
        stream.resume()
        return fail(invalid)
      }
      stream.on('data', (chunk: Buffer) => chunks.push(chunk))
    })
    parser.once('finish', () => {
      cleanup()
      if (!language || !chunks.length) return reject(invalid)
      const audio = Buffer.concat(chunks)
      if (!isSupportedWav(audio))
        return reject(new UploadError(400, 'Expected PCM16 mono 16 kHz WAV'))
      resolve({ audio, language })
    })
    req.on('data', count)
    req.pipe(parser)
  })
}
