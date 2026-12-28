import { apiJson } from "../auth/request-security.js";
import { AdminInputError, integerId } from "../admin/event-input.js";

const CANCELLABLE_PAYMENT_STATUSES = new Set(["PENDING", "REJECTED"]);

/**
 * Cancels a PENDING_PAYMENT registration (only if payment is unpaid or rejected,
 * never UNDER_REVIEW / PAID / FREE) and atomically releases 1 unit of capacity_count.
 *
 * @param {object} db - TiDB serverless connection
 * @param {object} opts
 * @param {string|number} opts.registrationId
 * @param {number|null} [opts.memberId] - If set, restricts cancellation to this member's DataPack.
 * @param {string|null} [opts.eventUuid] - If set, restricts cancellation to this event UUID.
 * @param {number|null} [opts.eventOwnerId] - If set, restricts cancellation to events owned by this member.
 */
export async function cancelPendingRegistration(
  db,
  { registrationId, memberId = null, eventUuid = null, eventOwnerId = null },
) {
  if (!integerId.test(String(registrationId))) {
    return apiJson({ message: "ไม่พบรายการสมัคร" }, 404);
  }

  const conditions = ["r.evt_regis_id = ?"];
  const params = [String(registrationId)];
  if (memberId != null) {
    conditions.push("dp.mem_id = ?");
    params.push(memberId);
  }
  if (eventUuid != null) {
    conditions.push("e.evt_uuid = ?");
    params.push(eventUuid);
  }
  if (eventOwnerId != null) {
    conditions.push("e.mem_id = ?");
    params.push(eventOwnerId);
  }

  try {
    const tx = await db.begin();
    let updatedItemId = null;
    try {
      const [row] = await tx.execute(
        `SELECT r.evt_regis_id AS id,
                r.evt_item_id AS distanceId,
                r.regis_status AS registrationStatus,
                ps.status AS paymentStatus
         FROM Event_Regis r
         JOIN Member_DataPack dp ON dp.memdp_id = r.memdp_id
         JOIN Event_Item i ON i.evt_item_id = r.evt_item_id
         JOIN \`Event\` e ON e.evt_id = i.evt_id
         LEFT JOIN (
           SELECT event_regis_id, MAX(payment_id) AS payment_id
           FROM Payment
           GROUP BY event_regis_id
         ) lp ON lp.event_regis_id = r.evt_regis_id
         LEFT JOIN Payment p ON p.payment_id = lp.payment_id
         LEFT JOIN Payment_Status ps ON ps.status_id = p.status_id
         WHERE ${conditions.join(" AND ")}
         LIMIT 1 FOR UPDATE`,
        params,
      );

      if (!row) {
        throw new AdminInputError("ไม่พบรายการสมัคร", 404);
      }
      if (row.registrationStatus !== "PENDING_PAYMENT") {
        throw new AdminInputError(
          "สามารถยกเลิกได้เฉพาะใบสมัครที่ยังอยู่ในสถานะรอชำระเงินเท่านั้น",
          409,
        );
      }
      if (
        row.paymentStatus != null &&
        !CANCELLABLE_PAYMENT_STATUSES.has(row.paymentStatus)
      ) {
        throw new AdminInputError(
          row.paymentStatus === "UNDER_REVIEW"
            ? "ใบสมัครนี้มีการส่งสลิปรอตรวจสอบแล้ว ไม่สามารถยกเลิกได้"
            : "ไม่สามารถยกเลิกใบสมัครที่ชำระเงินแล้วได้",
          409,
        );
      }

      const cancelResult = await tx.execute(
        `UPDATE Event_Regis
         SET regis_status = 'CANCELLED', update_at = UTC_TIMESTAMP()
         WHERE evt_regis_id = ? AND regis_status = 'PENDING_PAYMENT'`,
        [row.id],
        { fullResult: true },
      );
      if (!cancelResult.rowsAffected) {
        throw new AdminInputError("สถานะใบสมัครมีการเปลี่ยนแปลง กรุณารีเฟรชและลองใหม่", 409);
      }

      updatedItemId = row.distanceId;
      await tx.execute(
        `UPDATE Event_Item
         SET capacity_count = GREATEST(0, capacity_count - 1), update_at = UTC_TIMESTAMP()
         WHERE evt_item_id = ?`,
        [updatedItemId],
      );

      await tx.commit();
    } catch (error) {
      await tx.rollback().catch(() => {});
      throw error;
    }

    return apiJson({
      registrationId: String(registrationId),
      registrationStatus: "CANCELLED",
      message: "ยกเลิกใบสมัครและคืนโควตาเรียบร้อยแล้ว",
    });
  } catch (error) {
    if (error instanceof AdminInputError) {
      return apiJson({ message: error.message }, error.status);
    }
    console.error("[cancel-regis] failed:", error?.code ?? "", error?.message ?? String(error));
    return apiJson({ message: "ยกเลิกใบสมัครไม่สำเร็จ กรุณาลองใหม่อีกครั้ง" }, 503);
  }
}
