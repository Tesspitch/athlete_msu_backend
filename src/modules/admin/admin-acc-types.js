import { apiJson } from "../auth/request-security.js";
import { readSmallJson } from "../auth/auth-api.js";
import { isAdmin } from "../auth/sessions.js";

async function listAccTypes(db) {
  const rows = await db.execute(
    `SELECT t.acc_type_id AS id, t.acc_type_name AS label,
      COUNT(a.evt_item_acc_id) AS usageCount
     FROM Acc_Type t
     LEFT JOIN Event_Item_Acc a ON a.acc_type_id = t.acc_type_id
     GROUP BY t.acc_type_id, t.acc_type_name
     ORDER BY t.acc_type_name, t.acc_type_id`,
  );
  return rows.map((r) => ({
    id: String(r.id),
    label: r.label,
    usageCount: Number(r.usageCount || 0),
  }));
}

export async function handleAdminAccTypes(request, db, member, subpath) {
  if (subpath === "" && request.method === "GET") {
    const items = await listAccTypes(db);
    return apiJson({ items });
  }

  if (!isAdmin(member)) {
    return apiJson({ message: "เฉพาะผู้ดูแลระบบ (ADMIN) เท่านั้นที่สามารถจัดการประเภทของที่ระลึกได้" }, 403);
  }

  if (subpath === "" && request.method === "POST") {
    const input = await readSmallJson(request);
    const label = typeof input?.label === "string" ? input.label.trim() : "";
    if (!label || label.length > 100) {
      return apiJson({ message: "กรุณากรอกชื่อประเภทของที่ระลึก (ไม่เกิน 100 ตัวอักษร)" }, 400);
    }
    const existing = await db.execute(
      "SELECT acc_type_id FROM Acc_Type WHERE LOWER(acc_type_name) = LOWER(?) LIMIT 1",
      [label],
    );
    if (existing.length > 0) {
      return apiJson({ message: "มีประเภทของที่ระลึกชื่อนี้อยู่แล้ว" }, 409);
    }
    const res = await db.execute(
      "INSERT INTO Acc_Type (acc_type_name) VALUES (?)",
      [label],
      { fullResult: true },
    );
    const items = await listAccTypes(db);
    const item = items.find((i) => i.id === String(res.lastInsertId)) || null;
    return apiJson({ item, items }, 201);
  }

  const idMatch = /^\/([1-9][0-9]*)$/.exec(subpath);
  if (idMatch) {
    const typeId = Number(idMatch[1]);

    if (request.method === "PATCH") {
      const input = await readSmallJson(request);
      const label = typeof input?.label === "string" ? input.label.trim() : "";
      if (!label || label.length > 100) {
        return apiJson({ message: "กรุณากรอกชื่อประเภทของที่ระลึก (ไม่เกิน 100 ตัวอักษร)" }, 400);
      }
      const [found] = await db.execute(
        "SELECT acc_type_id FROM Acc_Type WHERE acc_type_id = ? LIMIT 1",
        [typeId],
      );
      if (!found) return apiJson({ message: "ไม่พบประเภทของที่ระลึกนี้" }, 404);

      const dup = await db.execute(
        "SELECT acc_type_id FROM Acc_Type WHERE LOWER(acc_type_name) = LOWER(?) AND acc_type_id <> ? LIMIT 1",
        [label, typeId],
      );
      if (dup.length > 0) {
        return apiJson({ message: "มีประเภทของที่ระลึกชื่อนี้อยู่แล้ว" }, 409);
      }
      await db.execute(
        "UPDATE Acc_Type SET acc_type_name = ? WHERE acc_type_id = ?",
        [label, typeId],
      );
      const items = await listAccTypes(db);
      const item = items.find((i) => i.id === String(typeId)) || null;
      return apiJson({ item, items });
    }

    if (request.method === "DELETE") {
      const [found] = await db.execute(
        "SELECT acc_type_id FROM Acc_Type WHERE acc_type_id = ? LIMIT 1",
        [typeId],
      );
      if (!found) return apiJson({ message: "ไม่พบประเภทของที่ระลึกนี้" }, 404);

      const [used] = await db.execute(
        "SELECT evt_item_acc_id FROM Event_Item_Acc WHERE acc_type_id = ? LIMIT 1",
        [typeId],
      );
      if (used) {
        return apiJson(
          { message: "ไม่สามารถลบประเภทของที่ระลึกที่ถูกผูกไว้กับกิจกรรมแล้วได้" },
          409,
        );
      }
      await db.execute("DELETE FROM Acc_Type WHERE acc_type_id = ?", [typeId]);
      const items = await listAccTypes(db);
      return apiJson({ ok: true, items });
    }
  }

  return apiJson({ message: "ไม่พบเส้นทาง" }, 404);
}
