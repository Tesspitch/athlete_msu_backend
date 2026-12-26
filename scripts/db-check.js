// Read-only diagnostic for local development. Prints schema readiness for auth
// without printing credentials or personal data.
import { connect } from '@tidbcloud/serverless'
import { readAdminPreviewEnv } from './admin-preview-env.js'

const env = readAdminPreviewEnv()
if (!env.DATABASE_URL) {
  console.error('DATABASE_URL is empty in backend/.env')
  process.exit(1)
}

let host = '(unparsed)'
let database = '(none in URL)'
try {
  const url = new URL(env.DATABASE_URL)
  host = url.hostname
  database = url.pathname.replace(/^\//, '') || '(none in URL)'
} catch {}
console.log(`host: ${host}`)
console.log(`database in URL: ${database}`)

const db = connect({
  url: env.DATABASE_URL,
  username: env.DATABASE_USERNAME || undefined,
  password: env.DATABASE_PASSWORD || undefined,
})

async function step(label, fn) {
  try {
    const value = await fn()
    console.log(`OK   ${label}${value === undefined ? '' : ': ' + JSON.stringify(value)}`)
    return value
  } catch (error) {
    console.log(`FAIL ${label}: ${error.code ?? ''} ${error.message}`)
    return null
  }
}

await step('connect + SELECT 1', async () => (await db.execute('SELECT 1 AS ok'))[0].ok)
await step('current database', async () => (await db.execute('SELECT DATABASE() AS db'))[0].db)
const tables = await step('table count', async () => {
  const rows = await db.execute(
    'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()',
  )
  return rows.map((row) => row.name)
})
if (tables) {
  console.log(`     tables (${tables.length}): ${tables.sort().join(', ')}`)
  for (const name of ['Role', 'Member', 'Member_Session', 'Auth_RateLimit']) {
    console.log(`${tables.includes(name) ? 'OK  ' : 'MISS'} table ${name}`)
  }
}
await step('Role rows', async () =>
  (await db.execute('SELECT role_id, role_name FROM `Role` ORDER BY role_id')).map(
    (r) => `${r.role_id}:${r.role_name}`,
  ),
)
await step('Member columns', async () =>
  (
    await db.execute(
      "SELECT COLUMN_NAME AS c, COLUMN_TYPE AS t, IS_NULLABLE AS n, EXTRA AS e FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Member' ORDER BY ORDINAL_POSITION",
    )
  ).map((r) => `${r.c} ${r.t}${r.n === 'NO' ? ' NOT NULL' : ''}${r.e ? ' ' + r.e : ''}`),
)
await step('Member unique keys', async () =>
  (
    await db.execute(
      "SELECT DISTINCT INDEX_NAME AS i FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Member' AND NON_UNIQUE = 0",
    )
  ).map((r) => r.i),
)
await step('Member count', async () => (await db.execute('SELECT COUNT(*) AS n FROM Member'))[0].n)
