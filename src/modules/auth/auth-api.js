import { digest, hashPassword, verifyPassword } from "./password.js";
import { isGoogleConfigured } from "./google.js";
import { apiJson, isLocalPreview } from "./request-security.js";
import {
  canManageEvents,
  isAdmin,
  revokeSession,
  sessionCookie,
  sessionMember,
  startSession,
} from "./sessions.js";

const maxBody = 8192;
const encoder = new TextEncoder();

function isTurnstileConfigured(env) {
  return Boolean(
    env?.TURNSTILE_SITE_KEY?.trim() && env?.TURNSTILE_SECRET_KEY?.trim(),
  );
}

function allowedTurnstileHostnames(request, env) {
  const hosts = new Set([new URL(request.url).hostname]);
  const origins = (env?.APP_ORIGIN ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const origin of origins) {
    try {
      hosts.add(new URL(origin).hostname);
    } catch {}
  }
  return hosts;
}

async function limitAttempts(db, request, env, username) {
  const ip = isLocalPreview(request, env)
    ? "local"
    : request.headers.get("CF-Connecting-IP") || "unknown";
  const bucketKeys = [
    { key: await digest("ip:" + ip), limit: 25 },
    { key: await digest("user:" + username), limit: 8 },
  ];
  const windowAt = Math.floor(Date.now() / 900_000);
  const tx = await db.begin();
  try {
    let limited = false;
    for (const { key, limit } of bucketKeys) {
      await tx.execute(
        `INSERT INTO Auth_RateLimit (bucket_key, window_at, attempts) VALUES (?, ?, 1)
        ON DUPLICATE KEY UPDATE attempts = LEAST(attempts + 1, 26)`,
        [key, windowAt],
      );
      const [row] = await tx.execute(
        "SELECT attempts FROM Auth_RateLimit WHERE bucket_key = ? AND window_at = ?",
        [key, windowAt],
      );
      if (!row || Number(row.attempts) > limit) limited = true;
    }
    await tx.commit();
    return limited;
  } catch (error) {
    await tx.rollback().catch(() => {});
    throw error;
  }
}

async function verifyTurnstile(request, env, token, action) {
  // Turnstile is optional: if both keys are not configured, skip challenge check
  // (Origin check + IP/username rate limiting remain enforced).
  if (!isTurnstileConfigured(env)) return true;

  if (typeof token !== "string" || !token || token.length > 2048) {
    return false;
  }
  const response = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    {
      method: "POST",
      body: new URLSearchParams({
        secret: env.TURNSTILE_SECRET_KEY.trim(),
        response: token,
      }),
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!response.ok) return false;
  const result = await response.json();
  const allowedHosts = allowedTurnstileHostnames(request, env);
  return (
    result.success === true &&
    result.action === action &&
    (!result.hostname || allowedHosts.has(result.hostname))
  );
}

export async function readSmallJson(request, max = maxBody) {
  const contentType = request.headers.get("Content-Type") ?? "";
  if (!/^application\/json(?:;|$)/i.test(contentType)) {
    return null;
  }
  const rawLenHeader = request.headers.get("Content-Length");
  if (rawLenHeader !== null) {
    const length = Number(rawLenHeader);
    if (!Number.isInteger(length) || length < 1 || length > max) {
      return null;
    }
  }
  try {
    const text = await request.text();
    if (!text || encoder.encode(text).length > max) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function handleAuth(db, request, env, action) {
  if (action === "config" && request.method === "GET") {
    return apiJson({
      turnstileSiteKey: isTurnstileConfigured(env)
        ? env.TURNSTILE_SITE_KEY.trim()
        : null,
      googleEnabled: isGoogleConfigured(env),
    });
  }
  if (!db)
    return apiJson({ message: "ระบบบัญชียังไม่ได้เชื่อมฐานข้อมูล" }, 503);
  if (action === "me" && request.method === "GET") {
    const member = await sessionMember(db, request, env);
    if (!member) return apiJson({ message: "กรุณาเข้าสู่ระบบ" }, 401);
    return apiJson({
      name: member.name,
      roleName: member.roleName,
      isAdmin: isAdmin(member),
      canManageEvents: canManageEvents(member),
    });
  }
  if (action === "logout" && request.method === "POST") {
    await revokeSession(db, request, env);
    return apiJson({ ok: true }, 200, {
      "Set-Cookie": sessionCookie(request, env, "", 0),
    });
  }
  if (!["login", "register"].includes(action) || request.method !== "POST") {
    return apiJson({ message: "ไม่พบเส้นทาง" }, 404);
  }

  const input = await readSmallJson(request);
  const username =
    typeof input?.username === "string"
      ? input.username.trim().toLowerCase()
      : "";
  const password = input?.password;
  if (
    !/^[a-z0-9][a-z0-9_.@+-]{2,63}$/.test(username) ||
    typeof password !== "string" ||
    password.length === 0 ||
    encoder.encode(password).length > 128
  ) {
    return apiJson({ message: "กรุณาตรวจสอบรูปแบบอีเมลและรหัสผ่าน" }, 400);
  }
  if (await limitAttempts(db, request, env, username)) {
    return apiJson({ message: "ลองหลายครั้งเกินไป กรุณารอสักครู่" }, 429, {
      "Retry-After": "900",
    });
  }
  if (!(await verifyTurnstile(request, env, input.turnstileToken, action))) {
    return apiJson(
      { message: "ยืนยันความปลอดภัยไม่สำเร็จ กรุณาลองอีกครั้ง" },
      400,
    );
  }

  if (action === "register") {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name || name.length > 150) {
      return apiJson(
        { message: "กรุณากรอกชื่อที่แสดง (ไม่เกิน 150 ตัวอักษร)" },
        400,
      );
    }
    const meetsPasswordPolicy =
      [...password].length >= 8 &&
      /[a-z]/.test(password) &&
      /[A-Z]/.test(password) &&
      /[0-9]/.test(password);
    if (!meetsPasswordPolicy) {
      return apiJson(
        {
          message:
            "รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร และประกอบด้วยตัวพิมพ์เล็ก ตัวพิมพ์ใหญ่ และตัวเลข",
        },
        400,
      );
    }
    const uuid = crypto.randomUUID();
    const passwordHash = await hashPassword(password);
    try {
      const result = await db.execute(
        `INSERT INTO Member (role_id, mem_uuid, mem_name, username, password_hash)
        SELECT MIN(role_id), ?, ?, ?, ? FROM \`Role\` WHERE BINARY role_name = 'GUEST' HAVING COUNT(*) = 1`,
        [uuid, name, username, passwordHash],
        { fullResult: true },
      );
      if (result.rowsAffected !== 1)
        return apiJson({ message: "ระบบยังไม่เปิดให้สร้างบัญชี" }, 503);
    } catch (error) {
      const errorText = String(error?.message ?? "");
      const isDuplicate =
        String(error?.code) === "1062" ||
        error?.code === "ER_DUP_ENTRY" ||
        /\b1062\b|ER_DUP_ENTRY|Duplicate entry/i.test(errorText);
      if (isDuplicate) {
        return apiJson(
          {
            message:
              "อีเมลนี้มีบัญชีอยู่แล้ว กรุณาเข้าสู่ระบบ (หากเคยใช้ Google ให้กดปุ่ม “เข้าสู่ระบบด้วย Google”)",
          },
          409,
        );
      }
      throw error;
    }
    const [member] = await db.execute(
      "SELECT mem_id AS id FROM Member WHERE mem_uuid = ?",
      [uuid],
    );
    return apiJson(
      { name, roleName: "GUEST", isAdmin: false, canManageEvents: false },
      201,
      {
        "Set-Cookie": await startSession(db, request, env, {
          id: member.id,
          name,
          roleName: "GUEST",
        }),
      },
    );
  }

  const rows = await db.execute(
    `SELECT m.mem_id AS id, m.mem_name AS name, r.role_name AS roleName, m.password_hash
    FROM Member m JOIN \`Role\` r ON r.role_id = m.role_id WHERE m.username = ? LIMIT 2`,
    [username],
  );
  const member = rows.length === 1 ? rows[0] : null;
  if (member && typeof member.password_hash === "string" && member.password_hash.startsWith("!google:")) {
    // Perform constant-time dummy hash before returning
    await verifyPassword(password, "");
    return apiJson(
      { message: "อีเมลนี้สมัครผ่าน Google ไว้แล้ว กรุณากดปุ่ม “เข้าสู่ระบบด้วย Google”" },
      401,
    );
  }
  const verified = await verifyPassword(password, member?.password_hash);
  if (!member || !verified)
    return apiJson({ message: "อีเมลหรือรหัสผ่านไม่ถูกต้อง" }, 401);

  // Seamlessly migrate legacy heavy scrypt hash to Worker-safe PBKDF2-SHA256 on successful login
  if (typeof member.password_hash === "string" && member.password_hash.startsWith("scrypt$")) {
    try {
      const upgraded = await hashPassword(password);
      await db.execute("UPDATE Member SET password_hash = ? WHERE mem_id = ?", [upgraded, member.id]);
    } catch {}
  }

  return apiJson(
    {
      name: member.name,
      roleName: member.roleName,
      isAdmin: isAdmin(member),
      canManageEvents: canManageEvents(member),
    },
    200,
    {
      "Set-Cookie": await startSession(db, request, env, member),
    },
  );
}
