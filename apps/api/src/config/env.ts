import { existsSync } from 'node:fs'
import { loadEnvFile } from 'node:process'
import { z } from 'zod'

const envFile = new URL('../../.env', import.meta.url)
if (existsSync(envFile)) loadEnvFile(envFile)

const httpOrigin = z
  .string()
  .regex(/^https?:\/\/[^\s/?#@\\]+$/i)
  .pipe(z.url())
  .transform(value => new URL(value).origin)

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.union([z.ipv4(), z.literal('localhost')]).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CLIENT_ORIGIN: httpOrigin.default('http://localhost:5173'),
  WHISPER_BASE_URL: httpOrigin.default('http://127.0.0.1:8080'),
  WHISPER_TIMEOUT_MS: z.coerce.number().int().min(1).max(120_000).default(15_000),
  MAX_AUDIO_BYTES: z.coerce
    .number()
    .int()
    .min(46)
    .max(16 * 1024 * 1024)
    .default(2 * 1024 * 1024),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
})

const result = schema.safeParse(process.env)
if (!result.success) {
  const fields = result.error.issues.map(issue => issue.path.join('.'))
  throw new Error(`Invalid environment variables: ${fields.join(', ')}`)
}

export const env = result.data
