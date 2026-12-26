import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

export function readAdminPreviewEnv() {
  try {
    const values = parseEnv(readFileSync(new URL('../.env', import.meta.url), 'utf8'))
    return {
      DATABASE_URL: values.DATABASE_URL?.trim() ?? '',
      DATABASE_USERNAME: values.DATABASE_USERNAME?.trim() ?? '',
      DATABASE_PASSWORD: values.DATABASE_PASSWORD ?? '',
      APP_ORIGIN: values.APP_ORIGIN?.trim() ?? '',
      TURNSTILE_SITE_KEY: values.TURNSTILE_SITE_KEY?.trim() ?? '',
      TURNSTILE_SECRET_KEY: values.TURNSTILE_SECRET_KEY?.trim() ?? '',
      SESSION_SECRET: values.SESSION_SECRET?.trim() ?? '',
      GOOGLE_CLIENT_ID: values.GOOGLE_CLIENT_ID?.trim() ?? '',
      GOOGLE_CLIENT_SECRET: values.GOOGLE_CLIENT_SECRET?.trim() ?? '',
      GOOGLE_REDIRECT_URI: values.GOOGLE_REDIRECT_URI?.trim() ?? '',
      SLIPXPAY_API_KEY: values.SLIPXPAY_API_KEY?.trim() ?? '',
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return { DATABASE_URL: '' }
  }
}
