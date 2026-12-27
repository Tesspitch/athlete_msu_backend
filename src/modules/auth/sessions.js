import { digest, randomToken } from "./password.js";
import { signJwt, verifyJwt } from "./jwt.js";
import { isLocalPreview } from "./request-security.js";

const duration = 8 * 60 * 60;
let localFallbackSecret = null;

export function sessionSecret(request, env) {
  const configured = env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) return configured;
  if (isLocalPreview(request, env)) {
    if (!localFallbackSecret) {
      localFallbackSecret = randomToken();
      console.warn(
        "[auth] SESSION_SECRET is not set in backend/.env; using an ephemeral local secret for this process.",
      );
    }
    return localFallbackSecret;
  }
  throw new Error("SESSION_SECRET is missing or too short");
}

function cookieName(request, env) {
  return isLocalPreview(request, env)
    ? "msu_preview_session"
    : "__Host-msu_session";
}

export function sessionCookie(request, env, token = "", maxAge = duration) {
  if (isLocalPreview(request, env)) {
    return `${cookieName(request, env)}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
  }
  return `${cookieName(request, env)}=${token}; Path=/; HttpOnly; SameSite=None; Secure; Max-Age=${maxAge}`;
}

function rawTokenFrom(request, env) {
  const name = cookieName(request, env);
  const cookies = (request.headers.get("Cookie") ?? "")
    .split(";")
    .map((cookie) => cookie.trim());
  const value = cookies
    .find((cookie) => cookie.startsWith(name + "="))
    ?.slice(name.length + 1);
  return value || null;
}

async function verifiedPayloadFrom(request, env) {
  const token = rawTokenFrom(request, env);
  if (!token) return null;
  return verifyJwt(token, sessionSecret(request, env));
}

export async function sessionMember(db, request, env) {
  const payload = await verifiedPayloadFrom(request, env);
  if (!payload) return null;
  const [member] = await db.execute(
    `
    SELECT m.mem_id AS id, m.mem_name AS name, r.role_name AS roleName
    FROM Member_Session s JOIN Member m ON m.mem_id = s.mem_id
    JOIN \`Role\` r ON r.role_id = m.role_id
    WHERE s.token_hash = ? AND s.mem_id = ? AND s.expires_at > UTC_TIMESTAMP()`,
    [await digest(payload.jti), Number(payload.sub)],
  );
  return member ?? null;
}

export function isAdmin(member) {
  return member?.roleName === "ADMIN";
}

export function canManageEvents(member) {
  return member?.roleName === "ADMIN" || member?.roleName === "MEMBER";
}

export async function revokeSession(db, request, env) {
  const payload = await verifiedPayloadFrom(request, env);
  if (payload) {
    await db.execute("DELETE FROM Member_Session WHERE token_hash = ?", [
      await digest(payload.jti),
    ]);
  }
}

export async function startSession(db, request, env, member) {
  const memberId = typeof member === "object" ? member.id : member;
  const memberName = typeof member === "object" ? member.name : undefined;
  const roleName = typeof member === "object" ? member.roleName : undefined;
  const jti = randomToken();
  await revokeSession(db, request, env);
  await db.execute(
    "INSERT INTO Member_Session (token_hash, mem_id, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 8 HOUR))",
    [await digest(jti), memberId],
  );
  const now = Math.floor(Date.now() / 1000);
  const jwt = await signJwt(
    {
      sub: String(memberId),
      jti,
      name: memberName,
      role: roleName,
      iat: now,
      exp: now + duration,
    },
    sessionSecret(request, env),
  );
  return sessionCookie(request, env, jwt);
}
