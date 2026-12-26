const encoder = new TextEncoder();
const decoder = new TextDecoder();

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

export async function signJwt(payload, secret) {
  const headerSegment = base64UrlEncode(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payloadSegment = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const data = `${headerSegment}.${payloadSegment}`;
  const key = await importHmacKey(secret, "sign");
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(data)));
  return `${data}.${base64UrlEncode(signature)}`;
}

export async function verifyJwt(token, secret) {
  if (typeof token !== "string" || token.length > 4096) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerSegment, payloadSegment, signatureSegment] = parts;
  const headerBytes = base64UrlDecode(headerSegment);
  const payloadBytes = base64UrlDecode(payloadSegment);
  const signatureBytes = base64UrlDecode(signatureSegment);
  if (!headerBytes || !payloadBytes || !signatureBytes) return null;

  let header;
  let payload;
  try {
    header = JSON.parse(decoder.decode(headerBytes));
    payload = JSON.parse(decoder.decode(payloadBytes));
  } catch {
    return null;
  }
  if (header?.alg !== "HS256" || header?.typ !== "JWT") return null;

  const key = await importHmacKey(secret, "verify");
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    signatureBytes,
    encoder.encode(`${headerSegment}.${payloadSegment}`),
  );
  if (!valid) return null;

  const now = Math.floor(Date.now() / 1000);
  if (
    !payload ||
    typeof payload !== "object" ||
    typeof payload.exp !== "number" ||
    payload.exp <= now ||
    (typeof payload.iat === "number" && payload.iat > now + 60) ||
    typeof payload.jti !== "string" ||
    !/^[a-f0-9]{64}$/.test(payload.jti) ||
    typeof payload.sub !== "string" ||
    !/^[1-9][0-9]*$/.test(payload.sub)
  ) {
    return null;
  }
  return payload;
}
