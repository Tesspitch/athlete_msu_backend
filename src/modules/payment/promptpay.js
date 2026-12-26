import generatePayload from 'promptpay-qr'
import { renderSVG } from 'uqr'

// Payment.amount is DECIMAL(10,2).
const MAX_AMOUNT_SATANG = 9_999_999_999
const RECIPIENT_FORMAT = /^(?:0[1-9][0-9]{8}|[0-9]{13}|[0-9]{15})$/

export function createPromptPayQr(env, amountSatang) {
  if (!Number.isSafeInteger(amountSatang) || amountSatang < 1 || amountSatang > MAX_AMOUNT_SATANG) {
    throw new RangeError('PromptPay amount must be a positive integer in satang within Payment.amount precision')
  }

  const recipientId = env?.PROMPTPAY_RECIPIENT_ID
  if (typeof recipientId !== 'string' || !RECIPIENT_FORMAT.test(recipientId.trim())) {
    throw new Error('Invalid PROMPTPAY_RECIPIENT_ID configuration')
  }

  const payload = generatePayload(recipientId.trim(), { amount: amountSatang / 100 })
  return {
    svg: renderSVG(payload, { border: 4, ecc: 'M' }),
    amountSatang,
    currency: 'THB',
  }
}
