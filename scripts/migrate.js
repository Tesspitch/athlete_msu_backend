// Apply a SQL migration file to the database configured in backend/.env.
// Usage: node scripts/migrate.js migrations/003_member_auth.sql
// Statements are split on ";" at line end. Errors meaning "already applied"
// (table exists / duplicate key name) are reported and skipped so reruns are safe.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { connect } from '@tidbcloud/serverless'
import { readAdminPreviewEnv } from './admin-preview-env.js'

const file = process.argv[2]
if (!file) {
  console.error('Usage: node scripts/migrate.js <migration.sql>')
  process.exit(1)
}
const env = readAdminPreviewEnv()
if (!env.DATABASE_URL) {
  console.error('DATABASE_URL is empty in backend/.env')
  process.exit(1)
}

const sql = readFileSync(resolve(file), 'utf8')
const statements = sql
  .split(/;\s*(?:\r?\n|$)/)
  .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
  .filter(Boolean)

const db = connect({
  url: env.DATABASE_URL,
  username: env.DATABASE_USERNAME || undefined,
  password: env.DATABASE_PASSWORD || undefined,
})

const alreadyApplied = /\b(1050|1061)\b|already exists|Duplicate key name/i
let failed = 0
for (const statement of statements) {
  const label = statement.split('\n')[0].slice(0, 90)
  try {
    await db.execute(statement)
    console.log(`OK    ${label}`)
  } catch (error) {
    const text = `${error.code ?? ''} ${error.message}`
    if (alreadyApplied.test(text)) {
      console.log(`SKIP  ${label} (already applied)`)
    } else {
      failed++
      console.log(`FAIL  ${label}\n      ${text}`)
    }
  }
}
process.exit(failed ? 1 : 0)
