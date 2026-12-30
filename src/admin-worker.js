import { handleAdminEvents } from "./modules/admin/admin-events.js";
import { handleAdminMembers } from "./modules/admin/admin-members.js";
import { handleAdminPromptPay } from "./modules/admin/admin-promptpay.js";
import { handleAdminAccTypes } from "./modules/admin/admin-acc-types.js";
import { createPromptPayQr } from "./modules/payment/promptpay.js";
import { handleEventRegister, handleRegistrationPay } from "./modules/event/register-api.js";
import { cancelPendingRegistration } from "./modules/event/cancel-registration.js";
import { handleAdminHome, handlePublicHome } from "./modules/cms/home-cms.js";
import mediaPreview from "./modules/media/admin-preview-worker.js";
import { connect } from "@tidbcloud/serverless";
import { handleAuth } from "./modules/auth/auth-api.js";
import { handleGoogleAuth } from "./modules/auth/google.js";
import { handleMaster, handleMemberArea } from "./modules/member/member-api.js";
import {
  HTTPSRequired,
  apiJson,
  corsHeaders,
  permitsWrite,
  withCors,
} from "./modules/auth/request-security.js";
import { canManageEvents, isAdmin, sessionMember } from "./modules/auth/sessions.js";

function databaseConnection(env, createConnection) {
  const url = env.DATABASE_URL?.trim();
  if (!url) return null;
  return createConnection({
    url,
    username: env.DATABASE_USERNAME?.trim() || undefined,
    password: env.DATABASE_PASSWORD || undefined,
  });
}

async function publicEvents(env, createConnection) {
  try {
    const db = databaseConnection(env, createConnection);
    if (!db) return Response.json({ items: [] });
    const [rows, distances] = await Promise.all([
      db.execute(`SELECT e.evt_id, e.evt_uuid AS id, e.evt_name AS title, e.event_status AS status,
        DATE_FORMAT(DATE_ADD(d.start_at, INTERVAL 7 HOUR), '%Y-%m-%dT%H:%i') AS startsAt,
        DATE_FORMAT(DATE_ADD(d.end_at, INTERVAL 7 HOUR), '%Y-%m-%dT%H:%i') AS endsAt,
        DATE_FORMAT(DATE_ADD(d.regis_start, INTERVAL 7 HOUR), '%Y-%m-%dT%H:%i') AS registrationStartsAt,
        DATE_FORMAT(DATE_ADD(d.regis_end, INTERVAL 7 HOUR), '%Y-%m-%dT%H:%i') AS registrationEndsAt,
        l.locate_name AS location, l.locate_name AS description, d.description AS detailJson,
        m.mem_name AS organizerName,
        CASE
          WHEN e.event_status <> 'PUBLISHED' THEN 'CLOSED'
          WHEN UTC_TIMESTAMP() < d.regis_start THEN 'UPCOMING'
          WHEN d.regis_end IS NOT NULL AND UTC_TIMESTAMP() > d.regis_end THEN 'CLOSED'
          ELSE 'OPEN'
        END AS registrationState
        FROM \`Event\` e JOIN Event_Detail d ON d.evt_id = e.evt_id
        JOIN Location l ON l.locate_id = d.locate_id
        JOIN Member m ON m.mem_id = e.mem_id
        WHERE e.event_status IN ('PUBLISHED', 'COMPLETED')
        ORDER BY (e.event_status = 'PUBLISHED') DESC, d.start_at DESC, e.evt_id DESC LIMIT 50`),
      db.execute(`SELECT i.evt_id, i.evt_item_id AS id, i.distance AS name, i.price, i.capacity, i.capacity_count AS registeredCount
        FROM Event_Item i JOIN \`Event\` e ON e.evt_id = i.evt_id
        WHERE e.event_status IN ('PUBLISHED', 'COMPLETED')
        ORDER BY i.evt_item_id`),
    ]);
    const distanceMap = new Map();
    for (const d of distances) {
      const key = String(d.evt_id);
      if (!distanceMap.has(key)) distanceMap.set(key, []);
      distanceMap.get(key).push({
        id: String(d.id),
        name: d.name,
        price: String(d.price),
        capacity: d.capacity == null ? null : Number(d.capacity),
        registeredCount: Number(d.registeredCount || 0),
      });
    }
    const items = rows.map(({ evt_id, detailJson, ...row }) => {
      let coverImage = null;
      try {
        const parsed = typeof detailJson === "string" ? JSON.parse(detailJson) : detailJson;
        if (parsed?.coverImage?.src && typeof parsed.coverImage.src === "string") {
          coverImage = parsed.coverImage.src;
        }
      } catch {}
      return {
        ...row,
        registrationState: row.registrationState || "CLOSED",
        registrationOpen: row.registrationState === "OPEN" && row.status === "PUBLISHED",
        coverImage,
        distances: distanceMap.get(String(evt_id)) ?? [],
      };
    });
    return Response.json({ items });
  } catch (error) {
    console.error("[api] GET /api/v1/events failed:", error?.code ?? "", error?.message ?? String(error));
    return Response.json(
      { message: "โหลดรายการกิจกรรมไม่สำเร็จ" },
      { status: 503 },
    );
  }
}

export function createAdminWorker(createConnection = connect) {
  return {
    async scheduled(_event, env) {
      const db = databaseConnection(env, createConnection);
      if (!db) return;
      await db.execute(
        "DELETE FROM Member_Session WHERE expires_at <= UTC_TIMESTAMP() LIMIT 1000",
      );
      await db.execute(
        "DELETE FROM Auth_RateLimit WHERE window_at < ? LIMIT 1000",
        [Math.floor(Date.now() / 900_000) - 96],
      );
    },

    async fetch(request, env) {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            ...corsHeaders(request, env),
            "Access-Control-Max-Age": "86400",
          },
        });
      }
      const response = await handleRequest(request, env, createConnection);
      return withCors(response, request, env);
    },
  };
}

async function handleRequest(request, env, createConnection) {
      const { pathname } = new URL(request.url);
      if ((pathname === "/health" || pathname === "/api/health") && request.method === "GET") {
        return apiJson({
          ok: true,
          service: "ath-msu-api",
          timestamp: new Date().toISOString(),
          r2: {
            eventMedia: Boolean(env.EVENT_MEDIA),
            paymentSlips: Boolean(env.PAYMENT_SLIPS),
          },
          dbConfigured: Boolean(env.DATABASE_URL?.trim()),
        });
      }
      if (pathname === "/api/v1/events" && request.method === "GET")
        return publicEvents(env, createConnection);
      if (pathname === "/api/v1/home" && request.method === "GET")
        return handlePublicHome(env);
      if (pathname.startsWith("/api/admin/preview-media/") && request.method === "GET")
        return await mediaPreview.fetch(request, env);
      const auth = /^\/api\/auth\/(config|me|login|register|logout)$/.exec(
        pathname,
      );
      const googleAuth = /^\/api\/auth\/google\/(start|callback)$/.exec(
        pathname,
      );
      const master = /^\/api\/master\/(options|districts|subdistricts)$/.exec(
        pathname,
      );
      const memberArea = /^\/api\/me\/(account|profile|registrations|datapacks(?:\/[1-9][0-9]*)?)$/.exec(
        pathname,
      );
      const admin = pathname.startsWith("/api/admin/");
      const registration =
        /^\/api\/v1\/events\/([a-f0-9-]{36})\/registration$/i.exec(pathname);
      const paymentQr =
        /^\/api\/v1\/events\/([a-f0-9-]{36})\/payment-qr$/i.exec(pathname);
      const registerSubmit =
        /^\/api\/v1\/events\/([a-f0-9-]{36})\/register$/i.exec(pathname);
      const regisPay =
        /^\/api\/me\/registrations\/([1-9][0-9]*)\/pay$/.exec(pathname);
      const regisCancel =
        /^\/api\/me\/registrations\/([1-9][0-9]*)\/cancel$/.exec(pathname);
      if (!auth && !googleAuth && !master && !memberArea && !admin && !registration && !paymentQr && !registerSubmit && !regisPay && !regisCancel)
        return apiJson({ message: "ไม่พบเส้นทาง" }, 404);
      if (HTTPSRequired(request, env))
        return apiJson({ message: "ต้องเชื่อมต่อผ่าน HTTPS" }, 403);
      if (request.method !== "GET" && !permitsWrite(request, env)) {
        return apiJson({ message: "คำขอต้องมาจากเว็บไซต์นี้" }, 403);
      }

      try {
        // Public auth configuration does not use the database. Keep this
        // endpoint available while local DB credentials are being configured.
        if (auth?.[1] === "config")
          return await handleAuth(null, request, env, auth[1]);
        if (googleAuth) {
          const db =
            googleAuth[1] === "callback"
              ? databaseConnection(env, createConnection)
              : null;
          return await handleGoogleAuth(db, request, env, googleAuth[1]);
        }
        const db = databaseConnection(env, createConnection);
        if (master) return await handleMaster(db, request, master[1]);
        if (auth) return await handleAuth(db, request, env, auth[1]);
        if (!db)
          return apiJson({ message: "ระบบบัญชียังไม่ได้เชื่อมฐานข้อมูล" }, 503);
        const member = await sessionMember(db, request, env);
        if (registration && request.method === "GET") {
          // Public read access for event details; profiles are returned only when signed in.
        } else if (!member) {
          return apiJson({ message: "กรุณาเข้าสู่ระบบ" }, 401);
        }
        if (memberArea) return await handleMemberArea(db, request, member, memberArea[1], env);
        if (regisPay) return await handleRegistrationPay(request, env, db, member, regisPay[1]);
        if (regisCancel) {
          if (request.method !== "POST")
            return apiJson({ message: "ไม่รองรับวิธีเรียกนี้" }, 405);
          return await cancelPendingRegistration(db, {
            registrationId: regisCancel[1],
            memberId: member.id,
          });
        }
        if (admin) {
          if (!canManageEvents(member))
            return apiJson({ message: "ต้องใช้บัญชีสมาชิกผู้จัดงาน (MEMBER) หรือผู้ดูแลระบบ (ADMIN)" }, 403);
          if (pathname === "/api/admin/home") {
            if (!isAdmin(member))
              return apiJson({ message: "เฉพาะผู้ดูแลระบบ (ADMIN) เท่านั้น" }, 403);
            return await handleAdminHome(request, env);
          }
          if (pathname === "/api/admin/members" || pathname.startsWith("/api/admin/members/")) {
            if (!isAdmin(member))
              return apiJson({ message: "เฉพาะผู้ดูแลระบบ (ADMIN) เท่านั้น" }, 403);
            return await handleAdminMembers(request, db, member, pathname.slice("/api/admin/members".length));
          }
          if (pathname.startsWith("/api/admin/preview-media"))
            return await mediaPreview.fetch(request, env);
          if (pathname === "/api/admin/promptpay" || pathname.startsWith("/api/admin/promptpay/")) {
            return await handleAdminPromptPay(request, db, member, pathname.slice("/api/admin/promptpay".length));
          }
          if (pathname === "/api/admin/acc-types" || pathname.startsWith("/api/admin/acc-types/")) {
            return await handleAdminAccTypes(request, db, member, pathname.slice("/api/admin/acc-types".length));
          }
          return await handleAdminEvents(request, env, db, member);
        }

        if (registerSubmit) {
          return await handleEventRegister(request, env, db, member, registerSubmit[1]);
        }
        if (request.method !== "GET")
          return apiJson({ message: "ไม่รองรับวิธีเรียกนี้" }, 405);
        if (paymentQr) {
          const url = new URL(request.url);
          const distanceId = Number(url.searchParams.get("distanceId"));
          if (!Number.isInteger(distanceId) || distanceId < 1) {
            return apiJson({ message: "กรุณาเลือกระยะวิ่งก่อนสร้าง QR ชำระเงิน" }, 400);
          }
          const [row] = await db.execute(
            `SELECT i.price, pr.display_name AS displayName, pr.promptpay_id AS promptpayId, pr.is_active AS isActive
             FROM Event_Item i
             JOIN \`Event\` e ON e.evt_id = i.evt_id
             LEFT JOIN PromptPay_Recipient pr ON pr.promptpay_recipient_id = e.promptpay_recipient_id
             WHERE e.evt_uuid = ? AND i.evt_item_id = ? AND e.event_status IN ('PUBLISHED', 'COMPLETED')
             LIMIT 1`,
            [paymentQr[1], distanceId],
          );
          if (!row) return apiJson({ message: "ไม่พบระยะวิ่งของกิจกรรมนี้" }, 404);
          const amountSatang = Math.round(Number(row.price) * 100);
          if (!Number.isSafeInteger(amountSatang) || amountSatang < 1) {
            return apiJson({ message: "ระยะนี้ไม่มีค่าสมัคร (ฟรี)" }, 400);
          }
          if (!row.promptpayId) {
            return apiJson({ message: "กิจกรรมนี้ยังไม่ได้ผูกบัญชีพร้อมเพย์ผู้รับ กรุณาติดต่อผู้จัดงาน" }, 404);
          }
          if (Number(row.isActive) !== 1) {
            return apiJson({ message: "บัญชีพร้อมเพย์ของกิจกรรมนี้ถูกปิดใช้งาน" }, 404);
          }
          const qr = createPromptPayQr({ PROMPTPAY_RECIPIENT_ID: row.promptpayId }, amountSatang);
          return apiJson({
            svg: qr.svg,
            amountSatang: qr.amountSatang,
            amount: amountSatang / 100,
            currency: qr.currency,
            recipientName: row.displayName,
          });
        }
        const [eventRow] = await db.execute(
          `SELECT e.evt_uuid AS id, e.evt_name AS title, e.event_status AS status,
          DATE_FORMAT(DATE_ADD(d.start_at, INTERVAL 7 HOUR), '%Y-%m-%dT%H:%i') AS startsAt,
          DATE_FORMAT(DATE_ADD(d.end_at, INTERVAL 7 HOUR), '%Y-%m-%dT%H:%i') AS endsAt,
          DATE_FORMAT(DATE_ADD(d.regis_start, INTERVAL 7 HOUR), '%Y-%m-%dT%H:%i') AS registrationStartsAt,
          DATE_FORMAT(DATE_ADD(d.regis_end, INTERVAL 7 HOUR), '%Y-%m-%dT%H:%i') AS registrationEndsAt,
          CASE
            WHEN e.event_status <> 'PUBLISHED' THEN 'CLOSED'
            WHEN UTC_TIMESTAMP() < d.regis_start THEN 'UPCOMING'
            WHEN d.regis_end IS NOT NULL AND UTC_TIMESTAMP() > d.regis_end THEN 'CLOSED'
            ELSE 'OPEN'
          END AS registrationState,
          l.locate_name AS location, l.lat, l.\`long\`, d.description AS detailJson,
          COALESCE(d.age_calc_rule, 'YEAR_DIFF') AS ageCalcRule,
          m.mem_name AS organizerName
          FROM \`Event\` e JOIN Event_Detail d ON d.evt_id = e.evt_id
          JOIN Location l ON l.locate_id = d.locate_id
          JOIN Member m ON m.mem_id = e.mem_id
          WHERE e.evt_uuid = ? AND e.event_status IN ('PUBLISHED', 'COMPLETED') LIMIT 1`,
          [registration[1]],
        );
        if (!eventRow) return apiJson({ message: "ไม่พบกิจกรรมที่เผยแพร่" }, 404);
        let coverImage = null;
        let description = { type: "doc", content: [] };
        try {
          const parsed = typeof eventRow.detailJson === "string"
            ? JSON.parse(eventRow.detailJson)
            : eventRow.detailJson;
          if (parsed && typeof parsed === "object") {
            coverImage = parsed.coverImage?.src ?? null;
            const copy = { ...parsed };
            delete copy.coverImage;
            if (copy.type === "doc" && Array.isArray(copy.content)) description = copy;
          }
        } catch {}
        const { detailJson, ...event } = eventRow;
        event.coverImage = coverImage;
        event.description = description;
        event.registrationState = event.registrationState || "CLOSED";
        event.registrationOpen = event.registrationState === "OPEN" && event.status === "PUBLISHED";

        const [rawDistances, rawAgeGroups, rawAccessories, rawProfiles, rawExistingRegis] = await Promise.all([
          db.execute(
            `SELECT i.evt_item_id AS id, i.distance AS name, i.price, i.capacity,
            i.capacity_count AS registeredCount,
            i.capacity IS NULL OR i.capacity_count < i.capacity AS available
            FROM Event_Item i JOIN \`Event\` e ON e.evt_id = i.evt_id
            WHERE e.evt_uuid = ? AND e.event_status IN ('PUBLISHED', 'COMPLETED') ORDER BY i.evt_item_id`,
            [registration[1]],
          ),
          db.execute(
            `SELECT ag.evt_item_id AS distanceId, ag.age_group_id AS id, ag.gender_id AS genderId,
            g.gender_name AS genderName, ag.group_name AS name, ag.min_age AS minAge, ag.max_age AS maxAge
            FROM Event_Item_AgeGroup ag
            JOIN Event_Item i ON i.evt_item_id = ag.evt_item_id
            JOIN \`Event\` e ON e.evt_id = i.evt_id
            LEFT JOIN Gender g ON g.gender_id = ag.gender_id
            WHERE e.evt_uuid = ? AND e.event_status IN ('PUBLISHED', 'COMPLETED')
            ORDER BY ag.sort_order, ag.age_group_id`,
            [registration[1]],
          ),
          db.execute(
            `SELECT a.event_item_id AS distanceId, a.evt_item_acc_id AS id, a.acc_name AS name,
            t.acc_type_name AS typeName, s.size_name AS sizeName
            FROM Event_Item_Acc a
            JOIN Event_Item i ON i.evt_item_id = a.event_item_id
            JOIN \`Event\` e ON e.evt_id = i.evt_id
            LEFT JOIN Acc_Type t ON t.acc_type_id = a.acc_type_id
            LEFT JOIN Event_Item_Acc_Size ao ON ao.evt_item_acc_id = a.evt_item_acc_id
            LEFT JOIN Size s ON s.size_id = ao.size_id
            WHERE e.evt_uuid = ? AND e.event_status IN ('PUBLISHED', 'COMPLETED')
            ORDER BY a.evt_item_acc_id, s.sort_order, s.size_id`,
            [registration[1]],
          ),
          member
            ? db.execute(
                `SELECT p.memdp_id AS id, CONCAT(p.firstname, ' ', p.lastname) AS name,
                DATE_FORMAT(p.birthday, '%Y-%m-%d') AS birthday, p.tel,
                p.gender_id AS genderId, g.gender_name AS genderName
                FROM Member_DataPack p
                LEFT JOIN Gender g ON g.gender_id = p.gender_id
                WHERE p.mem_id = ? ORDER BY p.memdp_id`,
                [member.id],
              )
            : Promise.resolve([]),
          member
            ? db.execute(
                `SELECT DISTINCT p.memdp_id AS profileId, r.evt_item_id AS distanceId
                 FROM Member_DataPack p
                 JOIN Event_Regis r ON r.regis_status NOT IN ('CANCELLED', 'EXPIRED')
                 JOIN Member_DataPack rdp ON rdp.memdp_id = r.memdp_id
                 JOIN Event_Item i ON i.evt_item_id = r.evt_item_id
                 JOIN \`Event\` e ON e.evt_id = i.evt_id
                 WHERE p.mem_id = ? AND e.evt_uuid = ?
                   AND (r.memdp_id = p.memdp_id OR (p.nid <> '' AND rdp.nid = p.nid))`,
                [member.id, registration[1]],
              )
            : Promise.resolve([]),
        ]);

        const ageGroupsByDistance = new Map();
        for (const row of rawAgeGroups) {
          const distKey = String(row.distanceId);
          if (!ageGroupsByDistance.has(distKey)) ageGroupsByDistance.set(distKey, []);
          ageGroupsByDistance.get(distKey).push({
            id: String(row.id),
            name: row.name,
            genderId: row.genderId == null ? null : String(row.genderId),
            genderName: row.genderName ?? null,
            minAge: row.minAge == null ? null : Number(row.minAge),
            maxAge: row.maxAge == null ? null : Number(row.maxAge),
          });
        }

        const accById = new Map();
        const accByDistance = new Map();
        for (const row of rawAccessories) {
          const accKey = String(row.id);
          if (!accById.has(accKey)) {
            const acc = { id: accKey, name: row.name, typeName: row.typeName || "", sizes: [] };
            accById.set(accKey, acc);
            const distKey = String(row.distanceId);
            if (!accByDistance.has(distKey)) accByDistance.set(distKey, []);
            accByDistance.get(distKey).push(acc);
          }
          if (row.sizeName) accById.get(accKey).sizes.push(row.sizeName);
        }

        const distances = rawDistances.map((d) => ({
          id: String(d.id),
          name: d.name,
          price: String(d.price),
          capacity: d.capacity == null ? null : Number(d.capacity),
          registeredCount: Number(d.registeredCount || 0),
          available: Number(d.available) === 1,
          ageGroups: ageGroupsByDistance.get(String(d.id)) ?? [],
          accessories: accByDistance.get(String(d.id)) ?? [],
        }));

        const regDistByProfile = new Map();
        for (const row of rawExistingRegis) {
          const pKey = String(row.profileId);
          if (!regDistByProfile.has(pKey)) regDistByProfile.set(pKey, []);
          regDistByProfile.get(pKey).push(String(row.distanceId));
        }

        const profiles = rawProfiles.map((p) => {
          const digits = String(p.tel || "").replace(/\D/g, "");
          const telMasked = digits.length >= 4 ? `••• ••• ${digits.slice(-4)}` : "";
          return {
            id: String(p.id),
            name: p.name,
            birthday: p.birthday,
            telMasked,
            genderId: p.genderId == null ? null : String(p.genderId),
            genderName: p.genderName ?? "",
            registeredDistanceIds: regDistByProfile.get(String(p.id)) ?? [],
          };
        });
        return apiJson({ event, distances, profiles, authenticated: Boolean(member) });
      } catch (error) {
        // Log only the error code/message (no request body, cookies or env).
        console.error(
          `[api] ${request.method} ${pathname} failed:`,
          error?.code ?? "",
          error?.message ?? String(error),
        );
        return apiJson(
          {
            message: "ระบบยังไม่พร้อม กรุณาตรวจการเชื่อมต่อและ schema ของ TiDB",
          },
          503,
        );
      }
}

export default createAdminWorker();
