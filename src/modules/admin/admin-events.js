import { isAdmin } from "../auth/sessions.js";
import { AdminInputError, normalizeEvent, uuidPattern } from "./event-input.js";
import { readCatalog, readEvents, writeEvent } from "./event-store.js";
import { handleSlipReview } from "./slip-review.js";
import { cancelPendingRegistration } from "../event/cancel-registration.js";

const eventsPath = "/api/admin/events";
const catalogPath = "/api/admin/catalog";
const maxJsonBytes = 256 * 1024;

function json(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function handleAdminEvents(request, env, db, member) {
  const { pathname } = new URL(request.url);
  const slip =
    /^\/api\/admin\/events\/([^/]+)\/registrations\/([^/]+)\/slips\/([^/]+)\/(image|approve|reject)$/.exec(
      pathname,
    );
  if (slip) return handleSlipReview(request, env, db, member, slip.slice(1));
  const cancelMatch =
    /^\/api\/admin\/events\/([^/]+)\/registrations\/([^/]+)\/cancel$/.exec(
      pathname,
    );
  if (cancelMatch) {
    if (request.method !== "POST") {
      return json({ message: "ไม่รองรับวิธีเรียกนี้" }, 405);
    }
    if (!uuidPattern.test(cancelMatch[1])) {
      return json({ message: "ไม่พบกิจกรรม" }, 404);
    }
    return cancelPendingRegistration(db, {
      registrationId: cancelMatch[2],
      eventUuid: cancelMatch[1],
      eventOwnerId: isAdmin(member) ? null : member.id,
    });
  }
  const uuid = pathname.startsWith(eventsPath + "/")
    ? pathname.slice(eventsPath.length + 1)
    : undefined;
  if (
    pathname !== eventsPath &&
    pathname !== catalogPath &&
    !uuidPattern.test(uuid ?? "")
  ) {
    return json({ message: "ไม่พบเส้นทาง" }, 404);
  }
  const method = request.method;
  if (
    method !== "GET" &&
    !(
      (method === "POST" && pathname === eventsPath) ||
      (method === "PUT" && uuid)
    )
  ) {
    return json({ message: "ไม่รองรับวิธีเรียกนี้" }, 405);
  }

  try {
    const ownerScope = isAdmin(member) ? null : member.id;
    if (method === "GET") {
      if (pathname === catalogPath) return json(await readCatalog(db));
      const events = await readEvents(db, uuid, ownerScope);
      if (uuid && !events.length) return json({ message: "ไม่พบกิจกรรม" }, 404);
      return json(uuid ? events[0] : { events });
    }

    const length = Number(request.headers.get("Content-Length"));
    if (!Number.isInteger(length) || length < 1 || length > maxJsonBytes) {
      return json({ message: "ข้อมูลกิจกรรมต้องมีขนาดไม่เกิน 256 KB" }, 413);
    }
    let input;
    try {
      input = await request.json();
    } catch {
      return json({ message: "ข้อมูล JSON ไม่ถูกต้อง" }, 400);
    }
    const event = normalizeEvent(input);
    if (!isAdmin(member) && event.status === "CANCELLED") {
      throw new AdminInputError(
        "เฉพาะผู้ดูแลระบบ (ADMIN) เท่านั้นที่สามารถยกเลิกการจัดกิจกรรมได้",
        403,
      );
    }
    const media = await Promise.all(
      event.mediaKeys.map((key) => env.EVENT_MEDIA?.head(key)),
    );
    if (media.some((object) => !object))
      throw new AdminInputError(
        "ไม่พบรูปที่อ้างถึงใน R2 กรุณาอัปโหลดรูปอีกครั้ง",
      );

    const savedUuid = await writeEvent(db, uuid, event, member, media);
    const [saved] = await readEvents(db, savedUuid, ownerScope);
    return json(saved, uuid ? 200 : 201);
  } catch (error) {
    if (error instanceof AdminInputError)
      return json({ message: error.message }, error.status);
    console.error(
      `[admin] ${method} ${pathname} failed:`,
      error?.code ?? "",
      error?.message ?? String(error),
    );
    return json(
      {
        message:
          "อ่านหรือบันทึกข้อมูลไม่สำเร็จ กรุณาตรวจการเชื่อมต่อและโครงสร้าง TiDB",
        detail: error?.message ? String(error.message).slice(0, 180) : undefined,
      },
      503,
    );
  }
}
