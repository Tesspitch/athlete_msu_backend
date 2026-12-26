import { scrypt, timingSafeEqual } from "node:crypto";

const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 40 * 1024 * 1024 };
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

function bytes(value) {
  return Uint8Array.from(value.match(/../g), (part) =>
    Number.parseInt(part, 16),
  );
}

function derive(password, salt) {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, scryptOptions, (error, result) => {
      if (error) reject(error);
      else resolve(result);
    });
  });
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `scrypt$32768$8$3$${hex(salt)}$${hex(await derive(password, salt))}`;
}

export async function verifyPassword(password, stored) {
  const parts = /^scrypt\$32768\$8\$3\$([a-f0-9]{32})\$([a-f0-9]{64})$/.exec(
    stored ?? "",
  );
  // Keep the same derivation cost when a username is unknown.
  const calculated = await derive(
    password,
    parts ? bytes(parts[1]) : new Uint8Array(16),
  );
  return Boolean(parts && timingSafeEqual(calculated, bytes(parts[2])));
}
