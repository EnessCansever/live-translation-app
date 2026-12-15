import { z } from 'zod'

export const supportedLanguageSchema = z.enum(['en', 'tr'])
export type SupportedLanguage = z.infer<typeof supportedLanguageSchema>
