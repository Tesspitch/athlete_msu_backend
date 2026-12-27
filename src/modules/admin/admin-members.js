import { apiJson } from "../auth/request-security.js";
import { readSmallJson } from "../auth/auth-api.js";

const allowedRoles = new Set(["ADMIN", "MEMBER", "GUEST"]);

export async function handleAdminMembers(request, db, currentMember, subpath) {
  if (subpath === "" && request.method === "GET") {
    const url = new URL(request.url);
    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 100);
    let rows;
    if (q) {
      const pattern = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
      rows = await db.execute(
        `SELECT m.mem_id AS id, m.mem_name AS name, m.username AS email, r.role_name AS roleName
         FROM Member m JOIN \`Role\` r ON r.role_id = m.role_id
         WHERE LOWER(m.username) LIKE ? OR LOWER(m.mem_name) LIKE ?
         ORDER BY (r.role_name = 'ADMIN') DESC, m.mem_id DESC
         LIMIT 50`,
        [pattern, pattern],
      );
    } else {
      rows = await db.execute(
        `SELECT m.mem_id AS id, m.mem_name AS name, m.username AS email, r.role_name AS roleName
         FROM Member m JOIN \`Role\` r ON r.role_id = m.role_id
         WHERE BINARY r.role_name IN ('ADMIN', 'MEMBER')
         ORDER BY (r.role_name = 'ADMIN') DESC, m.mem_id DESC
         LIMIT 50`,
      );
    }
    const items = rows.map((row) => ({
      id: Number(row.id),
      name: row.name,
      email: row.email,
      roleName: row.roleName,
      isAdmin: row.roleName === "ADMIN",
      isSelf: Number(row.id) === Number(currentMember.id),
    }));
    return apiJson({ items });
  }

  const roleMatch = /^\/([1-9][0-9]*)\/role$/.exec(subpath);
  if (roleMatch && request.method === "PATCH") {
    const targetId = Number(roleMatch[1]);
    const input = await readSmallJson(request);
    const nextRole = typeof input?.role === "string" ? input.role.trim().toUpperCase() : "";
    if (!allowedRoles.has(nextRole)) {
      return apiJson({ message: "สิทธิ์ที่ระบุไม่ถูกต้อง" }, 400);
    }
    if (targetId === Number(currentMember.id) && nextRole !== "ADMIN") {
      return apiJson({ message: "ไม่สามารถลดสิทธิ์บัญชีผู้ดูแลที่คุณกำลังใช้งานอยู่ได้" }, 400);
    }
    const [target] = await db.execute(
      "SELECT mem_id AS id FROM Member WHERE mem_id = ? LIMIT 1",
      [targetId],
    );
    if (!target) return apiJson({ message: "ไม่พบบัญชีสมาชิกนี้" }, 404);

    const [roleRow] = await db.execute(
      "SELECT role_id AS id FROM `Role` WHERE BINARY role_name = ? LIMIT 1",
      [nextRole],
    );
    if (!roleRow) return apiJson({ message: `ไม่พบสิทธิ์ ${nextRole} ในระบบ` }, 503);

    await db.execute("UPDATE Member SET role_id = ? WHERE mem_id = ?", [roleRow.id, targetId]);
    const [updated] = await db.execute(
      `SELECT m.mem_id AS id, m.mem_name AS name, m.username AS email, r.role_name AS roleName
       FROM Member m JOIN \`Role\` r ON r.role_id = m.role_id
       WHERE m.mem_id = ? LIMIT 1`,
      [targetId],
    );
    return apiJson({
      member: {
        id: Number(updated.id),
        name: updated.name,
        email: updated.email,
        roleName: updated.roleName,
        isAdmin: updated.roleName === "ADMIN",
        isSelf: Number(updated.id) === Number(currentMember.id),
      },
    });
  }

  return apiJson({ message: "ไม่พบเส้นทาง" }, 404);
}
