import type { SupportedLanguage } from '@live-translation/shared'
import { z } from 'zod'

export interface TranscriptionProvider {
  transcribe(audio: Buffer, language: SupportedLanguage, signal: AbortSignal): Promise<string>
}

const whisperResponse = z.object({ text: z.string() })

export function whisperProvider(baseUrl: string): TranscriptionProvider {
  return {
    async transcribe(audio, language, signal) {
      const body = new FormData()
      body.set('file', new Blob([new Uint8Array(audio)], { type: 'audio/wav' }), 'audio.wav')
      body.set('language', language)
      body.set('translate', 'false')
      body.set('response_format', 'json')

      const response = await fetch(new URL('/inference', baseUrl), {
        method: 'POST',
        body,
        signal,
        redirect: 'error',
      })
      if (!response.ok || !response.body) {
        await response.body?.cancel()
        throw new Error('Whisper request failed')
      }

      const chunks: Uint8Array[] = []
      let size = 0
      for await (const chunk of response.body) {
        size += chunk.byteLength
        if (size > 256 * 1024) throw new Error('Whisper response too large')
        chunks.push(chunk)
      }
      const json: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      return whisperResponse.parse(json).text.trim()
    },
  }
}
