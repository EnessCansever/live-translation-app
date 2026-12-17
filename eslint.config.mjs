import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import prettier from 'eslint-config-prettier/flat'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig(
  globalIgnores([
    '**/node_modules/**',
    'services/speech/.venv/**',
    '**/dist/**',
    '**/build/**',
    '**/coverage/**',
    '**/*.tsbuildinfo',
  ]),
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    extends: [tseslint.configs.recommended],
  },
  {
    files: ['apps/api/src/**/*.ts', '**/*.config.{js,mjs,cjs,ts,mts,cts}'],
    languageOptions: { globals: globals.nodeBuiltin },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    extends: [reactHooks.configs.flat.recommended],
  },
  {
    files: ['apps/web/src/**/*.tsx'],
    extends: [reactRefresh.configs.vite],
  },
  {
    files: ['packages/shared/src/**/*.ts'],
    rules: { 'no-undef': ['error', { typeof: true }] },
  },
  prettier,
)
