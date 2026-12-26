/**
 * V5.4 — DEVELOPER ACCESS.
 *
 * One preset developer account that can use every admin option for every client. Design rules:
 *  - NO default credentials. With DEV_USERNAME + (DEV_PASSWORD_HASH | DEV_PASSWORD) unset the login is disabled (503).
 *  - Prefer DEV_PASSWORD_HASH (scrypt, `npm run hash-password`); a plain DEV_PASSWORD still works but is warned about.
 *  - Owner-safe diagnostics name the failure class (username / password / mangled hash) — this is the single operator account, and the brute-force guard still applies.
 *  - Brute force: 5 failures per client IP in 15 minutes → locked for 15 minutes (Phase 8: durable in rate_limit_buckets, shared across instances/restarts; in-memory fallback if the DB is down).
 *  - The session is a stateless HMAC-signed token (default 8 h, DEV_TOKEN_TTL_HOURS), sent as `Authorization: Bearer …`
 *    (or `x-dev-token`). The browser keeps it in sessionStorage only. Only built-in node:crypto is used.
 */
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { loadRevokedTokenHashes, loginLockedForDurable, noteLoginFailureDurable, noteLoginSuccessDurable, persistRevokedToken } from "../../../shared/durable-state";

/* Env values pasted into Dokploy/compose panels often arrive quoted or
   padded; strip one pair of surrounding quotes and trim. */
const cleanEnv = (v: string | undefined): string => {
  let s = String(v || "").trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) s = s.slice(1, -1).trim();
  return s;
};
/* A scrypt hash written scrypt$<salt>$<hash> is MANGLED by Dokploy /
   docker-compose variable interpolation: $salt and $hash are read as
   variable references and replaced (usually with empty), so the server
   sees e.g. "scrypt$" and every password fails. Defences, all supported:
   - colon form scrypt:<salt>:<hash> (what `npm run hash-password` prints
     first — no $ at all, paste-safe everywhere);
   - $$-escaped form scrypt$$<salt>$$<hash> in compose/Dokploy, which
     interpolation turns back into single $ (and if it arrives literally
     with $$, we normalise it here too);
   - legacy single-$ form in a plain .env file. */
export const normalizeHash = (raw: string): string => cleanEnv(raw).replace(/\$\$/g, "$");
const env = () => ({
  user: cleanEnv(process.env.DEV_USERNAME),
  hash: normalizeHash(process.env.DEV_PASSWORD_HASH || ""),
  plain: cleanEnv(process.env.DEV_PASSWORD),
  secret: cleanEnv(process.env.DEV_TOKEN_SECRET),
  ttlMs: Math.max(0.25, Number(process.env.DEV_TOKEN_TTL_HOURS || 8) || 8) * 3600_000,
});
export const developerEnabled = (): boolean => { const e = env(); return !!e.user && !!(e.hash || e.plain); };
export const developerUsesPlainPassword = (): boolean => { const e = env(); return !!e.user && !e.hash && !!e.plain; };

export type HashFormat = "valid" | "invalid";
/** Strict shape check: scrypt[:$]<32 hex salt>[:$]<128 hex hash>. Anything
 *  else (missing/short/non-hex parts) is the interpolation-mangled case. */
export const hashFormat = (stored: string): HashFormat => {
  const parts = normalizeHash(stored).split(/[:$]/);
  if (parts.length !== 3 || parts[0] !== "scrypt") return "invalid";
  return /^[0-9a-f]{32}$/i.test(parts[1]) && /^[0-9a-f]{128}$/i.test(parts[2]) ? "valid" : "invalid";
};
export interface DeveloperCredentialInfo {
  username: string;                       // configured DEV_USERNAME (not a secret)
  type: "hash" | "plain" | "hash+plain" | "none";
  hashFormat: HashFormat | null;          // null when no hash is set
  usable: boolean;                        // a login can actually succeed
}
export const developerCredentialInfo = (): DeveloperCredentialInfo => {
  const e = env();
  const type = e.hash && e.plain ? "hash+plain" : e.hash ? "hash" : e.plain ? "plain" : "none";
  const fmt = e.hash ? hashFormat(e.hash) : null;
  return { username: e.user, type, hashFormat: fmt, usable: !!e.user && (fmt === "valid" || !!e.plain) };
};

/* ── password hashing (scrypt) ─────────────────────────────────────── */
/** New hashes use the colon form — no $, so Dokploy/compose interpolation
 *  cannot mangle them. verifyPassword accepts colon, $ and $$ forms. */
export const hashPassword = (password: string): string => {
  const salt = randomBytes(16);
  return `scrypt:${salt.toString("hex")}:${scryptSync(password, salt, 64).toString("hex")}`;
};
export const verifyPassword = (password: string, stored: string): boolean => {
  if (hashFormat(stored) !== "valid") return false;
  const [, saltHex, hashHex] = normalizeHash(stored).split(/[:$]/);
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
export type CredentialDiagnosis =
  | { ok: true; code: "OK" }
  | { ok: false; code: "DEV_LOGIN_NOT_CONFIGURED" | "DEV_USERNAME_MISMATCH" | "DEV_PASSWORD_MISMATCH" | "DEV_HASH_FORMAT_INVALID"; configuredUsername: string };
/** Owner-safe, specific diagnosis for the single operator login. Order:
 *  mangled hash first (it makes every password "wrong"), then username,
 *  then password. A plain DEV_PASSWORD still works as a temporary path
 *  even while a mangled hash is present. */
export const diagnoseCredentials = (username: string, password: string): CredentialDiagnosis => {
  const e = env(); const info = developerCredentialInfo();
  if (!developerEnabled()) return { ok: false, code: "DEV_LOGIN_NOT_CONFIGURED", configuredUsername: e.user };
  const userOk = eq(String(username).trim(), e.user);
  const hashUsable = !!e.hash && info.hashFormat === "valid";
  const passOk = (hashUsable && verifyPassword(String(password), e.hash)) || (!!e.plain && eq(String(password), e.plain));
  if (userOk && passOk) return { ok: true, code: "OK" };
  if (e.hash && info.hashFormat === "invalid" && !e.plain)
    return { ok: false, code: "DEV_HASH_FORMAT_INVALID", configuredUsername: e.user };
  if (!userOk) return { ok: false, code: "DEV_USERNAME_MISMATCH", configuredUsername: e.user };
  return { ok: false, code: "DEV_PASSWORD_MISMATCH", configuredUsername: e.user };
};
export const checkCredentials = (username: string, password: string): boolean => diagnoseCredentials(username, password).ok;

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
/* Phase 8 durable lockout (scope dev-login): the controller uses these;
   the sync trio above stays as the in-memory fallback layer. */
export const loginLockedForAsync = (ip: string): Promise<number> =>
  loginLockedForDurable("dev-login", ip, MAX_FAILS).then((d) => Math.max(d, loginLockedFor(ip)));
export const noteLoginFailureAsync = async (ip: string): Promise<void> => {
  noteLoginFailure(ip);
  await noteLoginFailureDurable("dev-login", ip, MAX_FAILS, WINDOW).catch(() => undefined);
};
export const noteLoginSuccessAsync = async (ip: string): Promise<void> => {
  noteLoginSuccess(ip);
  await noteLoginSuccessDurable("dev-login", ip).catch(() => undefined);
};

/* ── signed session token ──────────────────────────────────────────── */
const secretKey = (): string => { const e = env(); return e.secret || createHash("sha256").update(`chatbot-dev|${e.user}|${e.hash || e.plain}`).digest("hex"); };
const b64 = (s: string) => Buffer.from(s).toString("base64url");
const sign = (body: string) => createHmac("sha256", secretKey()).update(body).digest("base64url");
const revokedTokenHashes = new Set<string>();
const tokenHash = (t: string): string => createHash("sha256").update(String(t)).digest("hex");
/** Phase 8: refresh the in-memory revocation cache from revoked_tokens.
 *  Called at server startup and every REVOCATION_CACHE_TTL_MS (30 s), so a
 *  logout survives restart and propagates between instances within ~30 s.
 *  Sync verifyDeveloperToken reads the cache (every guard stays sync);
 *  requireDeveloper additionally checks the DB directly. */
export const __resetRevokedCache = (): void => revokedTokenHashes.clear(); // restart simulation in tests
export const refreshRevokedTokens = async (): Promise<boolean> => {
  const hashes = await loadRevokedTokenHashes().catch(() => null);
  if (!hashes) return false;
  revokedTokenHashes.clear();
  for (const h of hashes) revokedTokenHashes.add(h);
  return true;
};
/** Owner update: POST /api/dev/logout revokes the presented session token.
 *  Phase 8: persisted (hash only) in revoked_tokens + cached immediately;
 *  returns whether the durable write landed. */
export const revokeDeveloperToken = async (token: string): Promise<boolean> => {
  const claims = token ? verifyDeveloperToken(token) : null;
  if (!token || !claims) return false;
  revokedTokenHashes.add(tokenHash(token));
  await persistRevokedToken(tokenHash(token), claims.sub, claims.exp).catch(() => false);
  return true;
};
export const signDeveloperToken = (now = Date.now()): { token: string; expiresAt: number } => {
  const e = env(); const expiresAt = now + e.ttlMs;
  const body = b64(JSON.stringify({ sub: e.user, iat: now, exp: expiresAt, v: 1, jti: randomBytes(12).toString("base64url") }));
  return { token: `${body}.${sign(body)}`, expiresAt };
};
export const verifyDeveloperToken = (token: string, now = Date.now()): { sub: string; exp: number } | null => {
  if (!developerEnabled() || !token || revokedTokenHashes.has(tokenHash(token))) return null;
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
