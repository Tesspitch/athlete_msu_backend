import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { hashPassword } from '../src/modules/auth/password.js'

if (!process.stdin.isTTY) {
  console.error('เปิดคำสั่งนี้ใน terminal แบบโต้ตอบเพื่อกรอกรหัสผ่านแบบซ่อน')
  process.exitCode = 1
} else {
  // Suppress terminal echo while readline collects the password.
  const muted = new Writable({ write(_chunk, _encoding, callback) { callback() } })
  const prompt = createInterface({ input: process.stdin, output: muted, terminal: true })
  process.stderr.write('รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร มีตัวพิมพ์เล็ก ตัวพิมพ์ใหญ่ และตัวเลข): ')
  try {
    const password = await prompt.question('')
    process.stderr.write('\n')
    if ([...password].length < 8 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password) || Buffer.byteLength(password, 'utf8') > 128) {
      console.error('ใช้รหัสผ่านอย่างน้อย 8 ตัวอักษร มีตัวพิมพ์เล็ก ตัวพิมพ์ใหญ่ ตัวเลข และไม่เกิน 128 ไบต์')
      process.exitCode = 1
    } else {
      console.log(await hashPassword(password))
    }
  } finally {
    prompt.close()
  }
}
