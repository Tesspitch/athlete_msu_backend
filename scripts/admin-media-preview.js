import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'
import { readAdminPreviewEnv } from './admin-preview-env.js'

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/admin-worker.js', import.meta.url))],
  bundle: true,
  write: false,
  target: 'es2022',
  format: 'esm',
  platform: 'browser',
  external: ['node:crypto'],
})

const options = convertV4MiniflareOptions({
  host: '127.0.0.1',
  port: 8791,
  modules: true,
  compatibilityDate: '2026-12-24',
  script: outputFiles[0].text,
  r2Buckets: { EVENT_MEDIA: 'msu-event-media-preview', PAYMENT_SLIPS: 'msu-private-payment-slips-preview' },
  r2Persist: fileURLToPath(new URL('../.wrangler/admin-media', import.meta.url)),
  bindings: { LOCAL_ADMIN_PREVIEW: '1', ...readAdminPreviewEnv() },
})
const preview = new Miniflare({ ...options, telemetry: { enabled: false } })

console.log(`Admin API and R2 preview ready at ${await preview.ready}`)

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await preview.dispose()
  })
}
