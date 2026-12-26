import { apiJson } from "../auth/request-security.js";

const homeKey = "content/home.json";
const maxHomeBytes = 256 * 1024;
const allowedTypes = new Set(["banner", "richText", "achievements", "events", "members", "blog"]);

function validateHomeContent(input) {
  if (!input || typeof input !== "object") {
    return "ข้อมูลหน้าแรกต้องเป็น JSON object";
  }
  if (input.schemaVersion !== 1) {
    return "schemaVersion ต้องเป็น 1";
  }
  if (!Array.isArray(input.sections) || input.sections.length > 20) {
    return "sections ต้องเป็น array และไม่เกิน 20 ส่วน";
  }
  for (const section of input.sections) {
    if (
      !section ||
      typeof section !== "object" ||
      typeof section.id !== "string" ||
      !section.id.trim() ||
      !allowedTypes.has(section.type) ||
      typeof section.enabled !== "boolean"
    ) {
      return "โครงสร้าง section ใน home.json ไม่ถูกต้อง";
    }
  }
  return null;
}

export async function handlePublicHome(env) {
  if (!env.EVENT_MEDIA) {
    return apiJson({ message: "ยังไม่ได้เชื่อมพื้นที่เก็บข้อมูล R2" }, 404);
  }
  const object = await env.EVENT_MEDIA.get(homeKey);
  if (!object) {
    return apiJson({ message: "ยังไม่มี home.json บน R2" }, 404);
  }
  const text = await object.text();
  return new Response(text, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
      "X-Home-Source": "r2",
    },
  });
}

export async function handleAdminHome(request, env) {
  if (!env.EVENT_MEDIA) {
    return apiJson({ message: "ยังไม่ได้เชื่อม R2 bucket สำหรับเก็บ home.json" }, 503);
  }
  if (request.method === "GET") {
    const object = await env.EVENT_MEDIA.get(homeKey);
    if (!object) {
      return apiJson({ exists: false, key: homeKey, content: null });
    }
    const content = await object.json();
    return apiJson({ exists: true, key: homeKey, content });
  }
  if (request.method === "PUT") {
    const length = Number(request.headers.get("Content-Length"));
    if (!Number.isInteger(length) || length < 2 || length > maxHomeBytes) {
      return apiJson({ message: "ไฟล์ home.json ต้องมีขนาดไม่เกิน 256 KB" }, 413);
    }
    let input;
    try {
      input = await request.json();
    } catch {
      return apiJson({ message: "รูปแบบ JSON ไม่ถูกต้อง" }, 400);
    }
    const validationError = validateHomeContent(input);
    if (validationError) {
      return apiJson({ message: validationError }, 400);
    }
    const payload = {
      ...input,
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
    };
    const serialized = JSON.stringify(payload, null, 2);
    await env.EVENT_MEDIA.put(homeKey, serialized, {
      httpMetadata: { contentType: "application/json; charset=utf-8" },
    });
    return apiJson({ ok: true, key: homeKey, content: payload });
  }
  return apiJson({ message: "ไม่รองรับวิธีเรียกนี้" }, 405);
}
