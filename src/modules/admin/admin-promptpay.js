import { apiJson } from "../auth/request-security.js";
import { readSmallJson } from "../auth/auth-api.js";
import { createPromptPayQr } from "../payment/promptpay.js";

function normalizePromptPayId(raw) {
  if (typeof raw !== "string") return null;
  const digits = raw.replace(/[\s-]/g, "");
  if (!/^(?:0[1-9]\d{8}|\d{13}|\d{15})$/.test(digits)) return null;
  return digits;
}

function maskPromptPayId(id) {
  const digits = String(id || "");
  if (digits.length < 4) return digits;
  return `${"•".repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
}

function formatRow(row) {
  return {
    id: Number(row.id),
    displayName: row.displayName,
    promptpayIdMasked: maskPromptPayId(row.promptpayId),
    idLength: String(row.promptpayId || "").length,
    isActive: Number(row.isActive) === 1,
    createdAt: row.createdAt,
  };
}

export async function handleAdminPromptPay(request, db, currentMember, subpath) {
  if (subpath === "" && request.method === "GET") {
    const rows = await db.execute(
      `SELECT promptpay_recipient_id AS id, display_name AS displayName,
        promptpay_id AS promptpayId, is_active AS isActive,
        DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS createdAt
       FROM PromptPay_Recipient
       WHERE created_by = ?
       ORDER BY is_active DESC, promptpay_recipient_id DESC`,
      [currentMember.id],
    );
    return apiJson({ items: rows.map(formatRow) });
  }

  if (subpath === "" && request.method === "POST") {
    const input = await readSmallJson(request);
    const displayName = typeof input?.displayName === "string" ? input.displayName.trim() : "";
    const promptpayId = normalizePromptPayId(input?.promptpayId);
    if (!displayName || displayName.length > 150) {
      return apiJson({ message: "กรุณากรอกชื่อบัญชีผู้รับ (ไม่เกิน 150 ตัวอักษร)" }, 400);
    }
    if (!promptpayId) {
      return apiJson({ message: "รหัสพร้อมเพย์ต้องเป็นตัวเลข 10 หลัก (เบอร์โทร), 13 หลัก (บัตร ปชช./นิติบุคคล) หรือ 15 หลัก (e-Wallet)" }, 400);
    }
    const result = await db.execute(
      `INSERT INTO PromptPay_Recipient (display_name, promptpay_id, created_by, is_active)
       VALUES (?, ?, ?, 1)`,
      [displayName, promptpayId, currentMember.id],
      { fullResult: true },
    );
    const [created] = await db.execute(
      `SELECT promptpay_recipient_id AS id, display_name AS displayName,
        promptpay_id AS promptpayId, is_active AS isActive,
        DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS createdAt
       FROM PromptPay_Recipient
       WHERE promptpay_recipient_id = ? AND created_by = ? LIMIT 1`,
      [result.lastInsertId, currentMember.id],
    );
    return apiJson({ item: formatRow(created) }, 201);
  }

  const testQrMatch = /^\/([1-9][0-9]*)\/test-qr$/.exec(subpath);
  if (testQrMatch && request.method === "GET") {
    const recipientId = Number(testQrMatch[1]);
    const url = new URL(request.url);
    const rawAmount = url.searchParams.get("amount");
    const parsedAmount = rawAmount == null || rawAmount.trim() === "" ? 1 : Number(rawAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 99999999) {
      return apiJson({ message: "ระบุจำนวนเงินทดสอบมากกว่า 0 และไม่เกิน 99,999,999 บาท" }, 400);
    }
    const amountSatang = Math.round(parsedAmount * 100);
    if (!Number.isSafeInteger(amountSatang) || amountSatang < 1) {
      return apiJson({ message: "จำนวนเงินทดสอบต้องไม่น้อยกว่า 0.01 บาท" }, 400);
    }
    const [row] = await db.execute(
      `SELECT promptpay_recipient_id AS id, display_name AS displayName,
        promptpay_id AS promptpayId, is_active AS isActive
       FROM PromptPay_Recipient
       WHERE promptpay_recipient_id = ? AND created_by = ? LIMIT 1`,
      [recipientId, currentMember.id],
    );
    if (!row) {
      return apiJson({ message: "ไม่พบบัญชีพร้อมเพย์นี้ในรายการของคุณ" }, 404);
    }
    try {
      const qr = createPromptPayQr({ PROMPTPAY_RECIPIENT_ID: row.promptpayId }, amountSatang);
      return apiJson({
        svg: qr.svg,
        amountSatang: qr.amountSatang,
        amount: amountSatang / 100,
        currency: qr.currency,
        recipientName: row.displayName,
        promptpayIdMasked: maskPromptPayId(row.promptpayId),
      });
    } catch (err) {
      return apiJson({ message: `ไม่สามารถสร้าง QR ได้: ${err.message}` }, 400);
    }
  }

  const toggleMatch = /^\/([1-9][0-9]*)$/.exec(subpath);
  if (toggleMatch && request.method === "PATCH") {
    const recipientId = Number(toggleMatch[1]);
    const input = await readSmallJson(request);
    if (typeof input?.isActive !== "boolean") {
      return apiJson({ message: "กรุณาระบุสถานะการใช้งาน" }, 400);
    }
    const result = await db.execute(
      `UPDATE PromptPay_Recipient
       SET is_active = ?
       WHERE promptpay_recipient_id = ? AND created_by = ?`,
      [input.isActive ? 1 : 0, recipientId, currentMember.id],
      { fullResult: true },
    );
    if (result.rowsAffected !== 1) {
      return apiJson({ message: "ไม่พบบัญชีพร้อมเพย์นี้ในรายการของคุณ" }, 404);
    }
    const [updated] = await db.execute(
      `SELECT promptpay_recipient_id AS id, display_name AS displayName,
        promptpay_id AS promptpayId, is_active AS isActive,
        DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS createdAt
       FROM PromptPay_Recipient
       WHERE promptpay_recipient_id = ? AND created_by = ? LIMIT 1`,
      [recipientId, currentMember.id],
    );
    return apiJson({ item: formatRow(updated) });
  }

  return apiJson({ message: "ไม่พบเส้นทาง" }, 404);
}
