import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { parseEnv } from 'node:util'
import { createPromptPayQr } from '../src/modules/payment/promptpay.js'

function parseAmountSatang(baht) {
  if (!/^[0-9]{1,8}(?:\.[0-9]{1,2})?$/.test(baht)) return null

  const [whole, fraction = ''] = baht.split('.')
  const satang = Number(whole + fraction.padEnd(2, '0'))
  return satang > 0 ? satang : null
}

const initialAmountSatang = parseAmountSatang(process.argv[2] ?? '1.00')
if (initialAmountSatang === null) {
  console.error('ระบุยอดเป็นบาทมากกว่าศูนย์ ใช้ตัวเลขไม่เกินแปดหลักและทศนิยมไม่เกินสองตำแหน่ง')
  process.exit(1)
}

const host = '127.0.0.1'
const port = 4177
const envFile = new URL('../.env', import.meta.url)

function escapeText(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function renderPreview(amountSatang) {
  if (amountSatang === null) {
    return '<p class="error" role="alert">กรอกจำนวนเงินมากกว่า 0 บาท ใช้ตัวเลขไม่เกิน 8 หลักและทศนิยมไม่เกิน 2 ตำแหน่ง เช่น 150.25</p>'
  }

  try {
    const env = parseEnv(readFileSync(envFile, 'utf8'))
    if (!env.PROMPTPAY_RECIPIENT_ID?.trim()) {
      return '<p>ใส่รหัสผู้รับที่ผูกพร้อมเพย์ใน <code>PROMPTPAY_RECIPIENT_ID</code> ในไฟล์ <code>backend/.env</code> แล้วกดสร้าง QR อีกครั้ง</p>'
    }

    const { svg } = createPromptPayQr(env, amountSatang)
    const recipientName = env.PROMPTPAY_RECIPIENT_NAME?.trim()
    const amount = new Intl.NumberFormat('th-TH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amountSatang / 100)

    return `
      <section class="payment" aria-labelledby="payment-title">
        <div class="payment-header">
          <h2 id="payment-title">ชำระผ่านพร้อมเพย์</h2>
          <span>PromptPay</span>
        </div>
        <div class="payment-body">
          <dl class="payment-details">
            <div>
              <dt>จำนวนเงิน</dt>
              <dd class="amount">${amount} <span>บาท</span></dd>
            </div>
            <div>
              <dt>ชื่อผู้รับที่ตั้งไว้</dt>
              <dd>${recipientName ? escapeText(recipientName) : '<span class="unset">ยังไม่ได้ระบุชื่อ</span>'}</dd>
            </div>
          </dl>
          <div class="qr" role="img" aria-label="QR พร้อมเพย์สำหรับสแกนทดสอบ">${svg}</div>
        </div>
        <p class="scan-note">สแกนด้วยแอปธนาคารเพื่อตรวจชื่อบัญชีจริงและยอดเงิน หากทดสอบการสแกน ให้ออกจากรายการโดยไม่กดยืนยัน</p>
      </section>`
  } catch (error) {
    if (error.code === 'ENOENT') return '<p>สร้างไฟล์ <code>backend/.env</code> จาก <code>backend/.env.example</code> แล้วรีเฟรชหน้านี้</p>'
    return '<p>สร้าง QR ไม่สำเร็จ กรุณาตรวจรูปแบบ <code>PROMPTPAY_RECIPIENT_ID</code> ใน <code>backend/.env</code></p>'
  }
}

createServer((request, response) => {
  const origin = `http://${host}:${port}`
  const url = URL.parse(request.url, origin)
  if (request.method !== 'GET' || request.headers.host !== `${host}:${port}` || url?.origin !== origin || url.pathname !== '/') {
    response.writeHead(404).end()
    return
  }

  const requestedAmount = url.searchParams.get('amount')
  const amountSatang = requestedAmount === null ? initialAmountSatang : parseAmountSatang(requestedAmount)
  const amountValue = amountSatang === null ? '' : (amountSatang / 100).toFixed(2)

  response.writeHead(amountSatang === null ? 400 : 200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  }).end(`<!doctype html>
    <html lang="th">
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>ทดสอบสแกน PromptPay</title>
      <style>
        * { box-sizing: border-box; }
        body { margin: 0; background: #f6f1ee; color: #281b1e; font: 16px/1.65 "Leelawadee UI", Tahoma, sans-serif; }
        main { width: min(520px, calc(100% - 32px)); margin: clamp(16px, 5vh, 48px) auto; padding: clamp(16px, 4vw, 28px); border: 1px solid #e5d9d6; border-radius: 22px; background: #fff; box-shadow: 0 18px 48px #2e171b12; }
        h1, h2, p, dl, dd { margin: 0; }
        .club-name { color: #a4192a; font-size: 13px; font-weight: 700; }
        h1 { margin-top: 3px; font-size: clamp(23px, 5vw, 28px); line-height: 1.4; }
        form { display: flex; flex-wrap: wrap; gap: 10px; align-items: end; margin-block: 20px; }
        label { display: grid; gap: 4px; flex: 1 1 150px; font-size: 14px; font-weight: 700; }
        input, button { min-height: 44px; border: 1px solid #b5a4a7; border-radius: 8px; padding: 8px 12px; font: inherit; }
        input { width: 100%; }
        button { cursor: pointer; background: #c22133; color: white; border-color: #c22133; font-weight: bold; }
        button:hover { background: #a4192a; }
        :focus-visible { outline: 2px solid #a4192a; outline-offset: 3px; }
        .error { color: #a4192a; }
        .payment { overflow: hidden; border: 1px solid #ded0ce; border-radius: 14px; }
        .payment-header { display: flex; flex-wrap: wrap; gap: 4px 12px; justify-content: space-between; align-items: center; padding: 12px 16px; background: #2e171b; color: #fff; }
        .payment-header h2 { font-size: 16px; }
        .payment-header span { color: #ffdce1; font-size: 13px; font-weight: 700; }
        .payment-body { padding: 16px; background: #fbf6f4; }
        .payment-details { display: grid; gap: 12px; margin-bottom: 14px; }
        .payment-details > div { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 12px; }
        .payment-details dt, .unset { color: #67555a; font-size: 14px; font-weight: 400; }
        .payment-details dd { font-weight: 700; overflow-wrap: anywhere; }
        .amount { font-size: 28px; line-height: 1.25; font-variant-numeric: tabular-nums; }
        .amount span { font-size: 14px; }
        .qr { width: min(100%, 270px); margin-inline: auto; border: 1px solid #e4d7d4; border-radius: 10px; background: #fff; }
        .qr svg { display: block; width: 100%; height: auto; }
        .scan-note { border-top: 1px solid #e4d7d4; padding: 12px 16px; color: #67555a; font-size: 14px; }
      </style>
      <main>
        <p class="club-name">ชมรมกรีฑา มมส. · MSU Athletics</p>
        <h1>ทดสอบสแกน PromptPay</h1>
        <form action="/" method="get">
          <label for="amount">จำนวนเงิน (บาท)
            <input id="amount" name="amount" type="number" inputmode="decimal" min="0.01" max="99999999.99" step="0.01" value="${amountValue}" required>
          </label>
          <button type="submit">สร้าง QR</button>
        </form>
        ${renderPreview(amountSatang)}
      </main>
    </html>`)
}).listen(port, host, () => {
  console.log(`เปิดหน้าทดสอบที่ http://${host}:${port}/`)
})
