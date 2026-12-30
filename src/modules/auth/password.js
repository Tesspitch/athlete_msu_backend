import { scrypt, timingSafeEqual } from "node:crypto";

const PBKDF2_ITERATIONS = 100_000;
const encoder = new TextEncoder();

export function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

export function randomToken() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

export async function digest(value) {
  return hex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(value)),
    ),
  );
}

function hexToBytes(value) {
  return Uint8Array.from(value.match(/../g), (part) =>
    Number.parseInt(part, 16),
  );
}

async function derivePbkdf2(password, saltBytes, iterations = PBKDF2_ITERATIONS) {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: saltBytes,
      iterations,
    },
    keyMaterial,
    256,
  );
  return new Uint8Array(bits);
}

function deriveLegacyScrypt(password, salt, N, r, p) {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      32,
      { N, r, p, maxmem: Math.max(64 * 1024 * 1024, 256 * N * r) },
      (error, result) => {
        if (error) reject(error);
        else resolve(new Uint8Array(result));
      },
    );
  });
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const derived = await derivePbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$sha256$${PBKDF2_ITERATIONS}$${hex(salt)}$${hex(derived)}`;
}

export async function verifyPassword(password, stored) {
  const raw = typeof stored === "string" ? stored : "";

  const pbkdf2Match = /^pbkdf2\$sha256\$(\d{4,7})\$([a-f0-9]{32})\$([a-f0-9]{64})$/.exec(raw);
  if (pbkdf2Match) {
    const iterations = Number(pbkdf2Match[1]);
    if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 1_000_000) {
      return false;
    }
    const calculated = await derivePbkdf2(password, hexToBytes(pbkdf2Match[2]), iterations);
    return timingSafeEqual(calculated, hexToBytes(pbkdf2Match[3]));
  }

  const scryptMatch = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([a-f0-9]{32})\$([a-f0-9]{64})$/.exec(raw);
  if (scryptMatch) {
    try {
      const N = Number(scryptMatch[1]);
      const r = Number(scryptMatch[2]);
      const p = Number(scryptMatch[3]);
      const calculated = await deriveLegacyScrypt(password, hexToBytes(scryptMatch[4]), N, r, p);
      return timingSafeEqual(calculated, hexToBytes(scryptMatch[5]));
    } catch (error) {
      console.error("[auth] legacy scrypt verify failed:", error?.message ?? String(error));
      return false;
    }
  }

  // Constant-time dummy work when user does not exist or uses Google OAuth
  await derivePbkdf2(password, new Uint8Array(16), PBKDF2_ITERATIONS);
  return false;
}
