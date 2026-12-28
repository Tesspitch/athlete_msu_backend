import { AdminInputError, integerId } from "./event-input.js";
import { validateAgeGroups } from "../event/age-group.js";

const eventSelect = `
  SELECT e.evt_id, e.evt_uuid AS id, e.evt_name AS title, e.event_status AS status,
    e.mem_id AS ownerId, om.mem_name AS organizerName,
    e.promptpay_recipient_id AS promptpayRecipientId,
    opr.display_name AS promptpayDisplayName,
    DATE_FORMAT(COALESCE(e.update_at, e.create_at), '%Y-%m-%d %H:%i:%s') AS revision,
    l.locate_name AS location, l.lat, l.\`long\`, d.description,
    COALESCE(d.age_calc_rule, 'YEAR_DIFF') AS ageCalcRule,
    DATE_FORMAT(DATE_ADD(d.start_at, INTERVAL 7 HOUR), '%Y-%m-%dT%H:%i') AS startsAt,
    DATE_FORMAT(DATE_ADD(d.end_at, INTERVAL 7 HOUR), '%Y-%m-%dT%H:%i') AS endsAt,
    DATE_FORMAT(DATE_ADD(d.regis_start, INTERVAL 7 HOUR), '%Y-%m-%dT%H:%i') AS registrationStartsAt,
    DATE_FORMAT(DATE_ADD(d.regis_end, INTERVAL 7 HOUR), '%Y-%m-%dT%H:%i') AS registrationEndsAt
  FROM \`Event\` e
  LEFT JOIN Member om ON om.mem_id = e.mem_id
  LEFT JOIN PromptPay_Recipient opr ON opr.promptpay_recipient_id = e.promptpay_recipient_id
  LEFT JOIN Event_Detail d ON d.evt_id = e.evt_id
  LEFT JOIN Location l ON l.locate_id = d.locate_id`;

export async function readCatalog(db) {
  const [accessoryTypes, sizes, genders] = await Promise.all([
    db.execute(
      "SELECT CAST(acc_type_id AS CHAR) AS id, acc_type_name AS label FROM Acc_Type ORDER BY acc_type_name, acc_type_id",
    ),
    db.execute(
      "SELECT size_name AS label FROM Size ORDER BY sort_order, size_id",
    ),
    db.execute(
      "SELECT CAST(gender_id AS CHAR) AS id, gender_code AS code, gender_name AS label FROM Gender ORDER BY gender_id",
    ),
  ]);
  return {
    accessoryTypes,
    sizes: [...new Set(sizes.map(({ label }) => label))],
    genders,
  };
}

export async function readEvents(db, uuid, ownerId) {
  const conditions = [];
  const params = [];
  if (uuid) {
    conditions.push("e.evt_uuid = ?");
    params.push(uuid);
  }
  if (ownerId != null) {
    conditions.push("e.mem_id = ?");
    params.push(ownerId);
  }
  const where = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
  const [events, distances, ageGroups, accessories, registrations, regisAccessories] = await Promise.all([
    db.execute(eventSelect + where + " ORDER BY e.evt_id DESC", params),
    db.execute(
      `SELECT i.evt_id, i.evt_item_id AS id, i.distance AS name, i.price, i.capacity
      FROM Event_Item i JOIN \`Event\` e ON e.evt_id = i.evt_id${where} ORDER BY i.evt_item_id`,
      params,
    ),
    db.execute(
      `SELECT ag.evt_item_id, ag.age_group_id AS id, ag.gender_id AS genderId,
        ag.group_name AS name, ag.min_age AS minAge, ag.max_age AS maxAge, ag.sort_order AS sortOrder
      FROM Event_Item_AgeGroup ag JOIN Event_Item i ON i.evt_item_id = ag.evt_item_id
      JOIN \`Event\` e ON e.evt_id = i.evt_id${where} ORDER BY ag.sort_order, ag.age_group_id`,
      params,
    ),
    db.execute(
      `SELECT a.event_item_id, a.evt_item_acc_id AS id, a.acc_name AS name, a.acc_type_id AS type, s.size_name
      FROM Event_Item_Acc a JOIN Event_Item i ON i.evt_item_id = a.event_item_id
      JOIN \`Event\` e ON e.evt_id = i.evt_id
      LEFT JOIN Event_Item_Acc_Size ao ON ao.evt_item_acc_id = a.evt_item_acc_id
      LEFT JOIN Size s ON s.size_id = ao.size_id${where} ORDER BY a.evt_item_acc_id, s.sort_order, s.size_id`,
      params,
    ),
    db.execute(
      `SELECT e.evt_id, r.evt_regis_id AS id, r.evt_item_id AS distanceId, r.regis_status AS registrationStatus,
        r.bib_number AS bibNumber, ag.group_name AS ageGroupName,
        CONCAT(m.firstname, ' ', m.lastname) AS name, m.nid, m.tel, g.gender_name AS genderName,
        ps.status AS paymentStatus, p.amount,
        COALESCE(ppr.display_name, epr.display_name) AS recipientName,
        COALESCE(ppr.promptpay_id, epr.promptpay_id) AS recipientPromptpayId,
        s.slip_id AS slipId, s.status AS slipStatus,
        DATE_FORMAT(s.create_at, '%Y-%m-%dT%H:%i:%sZ') AS slipUploadedAt
      FROM Event_Regis r JOIN Event_Item i ON i.evt_item_id = r.evt_item_id
      JOIN \`Event\` e ON e.evt_id = i.evt_id JOIN Member_DataPack m ON m.memdp_id = r.memdp_id
      LEFT JOIN Gender g ON g.gender_id = m.gender_id
      LEFT JOIN Event_Item_AgeGroup ag ON ag.age_group_id = r.age_group_id
      LEFT JOIN (SELECT event_regis_id, MAX(payment_id) AS payment_id FROM Payment GROUP BY event_regis_id) lp
        ON lp.event_regis_id = r.evt_regis_id
      LEFT JOIN Payment p ON p.payment_id = lp.payment_id
      LEFT JOIN Payment_Status ps ON ps.status_id = p.status_id
      LEFT JOIN PromptPay_Recipient ppr ON ppr.promptpay_recipient_id = p.promptpay_recipient_id
      LEFT JOIN PromptPay_Recipient epr ON epr.promptpay_recipient_id = e.promptpay_recipient_id
      LEFT JOIN (SELECT payment_id, MAX(slip_id) AS slip_id FROM Slip GROUP BY payment_id) ls
        ON ls.payment_id = p.payment_id
      LEFT JOIN Slip s ON s.slip_id = ls.slip_id
      ${where} ORDER BY r.evt_regis_id DESC`,
      params,
    ),
    db.execute(
      `SELECT r.evt_regis_id AS regisId, a.acc_name AS name,
        t.acc_type_name AS typeName, s.size_name AS sizeName, ra.quantity
      FROM Regis_Item_Acc ra
      JOIN Event_Regis r ON r.evt_regis_id = ra.evt_regis_id
      JOIN Event_Item i ON i.evt_item_id = r.evt_item_id
      JOIN \`Event\` e ON e.evt_id = i.evt_id
      JOIN Event_Item_Acc a ON a.evt_item_acc_id = ra.evt_item_acc_id
      LEFT JOIN Acc_Type t ON t.acc_type_id = a.acc_type_id
      LEFT JOIN Event_Item_Acc_Size ao ON ao.acc_size_id = ra.acc_size_id
      LEFT JOIN Size s ON s.size_id = ao.size_id
      ${where} ORDER BY ra.regis_item_acc_id`,
      params,
    ),
  ]);

  const mappedEvents = new Map(
    events.map(({ evt_id, ...event }) => {
      const rawDesc =
        typeof event.description === "string"
          ? JSON.parse(event.description)
          : event.description || {
              type: "doc",
              content: [{ type: "paragraph" }],
            };
      const coverImage = rawDesc?.coverImage ?? null;
      const cleanDesc = rawDesc && typeof rawDesc === "object" ? { ...rawDesc } : { type: "doc", content: [{ type: "paragraph" }] };
      delete cleanDesc.coverImage;
      delete cleanDesc.promptpayRecipientId;
      return [
        String(evt_id),
        {
          ...event,
          promptpayRecipientId: event.promptpayRecipientId == null ? null : Number(event.promptpayRecipientId),
          ageCalcRule: event.ageCalcRule || "YEAR_DIFF",
          location: event.location ?? "",
          lat: String(event.lat ?? ""),
          long: String(event.long ?? ""),
          startsAt: event.startsAt ?? "",
          endsAt: event.endsAt ?? "",
          registrationStartsAt: event.registrationStartsAt ?? "",
          registrationEndsAt: event.registrationEndsAt ?? "",
          coverImage,
          description: cleanDesc,
          distances: [],
          registrations: [],
        },
      ];
    }),
  );
  const mappedDistances = new Map();
  for (const { evt_id, ...row } of distances) {
    const distance = {
      ...row,
      id: String(row.id),
      price: String(row.price),
      capacity: String(row.capacity ?? ""),
      ageGroups: [],
      accessories: [],
    };
    mappedEvents.get(String(evt_id))?.distances.push(distance);
    mappedDistances.set(distance.id, distance);
  }
  for (const { evt_item_id, ...row } of ageGroups) {
    mappedDistances.get(String(evt_item_id))?.ageGroups.push({
      id: String(row.id),
      name: row.name,
      genderId: row.genderId == null ? null : String(row.genderId),
      minAge: row.minAge == null ? null : Number(row.minAge),
      maxAge: row.maxAge == null ? null : Number(row.maxAge),
      sortOrder: Number(row.sortOrder || 0),
    });
  }
  const mappedAccessories = new Map();
  for (const { event_item_id, size_name, ...row } of accessories) {
    const id = String(row.id);
    if (!mappedAccessories.has(id)) {
      const accessory = { ...row, id, type: String(row.type), sizes: [] };
      mappedAccessories.set(id, accessory);
      mappedDistances.get(String(event_item_id))?.accessories.push(accessory);
    }
    if (size_name) mappedAccessories.get(id).sizes.push(size_name);
  }
  const accByRegisId = new Map();
  for (const row of regisAccessories) {
    const rKey = String(row.regisId);
    if (!accByRegisId.has(rKey)) accByRegisId.set(rKey, []);
    accByRegisId.get(rKey).push({
      name: row.name,
      typeName: row.typeName ?? "",
      sizeName: row.sizeName ?? null,
      quantity: Number(row.quantity || 1),
    });
  }
  for (const { evt_id, recipientPromptpayId, ...row } of registrations) {
    const rId = String(row.id);
    const chosenAcc = accByRegisId.get(rId) ?? [];
    const accessoriesSummary = chosenAcc
      .map((item) => (item.sizeName ? `${item.name} (${item.sizeName})` : item.name))
      .join(", ");
    const rawPid = String(recipientPromptpayId ?? "").trim();
    const recipientMasked =
      rawPid.length >= 4
        ? `${"•".repeat(Math.max(0, rawPid.length - 4))}${rawPid.slice(-4)}`
        : rawPid || null;
    mappedEvents.get(String(evt_id))?.registrations.push({
      ...row,
      id: rId,
      distanceId: String(row.distanceId),
      amount: String(row.amount ?? "—"),
      recipientName: row.recipientName ?? null,
      recipientMasked,
      bibNumber: String(row.bibNumber ?? "").trim() || null,
      ageGroupName: row.ageGroupName ?? null,
      genderName: row.genderName ?? "",
      nid: row.nid ?? "",
      tel: row.tel ?? "",
      slipId: row.slipId == null ? null : String(row.slipId),
      accessories: chosenAcc,
      accessoriesSummary,
    });
  }
  return [...mappedEvents.values()];
}

async function insert(tx, sql, params) {
  const result = await tx.execute(sql, params, { fullResult: true });
  if (!result.lastInsertId || !integerId.test(result.lastInsertId))
    throw new Error("Insert did not return a valid ID");
  return result.lastInsertId;
}

async function syncAccessories(tx, distanceId, accessories, sizeByName) {
  const rows = await tx.execute(
    "SELECT evt_item_acc_id AS id FROM Event_Item_Acc WHERE event_item_id = ?",
    [distanceId],
  );
  const existing = new Map(rows.map(({ id }) => [String(id), id]));

  for (const accessory of accessories) {
    let id = existing.get(accessory.id);
    if (id) {
      await tx.execute(
        "UPDATE Event_Item_Acc SET acc_name = ?, acc_type_id = ? WHERE evt_item_acc_id = ?",
        [accessory.name, accessory.type, id],
      );
      existing.delete(accessory.id);
    } else {
      if (integerId.test(accessory.id))
        throw new AdminInputError("ของที่ระลึกไม่ได้อยู่ในระยะนี้", 409);
      id = await insert(
        tx,
        "INSERT INTO Event_Item_Acc (event_item_id, acc_name, acc_type_id, acc_value) VALUES (?, ?, ?, '')",
        [distanceId, accessory.name, accessory.type],
      );
    }

    const previous = await tx.execute(
      "SELECT acc_size_id, size_id FROM Event_Item_Acc_Size WHERE evt_item_acc_id = ?",
      [id],
    );
    const sizes = new Set(
      accessory.sizes.map((size) => String(sizeByName.get(size))),
    );
    for (const row of previous) {
      if (!sizes.delete(String(row.size_id))) {
        await tx.execute(
          "DELETE FROM Event_Item_Acc_Size WHERE acc_size_id = ?",
          [row.acc_size_id],
        );
      }
    }
    for (const sizeId of sizes) {
      await tx.execute(
        "INSERT INTO Event_Item_Acc_Size (evt_item_acc_id, size_id) VALUES (?, ?)",
        [id, sizeId],
      );
    }
  }
  for (const id of existing.values()) {
    await tx.execute(
      "DELETE FROM Event_Item_Acc_Size WHERE evt_item_acc_id = ?",
      [id],
    );
    await tx.execute("DELETE FROM Event_Item_Acc WHERE evt_item_acc_id = ?", [
      id,
    ]);
  }
}

async function syncAgeGroups(tx, distanceId, ageGroups, validGenderIds) {
  validateAgeGroups(ageGroups, validGenderIds);
  const rows = await tx.execute(
    "SELECT age_group_id AS id FROM Event_Item_AgeGroup WHERE evt_item_id = ?",
    [distanceId],
  );
  const existing = new Map(rows.map(({ id }) => [String(id), id]));

  for (let i = 0; i < ageGroups.length; i += 1) {
    const group = ageGroups[i];
    const existingId = existing.get(group.id);
    if (existingId) {
      await tx.execute(
        "UPDATE Event_Item_AgeGroup SET gender_id = ?, group_name = ?, min_age = ?, max_age = ?, sort_order = ? WHERE age_group_id = ?",
        [group.genderId, group.name, group.minAge, group.maxAge, i, existingId],
      );
      existing.delete(group.id);
    } else {
      if (integerId.test(group.id)) {
        throw new AdminInputError("รุ่นอายุไม่ได้อยู่ในระยะนี้", 409);
      }
      await insert(
        tx,
        "INSERT INTO Event_Item_AgeGroup (evt_item_id, gender_id, group_name, min_age, max_age, sort_order) VALUES (?, ?, ?, ?, ?, ?)",
        [distanceId, group.genderId, group.name, group.minAge, group.maxAge, i],
      );
    }
  }
  for (const id of existing.values()) {
    await tx.execute("DELETE FROM Event_Item_AgeGroup WHERE age_group_id = ?", [id]);
  }
}

async function syncDistances(tx, eventId, distances) {
  const typesRows = await tx.execute("SELECT acc_type_id FROM Acc_Type");
  const sizeRows = await tx.execute("SELECT size_id, size_name FROM Size ORDER BY size_id");
  const genderRows = await tx.execute("SELECT gender_id FROM Gender");
  const types = new Set(typesRows.map(({ acc_type_id }) => String(acc_type_id)));
  const validGenderIds = new Set(genderRows.map(({ gender_id }) => String(gender_id)));
  const sizes = new Map();
  for (const { size_id, size_name } of sizeRows) {
    if (!sizes.has(size_name)) sizes.set(size_name, size_id);
  }
  for (const { accessories } of distances) {
    for (const accessory of accessories) {
      if (
        !types.has(accessory.type) ||
        accessory.sizes.some((size) => !sizes.has(size))
      ) {
        throw new AdminInputError(
          "ประเภทหรือไซส์ของที่ระลึกยังไม่มีในข้อมูลหลัก Acc_Type หรือ Size",
        );
      }
    }
  }

  const rows = await tx.execute(
    "SELECT evt_item_id AS id, capacity_count FROM Event_Item WHERE evt_id = ? FOR UPDATE",
    [eventId],
  );
  const existing = new Map(rows.map((row) => [String(row.id), row]));
  for (const distance of distances) {
    let id = existing.get(distance.id)?.id;
    if (id) {
      if (
        distance.capacity !== null &&
        distance.capacity < Number(existing.get(distance.id).capacity_count)
      ) {
        throw new AdminInputError(
          "โควตาใหม่ต่ำกว่าจำนวนสิทธิ์ที่ถูกใช้แล้ว",
          409,
        );
      }
      await tx.execute(
        "UPDATE Event_Item SET distance = ?, price = ?, capacity = ?, update_at = UTC_TIMESTAMP() WHERE evt_item_id = ?",
        [distance.name, distance.price, distance.capacity, id],
      );
      existing.delete(distance.id);
    } else {
      if (integerId.test(distance.id))
        throw new AdminInputError("ระยะไม่ได้อยู่ในกิจกรรมนี้", 409);
      id = await insert(
        tx,
        "INSERT INTO Event_Item (evt_id, distance, price, capacity, capacity_count, create_at) VALUES (?, ?, ?, ?, 0, UTC_TIMESTAMP())",
        [eventId, distance.name, distance.price, distance.capacity],
      );
    }
    await syncAgeGroups(tx, id, distance.ageGroups ?? [], validGenderIds);
    await syncAccessories(tx, id, distance.accessories, sizes);
  }
  for (const { id } of existing.values()) {
    const [registration] = await tx.execute(
      "SELECT evt_regis_id FROM Event_Regis WHERE evt_item_id = ? LIMIT 1",
      [id],
    );
    if (registration)
      throw new AdminInputError("นำระยะที่มีผู้สมัครแล้วออกไม่ได้", 409);
    await syncAccessories(tx, id, [], sizes);
    await tx.execute("DELETE FROM Event_Item WHERE evt_item_id = ?", [id]);
  }
}

async function saveDetail(tx, eventId, event, media) {
  const rows = await tx.execute(
    `SELECT d.evt_detail_id, l.locate_id, l.locate_name, l.lat, l.\`long\`
    FROM Event_Detail d JOIN Location l ON l.locate_id = d.locate_id WHERE d.evt_id = ? FOR UPDATE`,
    [eventId],
  );
  if (rows.length > 1)
    throw new AdminInputError(
      "พบรายละเอียดซ้ำสำหรับกิจกรรมนี้ กรุณาตรวจข้อมูลก่อนแก้ไข",
      409,
    );
  const previous = rows[0];
  const decimal = (value) => (value == null ? null : Number(value));
  const reuseLocation =
    previous &&
    previous.locate_name === event.location &&
    decimal(previous.lat) === decimal(event.lat) &&
    decimal(previous.long) === decimal(event.long);
  const locationId = reuseLocation
    ? previous.locate_id
    : await insert(
        tx,
        "INSERT INTO Location (locate_name, lat, `long`) VALUES (?, ?, ?)",
        [event.location, event.lat, event.long],
      );
  const persistedDescription = { ...event.description };
  if (event.coverImage) persistedDescription.coverImage = event.coverImage;
  const fields = [
    locationId,
    JSON.stringify(persistedDescription),
    event.ageCalcRule || "YEAR_DIFF",
    event.startsAt,
    event.endsAt,
    event.registrationStartsAt,
    event.registrationEndsAt,
  ];
  let detailId = previous?.evt_detail_id;
  if (detailId) {
    await tx.execute(
      "UPDATE Event_Detail SET locate_id = ?, description = ?, age_calc_rule = ?, start_at = ?, end_at = ?, regis_start = ?, regis_end = ? WHERE evt_detail_id = ?",
      [...fields, detailId],
    );
  } else {
    detailId = await insert(
      tx,
      "INSERT INTO Event_Detail (locate_id, description, age_calc_rule, start_at, end_at, regis_start, regis_end, evt_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [...fields, eventId],
    );
  }

  const previousMedia = await tx.execute(
    `SELECT dm.detail_media_id, m.object_key FROM Detail_Media dm
    JOIN Media m ON m.media_id = dm.media_id WHERE dm.evt_detail_id = ?`,
    [detailId],
  );
  const unlinked = new Map(media.map((object) => [object.key, object]));
  for (const row of previousMedia) {
    if (!unlinked.delete(row.object_key))
      await tx.execute("DELETE FROM Detail_Media WHERE detail_media_id = ?", [
        row.detail_media_id,
      ]);
  }
  for (const object of unlinked.values()) {
    const [row] = await tx.execute(
      "SELECT media_id FROM Media WHERE object_key = ? ORDER BY media_id LIMIT 1",
      [object.key],
    );
    const id =
      row?.media_id ??
      (await insert(
        tx,
        "INSERT INTO Media (object_key, mime_type, file_size) VALUES (?, ?, ?)",
        [object.key, object.httpMetadata?.contentType || "image/webp", Number(object.size || 0)],
      ));
    await tx.execute(
      "INSERT INTO Detail_Media (evt_detail_id, media_id) VALUES (?, ?)",
      [detailId, id],
    );
  }
}

export async function writeEvent(db, uuid, event, actor, media) {
  const memberId = typeof actor === "object" ? actor.id : actor;
  const adminOverride = typeof actor === "object" && actor?.roleName === "ADMIN";
  const tx = await db.begin();
  let publicId = uuid;
  try {
    let eventId;
    let eventOwnerId = memberId;
    if (!adminOverride && event.status === "CANCELLED") {
      throw new AdminInputError(
        "เฉพาะผู้ดูแลระบบ (ADMIN) เท่านั้นที่สามารถยกเลิกการจัดกิจกรรมได้",
        403,
      );
    }
    if (uuid) {
      const [existing] = await tx.execute(
        adminOverride
          ? `SELECT evt_id, mem_id AS ownerId, event_status AS currentStatus,
              DATE_FORMAT(COALESCE(update_at, create_at), '%Y-%m-%d %H:%i:%s') AS revision
             FROM \`Event\` WHERE evt_uuid = ? FOR UPDATE`
          : `SELECT evt_id, mem_id AS ownerId, event_status AS currentStatus,
              DATE_FORMAT(COALESCE(update_at, create_at), '%Y-%m-%d %H:%i:%s') AS revision
             FROM \`Event\` WHERE evt_uuid = ? AND mem_id = ? FOR UPDATE`,
        adminOverride ? [uuid] : [uuid, memberId],
      );
      if (!existing) throw new AdminInputError("ไม่พบกิจกรรม", 404);
      if (existing.revision !== event.revision)
        throw new AdminInputError(
          "กิจกรรมถูกแก้ไขแล้ว กรุณาเปิดข้อมูลล่าสุดก่อนบันทึก",
          409,
        );
      if (!adminOverride && existing.currentStatus !== "DRAFT" && event.status === "DRAFT") {
        const [hasReg] = await tx.execute(
          `SELECT r.evt_regis_id FROM Event_Regis r
           JOIN Event_Item i ON i.evt_item_id = r.evt_item_id
           WHERE i.evt_id = ? AND r.regis_status <> 'CANCELLED' LIMIT 1`,
          [existing.evt_id],
        );
        if (hasReg) {
          throw new AdminInputError(
            "กิจกรรมที่มีผู้สมัครแล้วไม่สามารถซ่อนกลับเป็นแบบร่างได้ กรุณาติดต่อผู้ดูแลระบบ",
            403,
          );
        }
      }
      eventId = existing.evt_id;
      eventOwnerId = existing.ownerId;
    }
    if (event.promptpayRecipientId != null) {
      const [ownedRecipient] = await tx.execute(
        `SELECT promptpay_recipient_id FROM PromptPay_Recipient
         WHERE promptpay_recipient_id = ? AND created_by IN (?, ?) AND is_active = 1 LIMIT 1`,
        [event.promptpayRecipientId, memberId, eventOwnerId],
      );
      if (!ownedRecipient) {
        throw new AdminInputError(
          "บัญชีพร้อมเพย์ที่เลือกไม่พบหรือไม่ได้เปิดใช้งานสำหรับบัญชีของคุณ",
          400,
        );
      }
    }
    if (uuid) {
      await tx.execute(
        `UPDATE \`Event\` SET evt_name = ?, event_status = ?, promptpay_recipient_id = ?,
        update_at = GREATEST(UTC_TIMESTAMP(), DATE_ADD(COALESCE(update_at, create_at), INTERVAL 1 SECOND))
        WHERE evt_id = ?`,
        [event.title, event.status, event.promptpayRecipientId, eventId],
      );
    } else {
      publicId = crypto.randomUUID();
      eventId = await insert(
        tx,
        "INSERT INTO `Event` (mem_id, evt_uuid, evt_name, event_status, promptpay_recipient_id, create_at) VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP())",
        [memberId, publicId, event.title, event.status, event.promptpayRecipientId],
      );
    }
    await saveDetail(tx, eventId, event, media);
    await syncDistances(tx, eventId, event.distances);
    await tx.commit();
  } catch (error) {
    await tx.rollback().catch(() => {});
    if (
      Number(error.code) === 1451 ||
      error.code === "ER_ROW_IS_REFERENCED_2"
    ) {
      throw new AdminInputError(
        "นำรายการที่มีการสมัครอ้างอิงอยู่แล้วออกไม่ได้",
        409,
      );
    }
    throw error;
  }
  return publicId;
}
