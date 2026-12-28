import { apiJson } from "../auth/request-security.js";
import { readSmallJson } from "../auth/auth-api.js";

const masterCacheTtlMs = 24 * 60 * 60 * 1000;
const masterCacheHeaders = {
  "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
};
const masterCache = new Map();

async function cachedMaster(key, loader) {
  const entry = masterCache.get(key);
  if (entry && entry.expiresAt > Date.now()) {
    return { data: entry.data, cached: true };
  }
  const data = await loader();
  masterCache.set(key, { data, expiresAt: Date.now() + masterCacheTtlMs });
  return { data, cached: false };
}

function positiveInt(value) {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

export async function handleMaster(db, request, subpath) {
  if (request.method !== "GET") return apiJson({ message: "ไม่รองรับวิธีเรียกนี้" }, 405);
  if (!db) return apiJson({ message: "ระบบยังไม่ได้เชื่อมฐานข้อมูล" }, 503);

  const url = new URL(request.url);
  if (subpath === "options") {
    const { data, cached } = await cachedMaster("options", async () => {
      const [genders, bloods, provinces] = await Promise.all([
        db.execute("SELECT gender_id AS id, gender_code AS code, gender_name AS name FROM Gender ORDER BY gender_id"),
        db.execute("SELECT blood_id AS id, blood_name AS name FROM Blood ORDER BY blood_id"),
        db.execute("SELECT province_id AS id, province_name AS name FROM Province ORDER BY province_name, province_id"),
      ]);
      return { genders, bloods, provinces };
    });
    return apiJson(data, 200, { ...masterCacheHeaders, "X-Master-Cache": cached ? "HIT" : "MISS" });
  }
  if (subpath === "districts") {
    const provinceId = positiveInt(url.searchParams.get("provinceId"));
    if (!provinceId) return apiJson({ items: [] }, 200, masterCacheHeaders);
    const { data, cached } = await cachedMaster(`districts:${provinceId}`, async () => {
      const items = await db.execute(
        "SELECT district_id AS id, district_name AS name FROM District WHERE province_id = ? ORDER BY district_name, district_id",
        [provinceId],
      );
      return { items };
    });
    return apiJson(data, 200, { ...masterCacheHeaders, "X-Master-Cache": cached ? "HIT" : "MISS" });
  }
  if (subpath === "subdistricts") {
    const districtId = positiveInt(url.searchParams.get("districtId"));
    if (!districtId) return apiJson({ items: [] }, 200, masterCacheHeaders);
    const { data, cached } = await cachedMaster(`subdistricts:${districtId}`, async () => {
      const items = await db.execute(
        "SELECT subdist_id AS id, subdist_name AS name, post_code AS postCode FROM Subdistrict WHERE district_id = ? ORDER BY subdist_name, subdist_id",
        [districtId],
      );
      return { items };
    });
    return apiJson(data, 200, { ...masterCacheHeaders, "X-Master-Cache": cached ? "HIT" : "MISS" });
  }
  return apiJson({ message: "ไม่พบเส้นทาง" }, 404);
}

function validateDataPack(input) {
  if (!input || typeof input !== "object") return { error: "ข้อมูลไม่ถูกต้อง" };
  const firstname = typeof input.firstname === "string" ? input.firstname.trim() : "";
  const lastname = typeof input.lastname === "string" ? input.lastname.trim() : "";
  const nid = typeof input.nid === "string" ? input.nid.replace(/\D/g, "") : "";
  const tel = typeof input.tel === "string" ? input.tel.trim() : "";
  const birthday = typeof input.birthday === "string" ? input.birthday.trim() : "";
  const email = typeof input.email === "string" ? input.email.trim() : "";
  const addr1 = typeof input.addr1 === "string" ? input.addr1.trim() : "";
  const addr2 = typeof input.addr2 === "string" ? input.addr2.trim() : "";
  const genderId = positiveInt(input.genderId);
  const bloodId = positiveInt(input.bloodId);
  const subdistId = positiveInt(input.subdistId);
  const emergencyName = typeof input.emergencyName === "string" ? input.emergencyName.trim() : "";
  const emergencyTel = typeof input.emergencyTel === "string" ? input.emergencyTel.trim() : "";
  const emergencyRelation = typeof input.emergencyRelation === "string" ? input.emergencyRelation.trim() : "";

  if (!firstname || firstname.length > 155) return { error: "กรุณากรอกชื่อจริง (ไม่เกิน 155 ตัวอักษร)" };
  if (/\d/.test(firstname)) return { error: "ชื่อจริงต้องไม่มีตัวเลข" };
  if (!lastname || lastname.length > 155) return { error: "กรุณากรอกนามสกุล (ไม่เกิน 155 ตัวอักษร)" };
  if (/\d/.test(lastname)) return { error: "นามสกุลต้องไม่มีตัวเลข" };
  if (!/^\d{13}$/.test(nid)) return { error: "เลขบัตรประชาชนต้องเป็นตัวเลข 13 หลักเท่านั้น" };
  if (!/^0\d{8,9}$/.test(tel)) return { error: "เบอร์โทรศัพท์ต้องเป็นตัวเลข 9–10 หลัก ขึ้นต้นด้วย 0" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthday)) return { error: "กรุณาเลือกวันเกิดให้ถูกต้อง" };
  const bDate = new Date(`${birthday}T00:00:00Z`);
  if (Number.isNaN(bDate.getTime()) || bDate.toISOString().slice(0, 10) !== birthday) {
    return { error: "วันเกิดไม่ถูกต้อง" };
  }
  const todayIso = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  if (birthday > todayIso) return { error: "วันเกิดต้องไม่เกินวันที่ปัจจุบัน" };
  if (email && (email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return { error: "รูปแบบอีเมลไม่ถูกต้อง" };
  }
  if (!addr1 || addr1.length > 255) return { error: "กรุณากรอกที่อยู่ (ไม่เกิน 255 ตัวอักษร)" };
  if (addr2.length > 255) return { error: "ที่อยู่บรรทัดที่ 2 ยาวเกิน 255 ตัวอักษร" };
  if (!genderId || !bloodId || !subdistId) return { error: "กรุณาเลือกเพศ กรุ๊ปเลือด และตำบล/แขวง" };
  if (emergencyName || emergencyTel || emergencyRelation) {
    if (!emergencyName || !emergencyTel || !emergencyRelation) {
      return { error: "กรุณากรอกข้อมูลผู้ติดต่อฉุกเฉินให้ครบทั้งชื่อ เบอร์โทร และความสัมพันธ์" };
    }
    if (/\d/.test(emergencyName)) return { error: "ชื่อผู้ติดต่อฉุกเฉินต้องไม่มีตัวเลข" };
    if (emergencyName.length > 155) return { error: "ชื่อผู้ติดต่อฉุกเฉินยาวเกิน 155 ตัวอักษร" };
    if (!/^0\d{8,9}$/.test(emergencyTel)) {
      return { error: "เบอร์โทรผู้ติดต่อฉุกเฉินต้องเป็นตัวเลข 9–10 หลัก ขึ้นต้นด้วย 0" };
    }
    if (emergencyRelation.length > 50) return { error: "ความสัมพันธ์ยาวเกิน 50 ตัวอักษร" };
  }
  return {
    data: {
      firstname,
      lastname,
      nid,
      tel,
      birthday,
      email: email || null,
      addr1,
      addr2: addr2 || null,
      genderId,
      bloodId,
      subdistId,
      emergency: emergencyName
        ? {
            name: emergencyName,
            tel: emergencyTel,
            relation: emergencyRelation,
          }
        : null,
    },
  };
}

async function listDataPacks(db, memberId) {
  const rows = await db.execute(
    `SELECT dp.memdp_id AS id, dp.gender_id AS genderId, dp.blood_id AS bloodId,
      dp.subdist_id AS subdistId, sd.district_id AS districtId, d.province_id AS provinceId,
      g.gender_name AS genderName, b.blood_name AS bloodName,
      sd.subdist_name AS subdistName, sd.post_code AS postCode,
      d.district_name AS districtName, p.province_name AS provinceName,
      dp.nid, dp.firstname, dp.lastname, dp.tel,
      DATE_FORMAT(dp.birthday, '%Y-%m-%d') AS birthday,
      dp.email, dp.addr_1 AS addr1, dp.addr_2 AS addr2,
      ec.name AS emergencyName, ec.tel AS emergencyTel, ec.relation AS emergencyRelation
    FROM Member_DataPack dp
    JOIN Gender g ON g.gender_id = dp.gender_id
    JOIN Blood b ON b.blood_id = dp.blood_id
    JOIN Subdistrict sd ON sd.subdist_id = dp.subdist_id
    JOIN District d ON d.district_id = sd.district_id
    JOIN Province p ON p.province_id = d.province_id
    LEFT JOIN (
      SELECT memdp_id, MIN(emer_cont_id) AS emer_cont_id
      FROM Emergency_Contact
      GROUP BY memdp_id
    ) lec ON lec.memdp_id = dp.memdp_id
    LEFT JOIN Emergency_Contact ec ON ec.emer_cont_id = lec.emer_cont_id
    WHERE dp.mem_id = ?
    ORDER BY dp.memdp_id DESC`,
    [memberId],
  );
  return rows;
}

async function listMyRegistrations(db, memberId) {
  const [rows, accRows] = await Promise.all([
    db.execute(
      `SELECT r.evt_regis_id AS id, e.evt_uuid AS eventId, e.evt_name AS eventTitle,
        e.event_status AS eventStatus,
        DATE_FORMAT(DATE_ADD(ed.start_at, INTERVAL 7 HOUR), '%Y-%m-%dT%H:%i') AS eventStartsAt,
        l.locate_name AS location,
        i.evt_item_id AS distanceId, i.distance, i.price,
        ag.group_name AS ageGroupName,
        r.bib_number AS bibNumber, r.regis_status AS registrationStatus,
        CONCAT(dp.firstname, ' ', dp.lastname) AS athleteName,
        p.amount, ps.status AS paymentStatus,
        CASE
          WHEN e.event_status <> 'PUBLISHED' THEN 'CLOSED'
          WHEN ed.regis_start IS NOT NULL AND UTC_TIMESTAMP() < ed.regis_start THEN 'UPCOMING'
          WHEN ed.regis_end IS NOT NULL AND UTC_TIMESTAMP() > ed.regis_end THEN 'CLOSED'
          ELSE 'OPEN'
        END AS registrationState,
        DATE_FORMAT(r.create_at, '%Y-%m-%dT%H:%i:%sZ') AS registeredAt
      FROM Event_Regis r
      JOIN Member_DataPack dp ON dp.memdp_id = r.memdp_id
      JOIN Event_Item i ON i.evt_item_id = r.evt_item_id
      JOIN \`Event\` e ON e.evt_id = i.evt_id
      LEFT JOIN Event_Item_AgeGroup ag ON ag.age_group_id = r.age_group_id
      LEFT JOIN Event_Detail ed ON ed.evt_id = e.evt_id
      LEFT JOIN Location l ON l.locate_id = ed.locate_id
      LEFT JOIN (
        SELECT event_regis_id, MAX(payment_id) AS payment_id
        FROM Payment
        GROUP BY event_regis_id
      ) lp ON lp.event_regis_id = r.evt_regis_id
      LEFT JOIN Payment p ON p.payment_id = lp.payment_id
      LEFT JOIN Payment_Status ps ON ps.status_id = p.status_id
      WHERE dp.mem_id = ?
      ORDER BY r.evt_regis_id DESC`,
      [memberId],
    ),
    db.execute(
      `SELECT ra.evt_regis_id AS regisId, a.acc_name AS name,
        t.acc_type_name AS typeName, s.size_name AS sizeName, ra.quantity
      FROM Regis_Item_Acc ra
      JOIN Event_Regis r ON r.evt_regis_id = ra.evt_regis_id
      JOIN Member_DataPack dp ON dp.memdp_id = r.memdp_id
      JOIN Event_Item_Acc a ON a.evt_item_acc_id = ra.evt_item_acc_id
      LEFT JOIN Acc_Type t ON t.acc_type_id = a.acc_type_id
      LEFT JOIN Event_Item_Acc_Size ao ON ao.acc_size_id = ra.acc_size_id
      LEFT JOIN Size s ON s.size_id = ao.size_id
      WHERE dp.mem_id = ?
      ORDER BY ra.regis_item_acc_id`,
      [memberId],
    ),
  ]);

  const accByRegis = new Map();
  for (const acc of accRows) {
    const rKey = String(acc.regisId);
    if (!accByRegis.has(rKey)) accByRegis.set(rKey, []);
    accByRegis.get(rKey).push({
      name: acc.name,
      typeName: acc.typeName ?? "",
      sizeName: acc.sizeName ?? null,
      quantity: Number(acc.quantity || 1),
    });
  }

  return rows.map((row) => {
    const accessories = accByRegis.get(String(row.id)) ?? [];
    const accessoriesSummary = accessories
      .map((item) => (item.sizeName ? `${item.name} (${item.sizeName})` : item.name))
      .join(", ");
    return {
      ...row,
      accessories,
      accessoriesSummary,
    };
  });
}

export async function handleMemberArea(db, request, member, subpath) {
  if (subpath === "profile") {
    if (request.method === "GET") {
      const [row] = await db.execute(
        `SELECT m.mem_id AS id, m.mem_name AS name, m.username AS email, r.role_name AS roleName
         FROM Member m JOIN \`Role\` r ON r.role_id = m.role_id
         WHERE m.mem_id = ? LIMIT 1`,
        [member.id],
      );
      if (!row) return apiJson({ message: "ไม่พบบัญชี" }, 404);
      return apiJson({
        name: row.name,
        email: row.email,
        roleName: row.roleName,
        isAdmin: row.roleName === "ADMIN",
        canManageEvents: row.roleName === "ADMIN" || row.roleName === "MEMBER",
      });
    }
    if (request.method === "PATCH") {
      const input = await readSmallJson(request);
      const name = typeof input?.name === "string" ? input.name.trim() : "";
      if (!name || name.length > 150) {
        return apiJson({ message: "กรุณากรอกชื่อที่แสดง (ไม่เกิน 150 ตัวอักษร)" }, 400);
      }
      await db.execute("UPDATE Member SET mem_name = ? WHERE mem_id = ?", [name, member.id]);
      return apiJson({
        name,
        roleName: member.roleName,
        isAdmin: member.roleName === "ADMIN",
        canManageEvents: member.roleName === "ADMIN" || member.roleName === "MEMBER",
      });
    }
    return apiJson({ message: "ไม่รองรับวิธีเรียกนี้" }, 405);
  }

  if (subpath === "registrations" && request.method === "GET") {
    const items = await listMyRegistrations(db, member.id);
    return apiJson({ items });
  }

  if (subpath === "datapacks") {
    if (request.method === "GET") {
      const items = await listDataPacks(db, member.id);
      return apiJson({ items });
    }
    if (request.method === "POST") {
      const input = await readSmallJson(request);
      const parsed = validateDataPack(input);
      if (parsed.error) return apiJson({ message: parsed.error }, 400);
      const { data } = parsed;
      const tx = await db.begin();
      try {
        const result = await tx.execute(
          `INSERT INTO Member_DataPack
            (mem_id, gender_id, blood_id, subdist_id, nid, firstname, lastname, tel, birthday, email, addr_1, addr_2)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            member.id,
            data.genderId,
            data.bloodId,
            data.subdistId,
            data.nid,
            data.firstname,
            data.lastname,
            data.tel,
            data.birthday,
            data.email,
            data.addr1,
            data.addr2,
          ],
          { fullResult: true },
        );
        const insertedId = result.lastInsertId;
        if (data.emergency && insertedId) {
          await tx.execute(
            "INSERT INTO Emergency_Contact (memdp_id, name, tel, relation) VALUES (?, ?, ?, ?)",
            [insertedId, data.emergency.name, data.emergency.tel, data.emergency.relation],
          );
        }
        await tx.commit();
        const items = await listDataPacks(db, member.id);
        return apiJson({ id: insertedId, items }, 201);
      } catch (error) {
        await tx.rollback().catch(() => {});
        throw error;
      }
    }
    return apiJson({ message: "ไม่รองรับวิธีเรียกนี้" }, 405);
  }

  const dpMatch = /^datapacks\/([1-9][0-9]*)$/.exec(subpath);
  if (dpMatch) {
    const dpId = Number(dpMatch[1]);
    if (request.method === "PATCH") {
      const input = await readSmallJson(request);
      const parsed = validateDataPack(input);
      if (parsed.error) return apiJson({ message: parsed.error }, 400);
      const { data } = parsed;
      const tx = await db.begin();
      try {
        const [existing] = await tx.execute(
          "SELECT memdp_id FROM Member_DataPack WHERE memdp_id = ? AND mem_id = ? LIMIT 1",
          [dpId, member.id],
        );
        if (!existing) {
          await tx.rollback().catch(() => {});
          return apiJson({ message: "ไม่พบข้อมูลผู้สมัครนี้" }, 404);
        }
        await tx.execute(
          `UPDATE Member_DataPack
           SET gender_id = ?, blood_id = ?, subdist_id = ?, nid = ?, firstname = ?, lastname = ?,
               tel = ?, birthday = ?, email = ?, addr_1 = ?, addr_2 = ?
           WHERE memdp_id = ? AND mem_id = ?`,
          [
            data.genderId,
            data.bloodId,
            data.subdistId,
            data.nid,
            data.firstname,
            data.lastname,
            data.tel,
            data.birthday,
            data.email,
            data.addr1,
            data.addr2,
            dpId,
            member.id,
          ],
        );
        await tx.execute("DELETE FROM Emergency_Contact WHERE memdp_id = ?", [dpId]);
        if (data.emergency) {
          await tx.execute(
            "INSERT INTO Emergency_Contact (memdp_id, name, tel, relation) VALUES (?, ?, ?, ?)",
            [dpId, data.emergency.name, data.emergency.tel, data.emergency.relation],
          );
        }
        await tx.commit();
        const items = await listDataPacks(db, member.id);
        return apiJson({ items });
      } catch (error) {
        await tx.rollback().catch(() => {});
        throw error;
      }
    }
    return apiJson({ message: "ไม่รองรับวิธีเรียกนี้" }, 405);
  }

  return apiJson({ message: "ไม่พบเส้นทาง" }, 404);
}
