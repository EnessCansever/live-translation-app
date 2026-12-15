import { existsSync } from 'node:fs'
import { loadEnvFile } from 'node:process'
import { z } from 'zod'

const envFile = new URL('../../.env', import.meta.url)
if (existsSync(envFile)) loadEnvFile(envFile)

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CLIENT_ORIGIN: z
    .string()
    .regex(/^https?:\/\/[^\s/?#@\\]+$/i)
    .pipe(z.url())
    .transform(value => new URL(value).origin)
    .default('http://localhost:5173'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
})

const result = schema.safeParse(process.env)
if (!result.success) {
  const fields = result.error.issues.map(issue => issue.path.join('.'))
  throw new Error(`Invalid environment variables: ${fields.join(', ')}`)
}

export const env = result.data
