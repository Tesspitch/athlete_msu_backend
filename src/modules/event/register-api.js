import { apiJson } from "../auth/request-security.js";
import { imageExtension, imageTypes } from "../media/image-file.js";
import { AdminInputError, integerId } from "../admin/event-input.js";
import { calculateAge, matchAgeGroup } from "./age-group.js";
import { nextBibNumber } from "./bib.js";
import { verifySlipWithSlipXPay } from "../payment/slipxpay.js";

const maxSlipBytes = 5 * 1024 * 1024;

export async function handleEventRegister(request, env, db, member, eventUuid) {
  if (request.method !== "POST") {
    return apiJson({ message: "ไม่รองรับวิธีเรียกนี้" }, 405);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return apiJson({ message: "รูปแบบข้อมูลไม่ถูกต้อง (ต้องเป็น multipart/form-data)" }, 400);
  }

  const distanceId = String(form.get("distanceId") ?? "").trim();
  const profileId = String(form.get("profileId") ?? "").trim();
  const acceptedTerms = String(form.get("acceptedTerms") ?? "") === "true";
  const payLater = String(form.get("payLater") ?? "") === "true";
  const slipEntry = form.get("slip");
  let selectedSizesMap = {};
  const rawSelectedSizes = form.get("selectedSizes");
  if (typeof rawSelectedSizes === "string" && rawSelectedSizes.trim()) {
    try {
      const parsedSizes = JSON.parse(rawSelectedSizes);
      if (parsedSizes && typeof parsedSizes === "object" && !Array.isArray(parsedSizes)) {
        selectedSizesMap = parsedSizes;
      }
    } catch {
      return apiJson({ message: "ข้อมูลไซส์ของที่ระลึกไม่ถูกต้อง" }, 400);
    }
  }

  if (!integerId.test(distanceId)) {
    return apiJson({ message: "กรุณาเลือกระยะวิ่ง" }, 400);
  }
  if (!integerId.test(profileId)) {
    return apiJson({ message: "กรุณาเลือกข้อมูลผู้สมัคร (DataPack)" }, 400);
  }
  if (!acceptedTerms) {
    return apiJson({ message: "กรุณายอมรับกติกาการแข่งขันก่อนส่งใบสมัคร" }, 400);
  }

  try {
    const [eventRows, distanceRows, profileRows, ageGroupRows, accessoryRows] = await Promise.all([
      db.execute(
        `SELECT e.evt_id AS id, e.evt_name AS title, e.event_status AS status,
          e.promptpay_recipient_id AS promptpayRecipientId,
          pr.display_name AS recipientDisplayName,
          pr.promptpay_id AS recipientPromptpayId,
          pr.is_active AS recipientIsActive,
          COALESCE(d.age_calc_rule, 'YEAR_DIFF') AS ageCalcRule,
          DATE_FORMAT(DATE_ADD(d.start_at, INTERVAL 7 HOUR), '%Y-%m-%dT%H:%i') AS startsAt,
          CASE
            WHEN e.event_status <> 'PUBLISHED' THEN 'CLOSED'
            WHEN UTC_TIMESTAMP() < d.regis_start THEN 'UPCOMING'
            WHEN d.regis_end IS NOT NULL AND UTC_TIMESTAMP() > d.regis_end THEN 'CLOSED'
            ELSE 'OPEN'
          END AS registrationState
        FROM \`Event\` e
        JOIN Event_Detail d ON d.evt_id = e.evt_id
        LEFT JOIN PromptPay_Recipient pr ON pr.promptpay_recipient_id = e.promptpay_recipient_id
        WHERE e.evt_uuid = ? LIMIT 1`,
        [eventUuid],
      ),
      db.execute(
        `SELECT i.evt_item_id AS id, i.evt_id AS eventId, i.distance AS name, i.price, i.capacity, i.capacity_count AS registeredCount
        FROM Event_Item i
        JOIN \`Event\` e ON e.evt_id = i.evt_id
        WHERE e.evt_uuid = ? AND i.evt_item_id = ? LIMIT 1`,
        [eventUuid, distanceId],
      ),
      db.execute(
        `SELECT memdp_id AS id, nid, gender_id AS genderId, DATE_FORMAT(birthday, '%Y-%m-%d') AS birthday
        FROM Member_DataPack WHERE memdp_id = ? AND mem_id = ? LIMIT 1`,
        [profileId, member.id],
      ),
      db.execute(
        `SELECT ag.age_group_id AS id, ag.gender_id AS genderId, ag.group_name AS name,
          ag.min_age AS minAge, ag.max_age AS maxAge
        FROM Event_Item_AgeGroup ag
        JOIN Event_Item i ON i.evt_item_id = ag.evt_item_id
        JOIN \`Event\` e ON e.evt_id = i.evt_id
        WHERE e.evt_uuid = ? AND ag.evt_item_id = ?
        ORDER BY ag.sort_order, ag.age_group_id`,
        [eventUuid, distanceId],
      ),
      db.execute(
        `SELECT a.evt_item_acc_id AS accId, a.acc_name AS accName,
          ao.acc_size_id AS accSizeId, s.size_name AS sizeName
        FROM Event_Item_Acc a
        JOIN Event_Item i ON i.evt_item_id = a.event_item_id
        JOIN \`Event\` e ON e.evt_id = i.evt_id
        LEFT JOIN Event_Item_Acc_Size ao ON ao.evt_item_acc_id = a.evt_item_acc_id
        LEFT JOIN Size s ON s.size_id = ao.size_id
        WHERE e.evt_uuid = ? AND a.event_item_id = ?
        ORDER BY a.evt_item_acc_id, s.sort_order, s.size_id`,
        [eventUuid, distanceId],
      ),
    ]);

    const event = eventRows[0];
    if (!event || event.status !== "PUBLISHED") {
      return apiJson({ message: "ไม่พบกิจกรรมที่เปิดรับสมัคร" }, 404);
    }
    if (event.registrationState === "UPCOMING") {
      return apiJson({ code: "REGISTRATION_NOT_OPEN", message: "ยังไม่ถึงวันและเวลาเปิดรับสมัครของกิจกรรมนี้" }, 409);
    }
    if (event.registrationState !== "OPEN") {
      return apiJson({ code: "REGISTRATION_CLOSED", message: "กิจกรรมนี้ปิดรับสมัครแล้ว" }, 409);
    }
    const distance = distanceRows[0];
    if (!distance) {
      return apiJson({ message: "ไม่พบระยะวิ่งที่เลือกในกิจกรรมนี้" }, 404);
    }
    const profile = profileRows[0];
    if (!profile) {
      return apiJson({ message: "ไม่พบข้อมูลผู้สมัครในบัญชีของคุณ" }, 404);
    }

    const accById = new Map();
    for (const row of accessoryRows) {
      const key = String(row.accId);
      if (!accById.has(key)) {
        accById.set(key, { accId: Number(row.accId), name: row.accName, sizeMap: new Map() });
      }
      if (row.sizeName && row.accSizeId != null) {
        accById.get(key).sizeMap.set(String(row.sizeName), Number(row.accSizeId));
      }
    }
    const resolvedAccessories = [];
    for (const acc of accById.values()) {
      if (acc.sizeMap.size > 0) {
        const chosen = typeof selectedSizesMap[String(acc.accId)] === "string"
          ? selectedSizesMap[String(acc.accId)].trim()
          : "";
        if (!chosen || !acc.sizeMap.has(chosen)) {
          return apiJson(
            { message: `กรุณาเลือกไซส์สำหรับ “${acc.name}” ให้ถูกต้อง` },
            400,
          );
        }
        resolvedAccessories.push({
          accId: acc.accId,
          accSizeId: acc.sizeMap.get(chosen),
        });
      } else {
        resolvedAccessories.push({
          accId: acc.accId,
          accSizeId: null,
        });
      }
    }

    const cleanNid = String(profile.nid || "").trim();
    const existingRegis = await db.execute(
      `SELECT r.evt_regis_id
       FROM Event_Regis r
       JOIN Member_DataPack dp ON dp.memdp_id = r.memdp_id
       WHERE r.evt_item_id = ?
         AND r.regis_status NOT IN ('CANCELLED', 'EXPIRED')
         AND (r.memdp_id = ? OR (? <> '' AND dp.nid = ?))
       LIMIT 1`,
      [distanceId, profile.id, cleanNid, cleanNid],
    );
    if (existingRegis.length > 0) {
      return apiJson(
        {
          code: "DUPLICATE_REGISTRATION",
          message: `ผู้สมัครรายนี้ได้ลงสมัครในระยะ ${distance.name} ไปแล้ว`,
        },
        409,
      );
    }

    let matchedAgeGroup = null;
    if (ageGroupRows.length > 0) {
      const age = calculateAge(profile.birthday, event.startsAt, event.ageCalcRule || "YEAR_DIFF");
      matchedAgeGroup = matchAgeGroup(
        ageGroupRows.map((g) => ({
          id: String(g.id),
          genderId: g.genderId == null ? null : String(g.genderId),
          name: g.name,
          minAge: g.minAge == null ? null : Number(g.minAge),
          maxAge: g.maxAge == null ? null : Number(g.maxAge),
        })),
        profile.genderId == null ? null : String(profile.genderId),
        age,
      );
      if (!matchedAgeGroup) {
        return apiJson(
          { message: `ผู้สมัครมีอายุหรือเพศไม่ตรงกับรุ่นอายุที่เปิดรับสำหรับระยะ ${distance.name}` },
          400,
        );
      }
    }

    const amount = Number(distance.price || 0);
    const isFree = amount <= 0;

    let slipObjectKey = null;
    let slipStatus = "PENDING";
    let paymentStatusName = isFree ? "FREE" : (payLater ? "PENDING" : "UNDER_REVIEW");
    let regisStatus = isFree ? "CONFIRMED" : "PENDING_PAYMENT";
    let verification = null;

    if (!isFree && !payLater) {
      if (!slipEntry || typeof slipEntry === "string" || typeof slipEntry.arrayBuffer !== "function") {
        return apiJson({ message: "กรุณาแนบรูปสลิปการโอนเงิน" }, 400);
      }
      if (slipEntry.size > maxSlipBytes) {
        return apiJson({ message: "ไฟล์สลิปต้องมีขนาดไม่เกิน 5 MB" }, 413);
      }
      const bytes = new Uint8Array(await slipEntry.arrayBuffer());
      const ext = imageExtension(bytes);
      if (!ext) {
        return apiJson({ message: "รองรับเฉพาะไฟล์สลิป JPG, PNG หรือ WebP" }, 415);
      }
      const mimeType = imageTypes[ext];

      const expectedRecipient =
        Number(event.recipientIsActive) === 1 &&
        (event.recipientPromptpayId || event.recipientDisplayName)
          ? {
              promptpayId: event.recipientPromptpayId,
              displayName: event.recipientDisplayName,
            }
          : null;

      verification = await verifySlipWithSlipXPay(env, {
        bytes,
        mimeType,
        filename: `slip.${ext}`,
        expectedAmount: amount,
        expectedRecipient,
      });

      if (verification.duplicate) {
        return apiJson(
          { code: "DUPLICATE_SLIP", message: "สลิปนี้ถูกใช้งานไปแล้ว กรุณาแนบสลิปใหม่" },
          409,
        );
      }

      if (verification.reason === "AMOUNT_MISMATCH") {
        const foundText =
          verification.slipAmount != null
            ? ` (พบ ฿${verification.slipAmount.toLocaleString("th-TH")} แต่ต้องชำระ ฿${amount.toLocaleString("th-TH")})`
            : "";
        return apiJson(
          { message: `ยอดเงินในสลิปไม่ตรงกับค่าสมัคร${foundText}` },
          400,
        );
      }

      const needsManualRecipientReview = Boolean(
        verification.slipAuthentic && verification.recipientMatches === false,
      );
      const isTransientError =
        !verification.configured ||
        verification.reason === "REQUEST_ERROR" ||
        String(verification.reason || "").startsWith("HTTP_5");

      if (verification.verified) {
        slipStatus = "APPROVED";
        paymentStatusName = "PAID";
        regisStatus = "CONFIRMED";
      } else if (needsManualRecipientReview || isTransientError) {
        slipStatus = "PENDING";
        paymentStatusName = "UNDER_REVIEW";
        regisStatus = "PENDING_PAYMENT";
      } else {
        return apiJson(
          { message: "สลิปไม่ผ่านการตรวจสอบ กรุณาตรวจสอบรูปสลิปและแนบใหม่" },
          400,
        );
      }

      slipObjectKey = `slips/${crypto.randomUUID()}.${ext}`;
      if (env.PAYMENT_SLIPS) {
        await env.PAYMENT_SLIPS.put(slipObjectKey, bytes, {
          httpMetadata: { contentType: mimeType },
        });
      } else {
        console.warn("[register] PAYMENT_SLIPS R2 binding is not configured; stored key only.");
      }
    }

    const tx = await db.begin();
    let registrationId;
    let assignedBib = null;
    try {
      const dupInTx = await tx.execute(
        `SELECT r.evt_regis_id
         FROM Event_Regis r
         JOIN Member_DataPack dp ON dp.memdp_id = r.memdp_id
         WHERE r.evt_item_id = ?
           AND r.regis_status NOT IN ('CANCELLED', 'EXPIRED')
           AND (r.memdp_id = ? OR (? <> '' AND dp.nid = ?))
         LIMIT 1 FOR UPDATE`,
        [distanceId, profile.id, cleanNid, cleanNid],
      );
      if (dupInTx.length > 0) {
        throw new AdminInputError(`ผู้สมัครรายนี้ได้ลงสมัครในระยะ ${distance.name} ไปแล้ว`, 409);
      }

      const capacityUpdate = await tx.execute(
        `UPDATE Event_Item
         SET capacity_count = capacity_count + 1, update_at = UTC_TIMESTAMP()
         WHERE evt_item_id = ? AND (capacity IS NULL OR capacity_count < capacity)`,
        [distanceId],
        { fullResult: true },
      );
      if (!capacityUpdate.rowsAffected) {
        throw new AdminInputError("ระยะวิ่งนี้มีผู้สมัครเต็มโควตาแล้ว", 409);
      }

      const statusRows = await tx.execute(
        "SELECT status_id FROM Payment_Status WHERE status = ? LIMIT 1",
        [paymentStatusName],
      );
      if (!statusRows.length) {
        throw new AdminInputError("ยังไม่ได้ตั้งค่า Payment_Status ในฐานข้อมูล", 503);
      }

      const bibNumber =
        regisStatus === "CONFIRMED" ? await nextBibNumber(tx, event.id) : null;
      assignedBib = bibNumber;

      const regisResult = await tx.execute(
        `INSERT INTO Event_Regis (memdp_id, evt_item_id, bib_number, regis_status, age_group_id, create_at)
         VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
        [profileId, distanceId, bibNumber, regisStatus, matchedAgeGroup ? Number(matchedAgeGroup.id) : null],
        { fullResult: true },
      );
      registrationId = regisResult.lastInsertId;

      for (const accItem of resolvedAccessories) {
        await tx.execute(
          `INSERT INTO Regis_Item_Acc (evt_regis_id, evt_item_acc_id, acc_size_id, quantity)
           VALUES (?, ?, ?, 1)`,
          [registrationId, accItem.accId, accItem.accSizeId],
        );
      }

      const verifyAtClause = paymentStatusName === "PAID" || paymentStatusName === "FREE" ? "UTC_TIMESTAMP()" : "NULL";
      const paymentResult = await tx.execute(
        `INSERT INTO Payment (event_regis_id, status_id, verify_by, amount, verify_at, promptpay_recipient_id)
         VALUES (?, ?, NULL, ?, ${verifyAtClause}, ?)`,
        [
          registrationId,
          statusRows[0].status_id,
          amount.toFixed(2),
          event.promptpayRecipientId == null ? null : Number(event.promptpayRecipientId),
        ],
        { fullResult: true },
      );
      const paymentId = paymentResult.lastInsertId;

      if (!isFree && slipObjectKey) {
        await tx.execute(
          `INSERT INTO Slip (payment_id, slip_object_key, status, create_at)
           VALUES (?, ?, ?, UTC_TIMESTAMP())`,
          [paymentId, slipObjectKey, slipStatus],
        );
      }

      await tx.commit();
    } catch (error) {
      await tx.rollback().catch(() => {});
      if (slipObjectKey && env.PAYMENT_SLIPS) {
        await env.PAYMENT_SLIPS.delete(slipObjectKey).catch(() => {});
      }
      throw error;
    }

    let message = "ส่งใบสมัครสำเร็จ";
    if (isFree) {
      message = "ยืนยันการสมัครเรียบร้อยแล้ว";
    } else if (payLater) {
      message = "บันทึกใบสมัครเรียบร้อยแล้ว สามารถกลับมาชำระเงินได้ที่หน้าโปรไฟล์";
    } else if (paymentStatusName === "PAID") {
      message = "สลิปผ่านการตรวจสอบ ยืนยันการสมัครเรียบร้อยแล้ว";
    } else if (verification?.recipientMatches === false) {
      message = "ส่งใบสมัครและแนบสลิปเรียบร้อยแล้ว อยู่ระหว่างให้ผู้จัดงานตรวจสอบข้อมูลบัญชีผู้รับ";
    } else {
      message = "ส่งใบสมัครและแนบสลิปเรียบร้อยแล้ว อยู่ระหว่างรอตรวจสอบ";
    }

    return apiJson(
      {
        registrationId: String(registrationId),
        bibNumber: assignedBib,
        registrationStatus: regisStatus,
        paymentStatus: paymentStatusName,
        verified: Boolean(verification?.verified),
        verifyReason: verification?.reason ?? (isFree ? "FREE" : (payLater ? "PAY_LATER" : null)),
        ageGroupName: matchedAgeGroup?.name ?? null,
        message,
      },
      201,
    );
  } catch (error) {
    if (error instanceof AdminInputError) {
      return apiJson({ message: error.message }, error.status);
    }
    console.error("[register] failed:", error?.code ?? "", error?.message ?? String(error));
    return apiJson({ message: "ส่งใบสมัครไม่สำเร็จ กรุณาลองใหม่อีกครั้ง" }, 503);
  }
}

export async function handleRegistrationPay(request, env, db, member, registrationId) {
  if (request.method !== "POST") {
    return apiJson({ message: "ไม่รองรับวิธีเรียกนี้" }, 405);
  }
  if (!integerId.test(String(registrationId))) {
    return apiJson({ message: "ไม่พบรายการสมัคร" }, 404);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return apiJson({ message: "รูปแบบข้อมูลไม่ถูกต้อง (ต้องเป็น multipart/form-data)" }, 400);
  }
  const slipEntry = form.get("slip");
  if (!slipEntry || typeof slipEntry === "string" || typeof slipEntry.arrayBuffer !== "function") {
    return apiJson({ message: "กรุณาแนบรูปสลิปการโอนเงิน" }, 400);
  }
  if (slipEntry.size > maxSlipBytes) {
    return apiJson({ message: "ไฟล์สลิปต้องมีขนาดไม่เกิน 5 MB" }, 413);
  }

  try {
    const [row] = await db.execute(
      `SELECT r.evt_regis_id AS id, r.regis_status AS registrationStatus, r.bib_number AS bibNumber,
        i.evt_id AS eventId,
        p.payment_id AS paymentId, p.amount, ps.status AS paymentStatus,
        e.promptpay_recipient_id AS promptpayRecipientId,
        pr.display_name AS recipientDisplayName,
        pr.promptpay_id AS recipientPromptpayId,
        pr.is_active AS recipientIsActive,
        e.event_status AS eventStatus,
        CASE
          WHEN e.event_status <> 'PUBLISHED' THEN 'CLOSED'
          WHEN UTC_TIMESTAMP() < ed.regis_start THEN 'UPCOMING'
          WHEN ed.regis_end IS NOT NULL AND UTC_TIMESTAMP() > ed.regis_end THEN 'CLOSED'
          ELSE 'OPEN'
        END AS registrationState
       FROM Event_Regis r
       JOIN Member_DataPack dp ON dp.memdp_id = r.memdp_id
       JOIN Event_Item i ON i.evt_item_id = r.evt_item_id
       JOIN \`Event\` e ON e.evt_id = i.evt_id
       JOIN Event_Detail ed ON ed.evt_id = e.evt_id
       LEFT JOIN PromptPay_Recipient pr ON pr.promptpay_recipient_id = e.promptpay_recipient_id
       LEFT JOIN (SELECT event_regis_id, MAX(payment_id) AS payment_id FROM Payment GROUP BY event_regis_id) lp
         ON lp.event_regis_id = r.evt_regis_id
       LEFT JOIN Payment p ON p.payment_id = lp.payment_id
       LEFT JOIN Payment_Status ps ON ps.status_id = p.status_id
       WHERE r.evt_regis_id = ? AND dp.mem_id = ?
       LIMIT 1`,
      [registrationId, member.id],
    );

    if (!row) return apiJson({ message: "ไม่พบรายการสมัครในบัญชีของคุณ" }, 404);
    if (row.registrationState === "UPCOMING") {
      return apiJson({ code: "REGISTRATION_NOT_OPEN", message: "ยังไม่ถึงวันและเวลาเปิดรับสมัครของกิจกรรมนี้" }, 409);
    }
    if (row.registrationState !== "OPEN") {
      return apiJson({ code: "REGISTRATION_CLOSED", message: "หมดเวลารับสมัคร/ชำระเงินของกิจกรรมนี้แล้ว" }, 409);
    }
    if (row.registrationStatus !== "PENDING_PAYMENT") {
      return apiJson({ message: "รายการนี้ไม่อยู่ในสถานะรอชำระเงิน" }, 409);
    }
    const amount = Number(row.amount || 0);
    if (amount <= 0) {
      return apiJson({ message: "รายการนี้ไม่มีค่าสมัคร" }, 400);
    }
    if (row.paymentStatus && !["PENDING", "REJECTED"].includes(row.paymentStatus)) {
      return apiJson({ message: "รายการนี้มีการส่งหลักฐานการชำระเงินแล้ว" }, 409);
    }

    const bytes = new Uint8Array(await slipEntry.arrayBuffer());
    const ext = imageExtension(bytes);
    if (!ext) {
      return apiJson({ message: "รองรับเฉพาะไฟล์สลิป JPG, PNG หรือ WebP" }, 415);
    }
    const mimeType = imageTypes[ext];

    const expectedRecipient =
      Number(row.recipientIsActive) === 1 &&
      (row.recipientPromptpayId || row.recipientDisplayName)
        ? {
            promptpayId: row.recipientPromptpayId,
            displayName: row.recipientDisplayName,
          }
        : null;

    const verification = await verifySlipWithSlipXPay(env, {
      bytes,
      mimeType,
      filename: `slip.${ext}`,
      expectedAmount: amount,
      expectedRecipient,
    });
    if (verification.duplicate) {
      return apiJson(
        { code: "DUPLICATE_SLIP", message: "สลิปนี้ถูกใช้งานไปแล้ว กรุณาแนบสลิปใหม่" },
        409,
      );
    }

    if (verification.reason === "AMOUNT_MISMATCH") {
      const foundText =
        verification.slipAmount != null
          ? ` (พบ ฿${verification.slipAmount.toLocaleString("th-TH")} แต่ต้องชำระ ฿${amount.toLocaleString("th-TH")})`
          : "";
      return apiJson(
        { message: `ยอดเงินในสลิปไม่ตรงกับค่าสมัคร${foundText}` },
        400,
      );
    }

    const needsManualRecipientReview = Boolean(
      verification.slipAuthentic && verification.recipientMatches === false,
    );
    const isTransientError =
      !verification.configured ||
      verification.reason === "REQUEST_ERROR" ||
      String(verification.reason || "").startsWith("HTTP_5");

    if (!verification.verified && !needsManualRecipientReview && !isTransientError) {
      return apiJson(
        { message: "สลิปไม่ผ่านการตรวจสอบ กรุณาตรวจสอบรูปสลิปและแนบใหม่" },
        400,
      );
    }

    const slipStatus = verification.verified ? "APPROVED" : "PENDING";
    const paymentStatusName = verification.verified ? "PAID" : "UNDER_REVIEW";
    const regisStatus = verification.verified ? "CONFIRMED" : "PENDING_PAYMENT";

    const slipObjectKey = `slips/${crypto.randomUUID()}.${ext}`;
    if (env.PAYMENT_SLIPS) {
      await env.PAYMENT_SLIPS.put(slipObjectKey, bytes, {
        httpMetadata: { contentType: mimeType },
      });
    }

    const tx = await db.begin();
    let updatedBib = row.bibNumber || null;
    try {
      const statusRows = await tx.execute(
        "SELECT status_id FROM Payment_Status WHERE status = ? LIMIT 1",
        [paymentStatusName],
      );
      if (!statusRows.length) {
        throw new AdminInputError("ยังไม่ได้ตั้งค่า Payment_Status ในฐานข้อมูล", 503);
      }

      let paymentId = row.paymentId;
      const verifyAtClause = paymentStatusName === "PAID" ? "UTC_TIMESTAMP()" : "NULL";
      const recipientIdParam =
        row.promptpayRecipientId == null ? null : Number(row.promptpayRecipientId);
      if (paymentId) {
        await tx.execute(
          `UPDATE Payment
           SET status_id = ?, verify_by = NULL, verify_at = ${verifyAtClause}, promptpay_recipient_id = COALESCE(?, promptpay_recipient_id)
           WHERE payment_id = ?`,
          [statusRows[0].status_id, recipientIdParam, paymentId],
        );
      } else {
        const payResult = await tx.execute(
          `INSERT INTO Payment (event_regis_id, status_id, verify_by, amount, verify_at, promptpay_recipient_id)
           VALUES (?, ?, NULL, ?, ${verifyAtClause}, ?)`,
          [
            registrationId,
            statusRows[0].status_id,
            amount.toFixed(2),
            recipientIdParam,
          ],
          { fullResult: true },
        );
        paymentId = payResult.lastInsertId;
      }

      await tx.execute(
        `INSERT INTO Slip (payment_id, slip_object_key, status, create_at)
         VALUES (?, ?, ?, UTC_TIMESTAMP())`,
        [paymentId, slipObjectKey, slipStatus],
      );

      if (regisStatus !== row.registrationStatus) {
        const bibNumber =
          regisStatus === "CONFIRMED" && !row.bibNumber
            ? await nextBibNumber(tx, row.eventId)
            : row.bibNumber || null;
        updatedBib = bibNumber;
        await tx.execute(
          "UPDATE Event_Regis SET regis_status = ?, bib_number = ?, update_at = UTC_TIMESTAMP() WHERE evt_regis_id = ?",
          [regisStatus, bibNumber, registrationId],
        );
      }

      await tx.commit();
    } catch (error) {
      await tx.rollback().catch(() => {});
      if (env.PAYMENT_SLIPS) {
        await env.PAYMENT_SLIPS.delete(slipObjectKey).catch(() => {});
      }
      throw error;
    }

    const message =
      paymentStatusName === "PAID"
        ? "สลิปผ่านการตรวจสอบ ยืนยันการสมัครเรียบร้อยแล้ว"
        : verification.recipientMatches === false
          ? "ส่งสลิปเรียบร้อยแล้ว อยู่ระหว่างให้ผู้จัดงานตรวจสอบข้อมูลบัญชีผู้รับ"
          : "ส่งสลิปเรียบร้อยแล้ว อยู่ระหว่างรอตรวจสอบ";

    return apiJson({
      registrationId: String(registrationId),
      bibNumber: updatedBib,
      registrationStatus: regisStatus,
      paymentStatus: paymentStatusName,
      verified: verification.verified,
      verifyReason: verification.reason,
      message,
    });
  } catch (error) {
    if (error instanceof AdminInputError) {
      return apiJson({ message: error.message }, error.status);
    }
    console.error("[register-pay] failed:", error?.code ?? "", error?.message ?? String(error));
    return apiJson({ message: "ส่งสลิปไม่สำเร็จ กรุณาลองใหม่อีกครั้ง" }, 503);
  }
}
