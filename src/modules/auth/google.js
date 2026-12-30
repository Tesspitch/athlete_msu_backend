import { randomToken } from "./password.js";
import { apiJson, isLocalPreview } from "./request-security.js";
import { canManageEvents, sessionSecret, startSession } from "./sessions.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const stateCookieBase = "msu_google_oauth";
const allowedReturnPaths = new Set(["/", "/admin/", "/register/", "/events/", "/account/"]);

function base64UrlEncode(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9\-_]+$/.test(value)) return null;
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secret, usage) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage],
  );
}

async function signState(payload, secret) {
  const data = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret, "sign");
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(data)));
  return `${data}.${base64UrlEncode(sig)}`;
}

async function verifyState(token, secret) {
  if (typeof token !== "string" || token.length > 2048) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const sigBytes = base64UrlDecode(sig);
  const dataBytes = base64UrlDecode(data);
  if (!sigBytes || !dataBytes) return null;
  const key = await importHmacKey(secret, "verify");
  const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(data));
  if (!valid) return null;
  try {
    const payload = JSON.parse(decoder.decode(dataBytes));
    if (!payload || typeof payload !== "object" || payload.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function stateCookieName(request, env) {
  return isLocalPreview(request, env) ? stateCookieBase : `__Host-${stateCookieBase}`;
}

function stateCookieHeader(request, env, value, maxAge = 600) {
  const secure = isLocalPreview(request, env) ? "" : "; Secure";
  return `${stateCookieName(request, env)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function readCookie(request, name) {
  const cookies = (request.headers.get("Cookie") ?? "").split(";").map((c) => c.trim());
  return cookies.find((c) => c.startsWith(name + "="))?.slice(name.length + 1) ?? null;
}

function safeNextPath(raw, requestOrigin) {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) {
    return "/";
  }
  try {
    const url = new URL(raw, requestOrigin);
    if (url.origin !== requestOrigin || !allowedReturnPaths.has(url.pathname)) return "/";
    return url.pathname + url.search;
  } catch {
    return "/";
  }
}

function googleConfig(request, env) {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  const origin = new URL(request.url).origin;
  const redirectUri = env.GOOGLE_REDIRECT_URI?.trim() || `${origin}/api/auth/google/callback`;
  return { clientId, clientSecret, redirectUri, origin };
}

function redirectTo(location, extraHeaders = {}) {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store", ...extraHeaders });
  return new Response(null, { status: 302, headers });
}

function allowedFrontendOrigins(env) {
  return (env.APP_ORIGIN ?? "")
    .split(",")
    .map((item) => item.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

function resolveFrontendOrigin(request, env) {
  if (isLocalPreview(request, env)) {
    return new URL(request.url).origin;
  }
  const allowed = allowedFrontendOrigins(env);
  const referer = request.headers.get("Referer");
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (allowed.includes(refOrigin)) return refOrigin;
    } catch {}
  }
  return allowed[0] || new URL(request.url).origin;
}

function accountErrorRedirect(request, env, code, returnOrigin) {
  const base = returnOrigin || resolveFrontendOrigin(request, env);
  return redirectTo(`${base}/account/?error=${encodeURIComponent(code)}`, {
    "Set-Cookie": stateCookieHeader(request, env, "", 0),
  });
}

export function isGoogleConfigured(env) {
  return Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
}

export async function handleGoogleAuth(db, request, env, action) {
  if (request.method !== "GET") return apiJson({ message: "ไม่รองรับวิธีเรียกนี้" }, 405);
  const config = googleConfig(request, env);
  if (!config) {
    if (action === "start") return accountErrorRedirect(request, env, "google_config");
    return apiJson({ message: "ยังไม่ได้ตั้งค่า Google OAuth ในระบบ" }, 503);
  }

  const url = new URL(request.url);
  if (action === "start") {
    const state = randomToken();
    const nonce = randomToken();
    const codeVerifier = randomToken();
    const returnOrigin = resolveFrontendOrigin(request, env);
    const challengeHash = new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(codeVerifier)),
    );
    const codeChallenge = base64UrlEncode(challengeHash);
    const next = safeNextPath(url.searchParams.get("next"), config.origin);
    const stateToken = await signState(
      {
        state,
        nonce,
        codeVerifier,
        next,
        returnOrigin,
        exp: Math.floor(Date.now() / 1000) + 600,
      },
      sessionSecret(request, env),
    );
    const googleUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    googleUrl.searchParams.set("client_id", config.clientId);
    googleUrl.searchParams.set("redirect_uri", config.redirectUri);
    googleUrl.searchParams.set("response_type", "code");
    googleUrl.searchParams.set("scope", "openid email profile");
    googleUrl.searchParams.set("state", state);
    googleUrl.searchParams.set("nonce", nonce);
    googleUrl.searchParams.set("code_challenge", codeChallenge);
    googleUrl.searchParams.set("code_challenge_method", "S256");
    googleUrl.searchParams.set("prompt", "select_account");
    return redirectTo(googleUrl.toString(), {
      "Set-Cookie": stateCookieHeader(request, env, stateToken, 600),
    });
  }

  if (action !== "callback") return apiJson({ message: "ไม่พบเส้นทาง" }, 404);
  if (!db) return accountErrorRedirect(request, env, "google_failed");

  if (url.searchParams.get("error")) {
    return accountErrorRedirect(request, env, "google_cancelled");
  }
  const code = url.searchParams.get("code");
  const returnedState = url.searchParams.get("state");
  const rawStateCookie = readCookie(request, stateCookieName(request, env));
  const savedState = rawStateCookie
    ? await verifyState(rawStateCookie, sessionSecret(request, env))
    : null;
  if (!code || !returnedState || !savedState || savedState.state !== returnedState) {
    return accountErrorRedirect(request, env, "google_failed");
  }

  try {
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
        grant_type: "authorization_code",
        code_verifier: savedState.codeVerifier,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!tokenResponse.ok) {
      console.error("[auth] Google token exchange failed:", tokenResponse.status);
      return accountErrorRedirect(request, env, "google_failed");
    }
    const tokens = await tokenResponse.json();
    if (!tokens?.id_token) {
      return accountErrorRedirect(request, env, "google_failed");
    }

    const infoUrl = new URL("https://oauth2.googleapis.com/tokeninfo");
    infoUrl.searchParams.set("id_token", tokens.id_token);
    const infoResponse = await fetch(infoUrl.toString(), {
      signal: AbortSignal.timeout(10000),
    });
    if (!infoResponse.ok) {
      console.error("[auth] Google tokeninfo failed:", infoResponse.status);
      return accountErrorRedirect(request, env, "google_failed");
    }
    const info = await infoResponse.json();
    const validIssuer =
      info.iss === "https://accounts.google.com" || info.iss === "accounts.google.com";
    const emailVerified = info.email_verified === true || info.email_verified === "true";
    const email = typeof info.email === "string" ? info.email.trim().toLowerCase() : "";
    if (
      !validIssuer ||
      info.aud !== config.clientId ||
      info.nonce !== savedState.nonce ||
      Number(info.exp) <= Math.floor(Date.now() / 1000) ||
      !emailVerified ||
      !email ||
      email.length > 64
    ) {
      return accountErrorRedirect(request, env, "google_unverified");
    }

    const rows = await db.execute(
      `SELECT m.mem_id AS id, m.mem_name AS name, r.role_name AS roleName
       FROM Member m JOIN \`Role\` r ON r.role_id = m.role_id
       WHERE m.username = ? LIMIT 2`,
      [email],
    );
    let member = rows.length === 1 ? rows[0] : null;
    if (!member) {
      const displayName =
        (typeof info.name === "string" && info.name.trim().slice(0, 150)) ||
        email.split("@")[0].slice(0, 150);
      const uuid = crypto.randomUUID();
      const nonUsableHash = `!google:${randomToken()}`;
      const result = await db.execute(
        `INSERT INTO Member (role_id, mem_uuid, mem_name, username, password_hash)
         SELECT MIN(role_id), ?, ?, ?, ? FROM \`Role\` WHERE BINARY role_name = 'GUEST' HAVING COUNT(*) = 1`,
        [uuid, displayName, email, nonUsableHash],
        { fullResult: true },
      );
      if (result.rowsAffected !== 1) {
        return accountErrorRedirect(request, env, "google_failed");
      }
      const [created] = await db.execute(
        `SELECT m.mem_id AS id, m.mem_name AS name, r.role_name AS roleName
         FROM Member m JOIN \`Role\` r ON r.role_id = m.role_id
         WHERE m.mem_uuid = ? LIMIT 1`,
        [uuid],
      );
      member = created;
    }

    const sessionCookieHeader = await startSession(db, request, env, member);
    const nextPath = safeNextPath(savedState.next, config.origin);
    const allowed = allowedFrontendOrigins(env);
    const targetOrigin =
      savedState.returnOrigin && (isLocalPreview(request, env) || allowed.includes(savedState.returnOrigin))
        ? savedState.returnOrigin
        : resolveFrontendOrigin(request, env);
    const finalPath =
      nextPath.startsWith("/admin/") && !canManageEvents(member) ? "/" : nextPath;
    const headers = new Headers({
      Location: `${targetOrigin}${finalPath}`,
      "Cache-Control": "no-store",
    });
    headers.append("Set-Cookie", stateCookieHeader(request, env, "", 0));
    headers.append("Set-Cookie", sessionCookieHeader);
    return new Response(null, { status: 302, headers });
  } catch (error) {
    console.error("[auth] Google callback failed:", error?.code ?? "", error?.message ?? String(error));
    return accountErrorRedirect(request, env, "google_failed");
  }
}
