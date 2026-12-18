import { z } from 'zod'
import { supportedLanguageSchema } from './language.js'

export const transcriptionResponseSchema = z.strictObject({
  text: z.string(),
  language: supportedLanguageSchema,
  durationMs: z.number().nonnegative(),
})

export type TranscriptionResponse = z.infer<typeof transcriptionResponseSchema>
