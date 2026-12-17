/**
 * V5.4 — DEVELOPER ACCESS.
 *
 * One preset developer account that can use every admin option for every client. Design rules:
 *  - NO default credentials. With DEV_USERNAME + (DEV_PASSWORD_HASH | DEV_PASSWORD) unset the login is disabled (503).
 *  - Prefer DEV_PASSWORD_HASH (scrypt, `npm run dev:hash-password`); a plain DEV_PASSWORD still works but is warned about.
 *  - Credentials are compared in constant time (username AND password, always both, so timing never says which was wrong).
 *  - Brute force: 5 failures per client IP in 15 minutes → locked for 15 minutes (in memory; resets on restart).
 *  - The session is a stateless HMAC-signed token (default 8 h, DEV_TOKEN_TTL_HOURS), sent as `Authorization: Bearer …`
 *    (or `x-dev-token`). The browser keeps it in sessionStorage only. Only built-in node:crypto is used.
 */
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Request } from "express";

const env = () => ({
  user: process.env.DEV_USERNAME || "",
  hash: process.env.DEV_PASSWORD_HASH || "",
  plain: process.env.DEV_PASSWORD || "",
  secret: process.env.DEV_TOKEN_SECRET || "",
  ttlMs: Math.max(0.25, Number(process.env.DEV_TOKEN_TTL_HOURS || 8) || 8) * 3600_000,
});
export const developerEnabled = (): boolean => { const e = env(); return !!e.user && !!(e.hash || e.plain); };
export const developerUsesPlainPassword = (): boolean => { const e = env(); return !!e.user && !e.hash && !!e.plain; };

/* ── password hashing (scrypt) ─────────────────────────────────────── */
export const hashPassword = (password: string): string => {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${scryptSync(password, salt, 64).toString("hex")}`;
};
export const verifyPassword = (password: string, stored: string): boolean => {
  const [alg, saltHex, hashHex] = String(stored).split("$");
  if (alg !== "scrypt" || !saltHex || !hashHex) return false;
  try {
    const want = Buffer.from(hashHex, "hex");
    const got = scryptSync(password, Buffer.from(saltHex, "hex"), want.length);
    return want.length === got.length && timingSafeEqual(want, got);
  } catch { return false; }
};
const eq = (a: string, b: string): boolean => {           // constant-time string equality (hash first → equal length)
  const x = createHash("sha256").update(a).digest(); const y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y);
};
export const checkCredentials = (username: string, password: string): boolean => {
  const e = env(); if (!developerEnabled()) return false;
  const userOk = eq(String(username), e.user);
  const passOk = e.hash ? verifyPassword(String(password), e.hash) : eq(String(password), e.plain);
  return userOk && passOk;
};

/* ── brute-force guard ─────────────────────────────────────────────── */
const attempts = new Map<string, { n: number; first: number; lockedUntil: number }>();
const WINDOW = 15 * 60_000, MAX_FAILS = 5;
export const loginLockedFor = (ip: string): number => { const a = attempts.get(ip); return a && a.lockedUntil > Date.now() ? Math.ceil((a.lockedUntil - Date.now()) / 1000) : 0; };
export const noteLoginFailure = (ip: string): void => {
  const now = Date.now(); let a = attempts.get(ip);
  if (!a || now - a.first > WINDOW) a = { n: 0, first: now, lockedUntil: 0 };
  a.n++; if (a.n >= MAX_FAILS) a.lockedUntil = now + WINDOW;
  attempts.set(ip, a);
};
export const noteLoginSuccess = (ip: string): void => { attempts.delete(ip); };
export const __resetLoginGuard = (): void => attempts.clear();

/* ── signed session token ──────────────────────────────────────────── */
const secretKey = (): string => { const e = env(); return e.secret || createHash("sha256").update(`chatbot-dev|${e.user}|${e.hash || e.plain}`).digest("hex"); };
const b64 = (s: string) => Buffer.from(s).toString("base64url");
const sign = (body: string) => createHmac("sha256", secretKey()).update(body).digest("base64url");
export const signDeveloperToken = (now = Date.now()): { token: string; expiresAt: number } => {
  const e = env(); const expiresAt = now + e.ttlMs;
  const body = b64(JSON.stringify({ sub: e.user, iat: now, exp: expiresAt, v: 1 }));
  return { token: `${body}.${sign(body)}`, expiresAt };
};
export const verifyDeveloperToken = (token: string, now = Date.now()): { sub: string; exp: number } | null => {
  if (!developerEnabled() || !token) return null;
  const [body, sig] = String(token).split(".");
  if (!body || !sig) return null;
  const want = sign(body);
  if (sig.length !== want.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof p.exp !== "number" || p.exp < now || p.sub !== env().user) return null;
    return { sub: p.sub, exp: p.exp };
  } catch { return null; }
};
export const developerTokenOf = (req: Request): string => {
  const h = String(req.header("authorization") || "");
  return h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : String(req.header("x-dev-token") || "");
};
/** True when the request carries a valid developer session — every admin guard treats that as full access. */
export const isDeveloperRequest = (req: Request): boolean => !!verifyDeveloperToken(developerTokenOf(req));
