import { apiJson } from "../auth/request-security.js";
import { isAdmin } from "../auth/sessions.js";
import { imageExtension, imageTypes } from "../media/image-file.js";
import { AdminInputError, integerId, uuidPattern } from "./event-input.js";
import { nextBibNumber } from "../event/bib.js";

const maxSlipBytes = 8 * 1024 * 1024;
const decisions = {
  approve: {
    slipStatus: "APPROVED",
    paymentStatus: "PAID",
    registrationStatus: "CONFIRMED",
  },
  reject: {
    slipStatus: "REJECTED",
    paymentStatus: "REJECTED",
    registrationStatus: "PENDING_PAYMENT",
  },
};

async function readSlipImage(env, key, headerOnly = false) {
  if (!env.PAYMENT_SLIPS)
    throw new AdminInputError("ยังไม่ได้เชื่อมพื้นที่เก็บสลิป", 503);
  const object = headerOnly
    ? await env.PAYMENT_SLIPS.head(key)
    : await env.PAYMENT_SLIPS.get(key);
  if (!object) throw new AdminInputError("ไม่พบไฟล์สลิปในพื้นที่จัดเก็บ", 404);
  if (object.size > maxSlipBytes)
    throw new AdminInputError("ไฟล์สลิปต้องมีขนาดไม่เกิน 8 MB", 413);
  if (headerOnly) return { bytes: null, type: object.httpMetadata?.contentType || null };
  const bytes = new Uint8Array(await object.arrayBuffer());
  const extension = imageExtension(bytes);
  if (!extension)
    throw new AdminInputError("เปิดดูได้เฉพาะสลิป JPG, PNG และ WebP", 415);
  return { bytes, type: imageTypes[extension] };
}

async function serveSlip(db, env, eventId, registrationId, slipId, ownerId) {
  const [slip] = await db.execute(
    ownerId == null
      ? `SELECT s.slip_object_key AS objectKey
         FROM Slip s JOIN Payment p ON p.payment_id = s.payment_id
         JOIN Event_Regis r ON r.evt_regis_id = p.event_regis_id
         JOIN Event_Item i ON i.evt_item_id = r.evt_item_id JOIN \`Event\` e ON e.evt_id = i.evt_id
         WHERE e.evt_uuid = ? AND r.evt_regis_id = ? AND s.slip_id = ?`
      : `SELECT s.slip_object_key AS objectKey
         FROM Slip s JOIN Payment p ON p.payment_id = s.payment_id
         JOIN Event_Regis r ON r.evt_regis_id = p.event_regis_id
         JOIN Event_Item i ON i.evt_item_id = r.evt_item_id JOIN \`Event\` e ON e.evt_id = i.evt_id
         WHERE e.evt_uuid = ? AND e.mem_id = ? AND r.evt_regis_id = ? AND s.slip_id = ?`,
    ownerId == null
      ? [eventId, registrationId, slipId]
      : [eventId, ownerId, registrationId, slipId],
  );
  if (!slip) throw new AdminInputError("ไม่พบสลิปของใบสมัครนี้", 404);
  const { bytes, type } = await readSlipImage(env, slip.objectKey);
  return new Response(bytes, {
    headers: {
      "Content-Type": type,
      "Cache-Control": "private, no-store",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "Content-Security-Policy":
        "default-src 'none'; frame-ancestors 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function reviewSlip(
  db,
  env,
  eventId,
  registrationId,
  slipId,
  ownerId,
  reviewerId,
  decision,
) {
  const tx = await db.begin();
  try {
    const [registration] = await tx.execute(
      ownerId == null
        ? `SELECT r.regis_status AS status, r.bib_number AS bibNumber, i.evt_id AS eventId
           FROM Event_Regis r
           JOIN Event_Item i ON i.evt_item_id = r.evt_item_id
           JOIN \`Event\` e ON e.evt_id = i.evt_id
           WHERE r.evt_regis_id = ? AND e.evt_uuid = ? FOR UPDATE`
        : `SELECT r.regis_status AS status, r.bib_number AS bibNumber, i.evt_id AS eventId
           FROM Event_Regis r
           JOIN Event_Item i ON i.evt_item_id = r.evt_item_id
           JOIN \`Event\` e ON e.evt_id = i.evt_id
           WHERE r.evt_regis_id = ? AND e.evt_uuid = ? AND e.mem_id = ? FOR UPDATE`,
      ownerId == null
        ? [registrationId, eventId]
        : [registrationId, eventId, ownerId],
    );
    if (!registration)
      throw new AdminInputError("ไม่พบใบสมัครของกิจกรรมนี้", 404);
    const [payment] = await tx.execute(
      `SELECT p.payment_id AS id, p.amount,
        (SELECT ps.status FROM Payment_Status ps WHERE ps.status_id = p.status_id) AS status
      FROM Payment p
      WHERE p.event_regis_id = ? ORDER BY p.payment_id DESC LIMIT 1 FOR UPDATE`,
      [registrationId],
    );
    if (!payment) throw new AdminInputError("ไม่พบรายการชำระเงิน", 404);
    const [slip] = await tx.execute(
      `SELECT slip_id AS id, status, slip_object_key AS objectKey
      FROM Slip WHERE payment_id = ? ORDER BY slip_id DESC LIMIT 1 FOR UPDATE`,
      [payment.id],
    );
    if (!slip || String(slip.id) !== slipId)
      throw new AdminInputError(
        "มีการเปลี่ยนสลิป กรุณาเปิดรายการล่าสุดก่อนตรวจ",
        409,
      );

    if (
      slip.status === decision.slipStatus &&
      payment.status === decision.paymentStatus &&
      registration.status === decision.registrationStatus
    ) {
      await tx.commit();
      return decision;
    }
    if (
      slip.status !== "PENDING" ||
      payment.status !== "UNDER_REVIEW" ||
      registration.status !== "PENDING_PAYMENT" ||
      !(Number(payment.amount) > 0)
    ) {
      throw new AdminInputError(
        "รายการนี้ไม่อยู่ในสถานะรอตรวจ กรุณาเปิดข้อมูลล่าสุด",
        409,
      );
    }
    if (decision.slipStatus === "APPROVED")
      await readSlipImage(env, slip.objectKey, true);
    const statuses = await tx.execute(
      "SELECT status_id FROM Payment_Status WHERE status = ? LIMIT 2",
      [decision.paymentStatus],
    );
    if (statuses.length !== 1)
      throw new AdminInputError("กรุณาตรวจข้อมูลสถานะชำระเงินในฐานข้อมูล", 503);

    await tx.execute("UPDATE Slip SET status = ? WHERE slip_id = ?", [
      decision.slipStatus,
      slipId,
    ]);
    await tx.execute(
      `UPDATE Payment SET status_id = ?, verify_by = ?, verify_at = UTC_TIMESTAMP()
      WHERE payment_id = ?`,
      [statuses[0].status_id, reviewerId, payment.id],
    );
    let bibNumber = registration.bibNumber || null;
    if (decision.registrationStatus !== registration.status) {
      if (decision.registrationStatus === "CONFIRMED" && !bibNumber) {
        bibNumber = await nextBibNumber(tx, registration.eventId);
      }
      await tx.execute(
        "UPDATE Event_Regis SET regis_status = ?, bib_number = ?, update_at = UTC_TIMESTAMP() WHERE evt_regis_id = ?",
        [decision.registrationStatus, bibNumber, registrationId],
      );
    }
    await tx.commit();
    return { ...decision, bibNumber };
  } catch (error) {
    await tx.rollback().catch(() => {});
    throw error;
  }
}

export async function handleSlipReview(
  request,
  env,
  db,
  member,
  [eventId, registrationId, slipId, action],
) {
  if (
    !uuidPattern.test(eventId) ||
    !integerId.test(registrationId) ||
    !integerId.test(slipId)
  ) {
    return apiJson({ message: "ไม่พบเส้นทาง" }, 404);
  }
  if (request.method !== (action === "image" ? "GET" : "POST")) {
    return apiJson({ message: "ไม่รองรับวิธีเรียกนี้" }, 405);
  }
  try {
    const ownerScope = isAdmin(member) ? null : member.id;
    if (action === "image")
      return await serveSlip(db, env, eventId, registrationId, slipId, ownerScope);
    return apiJson(
      await reviewSlip(
        db,
        env,
        eventId,
        registrationId,
        slipId,
        ownerScope,
        member.id,
        decisions[action],
      ),
    );
  } catch (error) {
    if (error instanceof AdminInputError)
      return apiJson({ message: error.message }, error.status);
    console.error("[slip-review] failed:", error?.code ?? "", error?.message ?? String(error));
    return apiJson({ message: "ตรวจสลิปไม่สำเร็จ กรุณาลองใหม่" }, 503);
  }
}
