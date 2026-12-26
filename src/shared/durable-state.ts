/**
 * Phase 8 — scale/security durable state.
 *
 * What used to be process-memory only (and therefore reset on restart and
 * diverged between instances) now lives in PostgreSQL, using the V7 tables
 * that already existed (webhook_events, rate_limit_buckets) plus one new
 * additive table (revoked_tokens):
 *   - webhook / channel-event dedupe  -> webhook_events (unique provider+id)
 *   - public rate-limit buckets       -> rate_limit_buckets (atomic increment)
 *   - owner/portal login lockouts     -> rate_limit_buckets (scope dev-login /
 *                                        portal-login, one row per identity+IP)
 *   - owner session-token revocation  -> revoked_tokens (hash only) + a
 *                                        short-TTL in-memory cache refreshed
 *                                        from the DB (see dev.auth)
 * Every helper FAILS OPEN to a bounded in-memory fallback when the DB (or a
 * pre-migration table) is unavailable: a DB blip must not lock the owner
 * out, drop a customer message, or take every widget down. The fallback is
 * reported via `persisted:false` where the caller can surface it.
 *
 * Also here: secret redaction (audit metadata / drafts / stored webhook
 * payloads), trusted client-IP resolution (never the raw X-Forwarded-For
 * header — Express `req.ip` already applies the `trust proxy` setting, so a
 * spoofed XFF entry from a direct caller cannot mint a fresh identity), and
 * production startup security warnings.
 */
import { createHash, randomUUID } from "node:crypto";
import { prisma } from "./prisma";

const db = (): any => prisma as any;
export const sha256Hex = (input: string | Buffer): string =>
  createHash("sha256").update(input).digest("hex");

/* ── secret redaction ──────────────────────────────────────────────────── */
const SECRET_KEY_RE =
  /(pass(word)?|secret|token|api[_-]?key|licen[cs]e[_-]?key|client[_-]?secret|authorization|cookie|private[_-]?key|encryption[_-]?key|access[_-]?key|credential|jwt|hash)/i;
// Value shapes that are secrets wherever they appear (samples, drafts, audit).
const SECRET_VALUE_RES: RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\bsk-[A-Za-z0-9_-]{12,}/g,
  /\bAIza[0-9A-Za-z_-]{20,}/g,
  /\bEAAB[A-Za-z0-9]{20,}/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/g,
  /\bghp_[A-Za-z0-9]{20,}/g,
  /\bcs_[A-Za-z0-9_-]{12,}/g,
  /\bscrypt[:$][0-9a-f]{16,}[:$][0-9a-f]{32,}/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g, // JWT
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /([?&](?:access_token|api_key|apikey|token|secret|key)=)[^&\s"']+/gi,
];
export const REDACTED = "[redacted]";

export function redactString(s: string): string {
  let out = String(s);
  for (const re of SECRET_VALUE_RES) out = out.replace(re, (m, g1) => (g1 ? `${g1}${REDACTED}` : REDACTED));
  return out;
}

/** Deep-redact a JSON-ish value: secret-named keys lose their value whole,
 *  secret-shaped strings are scrubbed anywhere. Bounded depth/breadth so a
 *  hostile payload cannot make audit writing expensive. */
export function redactSecrets<T>(value: T, depth = 0): T {
  if (typeof value === "string") return redactString(value) as T;
  if (!value || typeof value !== "object" || depth > 6) return value;
  if (value instanceof Date) return value;
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => redactSecrets(v, depth + 1)) as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
    out[k] = SECRET_KEY_RE.test(k) && v !== null && v !== undefined && v !== ""
      ? REDACTED
      : redactSecrets(v, depth + 1);
  }
  return out as T;
}

/* ── trusted client IP / proxy ─────────────────────────────────────────── */
/**
 * Client IP for rate limits, lockouts and audit. Uses Express `req.ip`
 * (which applies the app's `trust proxy` setting) or the socket address —
 * NEVER the raw `x-forwarded-for` header, whose first entry is whatever a
 * direct caller chose to send (XFF spoofing minted unlimited fresh
 * rate-limit buckets / login identities before Phase 8).
 */
export function clientIp(req: any): string {
  const raw = String(req?.ip || req?.socket?.remoteAddress || req?.connection?.remoteAddress || "").trim();
  return raw.replace(/^::ffff:/i, "") || "unknown";
}

/** TRUST_PROXY env -> Express setting. Default 1 hop: Dokploy/Hostinger put
 *  exactly one reverse proxy (Traefik) in front, so Express trusts the
 *  socket peer and takes the XFF entry that proxy appended (the real
 *  client); attacker-supplied earlier entries are ignored. `false`/`0` =
 *  direct exposure (XFF ignored entirely); a number = that many hops;
 *  `true` = trust everything (only behind a proxy that strips XFF);
 *  anything else is passed through (IP/CIDR/subnet list). */
export function trustProxySetting(env: NodeJS.ProcessEnv = process.env): boolean | number | string {
  const v = String(env.TRUST_PROXY ?? "").trim();
  if (!v) return 1;
  if (/^(false|0|no|off)$/i.test(v)) return false;
  if (/^(true|yes|on)$/i.test(v)) return true;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}

/** Strict domain allowlist: explicit env wins; unset = strict in
 *  production, relaxed in development (local SDK/curl without Origin). */
export function domainStrictEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.DOMAIN_ALLOWLIST_STRICT ?? "").trim().toLowerCase();
  if (v === "true" || v === "1" || v === "yes") return true;
  if (v === "false" || v === "0" || v === "no") return false;
  return env.NODE_ENV === "production";
}

/** Production misconfiguration warnings (logged at startup, shown in the
 *  Owner Console system status). Warnings only — never a boot refusal, so a
 *  warning can never take a working deployment down. */
export function startupSecurityWarnings(env: NodeJS.ProcessEnv = process.env): string[] {
  const w: string[] = [];
  if (env.NODE_ENV !== "production") return w;
  if (!String(env.CORS_ORIGINS || "").trim())
    w.push("CORS_ORIGINS is unset in production: any browser Origin is reflected with credentials (the widget needs arbitrary client sites, and public surfaces stay domain-allowlist guarded). Set CORS_ORIGINS to the frontend + widget site origins to restrict reflection — forgetting a widget site there blocks its chat in the browser.");
  if (String(env.CORS_ORIGINS || "").split(",").some((s) => s.trim() === "*"))
    w.push("CORS_ORIGINS contains \"*\": remove it and list explicit origins.");
  if (trustProxySetting(env) === true)
    w.push("TRUST_PROXY=true trusts the whole X-Forwarded-For chain: a direct caller can spoof its IP for rate limits/lockouts. Use TRUST_PROXY=1 behind Dokploy/Traefik (the default), or false when directly exposed.");
  if (!domainStrictEnabled(env))
    w.push("DOMAIN_ALLOWLIST_STRICT=false in production: calls with no Origin/Referer bypass the per-client domain allowlist (server SDKs should present the client secret instead).");
  if (String(env.LICENSE_MODE || "open").toLowerCase() !== "enforce")
    w.push("LICENSE_MODE is not \"enforce\" in production: licence gating is open.");
  if (env.DEV_PASSWORD && !env.DEV_PASSWORD_HASH)
    w.push("DEV_PASSWORD (plain) is set without DEV_PASSWORD_HASH: replace it with the scrypt hash from `npm run hash-password`.");
  if (env.CHATBOT_ALLOW_INSECURE_ADMIN === "true")
    w.push("CHATBOT_ALLOW_INSECURE_ADMIN=true in production (ignored by the admin guard, but remove it).");
  return w;
}

/* ── opportunistic cleanup (throttled, best-effort) ────────────────────── */
let lastCleanup = 0;
function maybeCleanup(now = Date.now()): void {
  if (now - lastCleanup < 60_000) return;
  lastCleanup = now;
  const d = db();
  void (async () => {
    try { await d.rateLimitBucket?.deleteMany?.({ where: { expiresAt: { lt: new Date(now) } } }); } catch { /* pre-migration */ }
    try { await d.revokedToken?.deleteMany?.({ where: { expiresAt: { lt: new Date(now) } } }); } catch { /* pre-migration */ }
    // Webhook dedupe rows: Meta retries within hours; 30 days is generous.
    try { await d.webhookEvent?.deleteMany?.({ where: { receivedAt: { lt: new Date(now - 30 * 24 * 3600_000) } } }); } catch { /* pre-migration */ }
  })();
}

/* ── durable event dedupe (webhook_events) ─────────────────────────────── */
const memorySeen = new Map<string, number>();
export function claimEventMemory(key: string, now = Date.now()): boolean {
  for (const [k, at] of memorySeen) if (now - at > 24 * 3600_000) memorySeen.delete(k);
  if (memorySeen.has(key)) return false;
  memorySeen.set(key, now);
  while (memorySeen.size > 5000) memorySeen.delete(memorySeen.keys().next().value as string);
  return true;
}
export const __resetDurableMemory = (): void => { memorySeen.clear(); memoryBuckets.clear(); memoryLogins.clear(); };

export interface DurableClaim { claimed: boolean; persisted: boolean }
/** Claim an event once, durably. `provider` namespaces the key (facebook /
 *  whatsapp / channel-event / facebook-legacy). A previously FAILED envelope
 *  may be reclaimed so a Meta retry after our own error is not lost.
 *  DB unavailable -> bounded in-memory claim, persisted:false. */
export async function claimDurableEvent(
  provider: string, eventKey: string,
  meta: { clientKey?: string; channel?: string; eventType?: string; payload?: unknown } = {},
): Promise<DurableClaim> {
  maybeCleanup();
  const eventId = eventKey.length > 180 ? sha256Hex(eventKey) : eventKey;
  try {
    const payload = meta.payload === undefined ? null : redactSecrets(meta.payload);
    const payloadJson = payload === null ? null : JSON.stringify(payload);
    await db().webhookEvent.create({
      data: {
        id: randomUUID(), provider, eventId,
        clientKey: meta.clientKey || null, channel: meta.channel || null,
        eventType: meta.eventType || null, status: "received",
        // Stored payload is redacted and size-capped; the hash keeps the
        // exact-delivery fingerprint for forensics.
        payload: payloadJson && payloadJson.length <= 65_536 ? payload : payloadJson ? { truncated: true, bytes: payloadJson.length } : null,
        payloadHash: payloadJson ? sha256Hex(payloadJson) : null,
      },
    });
    claimEventMemory(`${provider}|${eventId}`);
    return { claimed: true, persisted: true };
  } catch (e: any) {
    if (e?.code === "P2002" || /unique/i.test(String(e?.message || ""))) {
      // Reclaim a failed delivery exactly once (status flip is the lock).
      try {
        const existing = await db().webhookEvent.findUnique({
          where: { provider_eventId: { provider, eventId } }, select: { status: true },
        }).catch(() => null);
        if (existing?.status !== "failed") return { claimed: false, persisted: true };
        const flipped = await db().webhookEvent.updateMany({
          where: { provider, eventId, status: "failed" },
          data: { status: "received", error: null, receivedAt: new Date() },
        });
        if (flipped?.count > 0) return { claimed: true, persisted: true };
      } catch { /* fall through to duplicate */ }
      return { claimed: false, persisted: true };
    }
    return { claimed: claimEventMemory(`${provider}|${eventId}`), persisted: false };
  }
}

/* ── durable rate-limit buckets ────────────────────────────────────────── */
const memoryBuckets = new Map<string, { n: number; resetAt: number }>();
export interface RateHit { allowed: boolean; remaining: number; retryAfterSec: number; count: number; persisted: boolean }
function memoryRateHit(key: string, limit: number, windowMs: number, now: number): RateHit {
  let b = memoryBuckets.get(key);
  if (!b || now >= b.resetAt) { b = { n: 0, resetAt: now + windowMs }; memoryBuckets.set(key, b); }
  b.n++;
  if (memoryBuckets.size > 50_000) for (const [k, v] of memoryBuckets) if (now >= v.resetAt) memoryBuckets.delete(k);
  return b.n <= limit
    ? { allowed: true, remaining: limit - b.n, retryAfterSec: 0, count: b.n, persisted: false }
    : { allowed: false, remaining: 0, retryAfterSec: Math.max(1, Math.ceil((b.resetAt - now) / 1000)), count: b.n, persisted: false };
}

/** Fixed-window bucket, atomically incremented in the DB (the window start
 *  is part of the unique bucketKey, so rollover is a fresh row and
 *  concurrent instances cannot lose increments). DB down -> memory. */
export async function hitRateBucket(
  scope: string, key: string, limit: number, windowMs = 60_000,
  opts: { clientKey?: string; now?: number } = {},
): Promise<RateHit> {
  const now = opts.now ?? Date.now();
  maybeCleanup(now);
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const bucketKey = `${scope}|${key}|${windowStart}`;
  try {
    const row = await db().rateLimitBucket.upsert({
      where: { bucketKey },
      create: {
        id: randomUUID(), bucketKey, clientKey: opts.clientKey || null, scope,
        windowStart: new Date(windowStart), count: 1, limit,
        expiresAt: new Date(windowStart + windowMs),
      },
      update: { count: { increment: 1 }, limit },
    });
    const count = Number(row?.count) || 1;
    const retryAfterSec = Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000));
    return count <= limit
      ? { allowed: true, remaining: limit - count, retryAfterSec: 0, count, persisted: true }
      : { allowed: false, remaining: 0, retryAfterSec, count, persisted: true };
  } catch {
    return memoryRateHit(bucketKey, limit, windowMs, now);
  }
}

/* ── durable login lockouts ────────────────────────────────────────────── */
const memoryLogins = new Map<string, { n: number; first: number; lockedUntil: number }>();
const loginBucketKey = (scope: string, key: string) => `${scope}|${sha256Hex(key).slice(0, 48)}`;

/** Seconds remaining on a lockout (0 = not locked). DB first, memory
 *  fallback; a locked row's expiresAt is the lock expiry, so the lock
 *  survives restart and is shared across instances. */
export async function loginLockedForDurable(scope: string, key: string, maxFails: number, now = Date.now()): Promise<number> {
  const bk = loginBucketKey(scope, key);
  try {
    const row = await db().rateLimitBucket.findUnique({ where: { bucketKey: bk } });
    if (row && Number(row.count) >= maxFails && new Date(row.expiresAt).getTime() > now)
      return Math.ceil((new Date(row.expiresAt).getTime() - now) / 1000);
    if (row) return 0;
  } catch { /* memory below */ }
  const a = memoryLogins.get(bk);
  return a && a.lockedUntil > now ? Math.ceil((a.lockedUntil - now) / 1000) : 0;
}

export async function noteLoginFailureDurable(
  scope: string, key: string, maxFails: number, windowMs: number, now = Date.now(),
): Promise<{ count: number; lockedForSec: number; persisted: boolean }> {
  const bk = loginBucketKey(scope, key);
  // Memory mirror first: if the DB write fails the lock still applies here.
  let a = memoryLogins.get(bk);
  if (!a || now - a.first > windowMs) a = { n: 0, first: now, lockedUntil: 0 };
  a.n++; if (a.n >= maxFails) a.lockedUntil = now + windowMs;
  memoryLogins.set(bk, a);
  try {
    const row = await db().rateLimitBucket.upsert({
      where: { bucketKey: bk },
      create: {
        id: randomUUID(), bucketKey: bk, clientKey: null, scope,
        windowStart: new Date(now), count: 1, limit: maxFails,
        expiresAt: new Date(now + windowMs),
      },
      update: { count: { increment: 1 }, limit: maxFails },
    });
    let count = Number(row?.count) || 1;
    const windowStart = row?.windowStart ? new Date(row.windowStart).getTime() : now;
    if (now - windowStart > windowMs && count > 1) {
      // Stale window (previous failures aged out, lock already expired):
      // restart the count. Guarded by the old windowStart so a concurrent
      // instance that already reset wins.
      const reset = await db().rateLimitBucket.updateMany({
        where: { bucketKey: bk, windowStart: new Date(windowStart) },
        data: { count: 1, windowStart: new Date(now), expiresAt: new Date(now + windowMs) },
      }).catch(() => ({ count: 0 }));
      if (reset?.count > 0) count = 1;
    }
    if (count >= maxFails) {
      await db().rateLimitBucket.updateMany({
        where: { bucketKey: bk },
        data: { expiresAt: new Date(now + windowMs) },
      }).catch(() => undefined);
      return { count, lockedForSec: Math.ceil(windowMs / 1000), persisted: true };
    }
    return { count, lockedForSec: 0, persisted: true };
  } catch {
    return { count: a.n, lockedForSec: a.lockedUntil > now ? Math.ceil((a.lockedUntil - now) / 1000) : 0, persisted: false };
  }
}

export async function noteLoginSuccessDurable(scope: string, key: string): Promise<void> {
  const bk = loginBucketKey(scope, key);
  memoryLogins.delete(bk);
  try { await db().rateLimitBucket.deleteMany({ where: { bucketKey: bk } }); } catch { /* best-effort */ }
}

/* ── durable owner-token revocation ────────────────────────────────────── */
export async function persistRevokedToken(tokenHash: string, subject: string | null, expiresAt: number): Promise<boolean> {
  try {
    await db().revokedToken.upsert({
      where: { tokenHash },
      create: { id: randomUUID(), tokenHash, subject, expiresAt: new Date(expiresAt), revokedAt: new Date() },
      update: { revokedAt: new Date() },
    });
    return true;
  } catch { return false; }
}
/** All unexpired revoked token hashes (for the in-memory cache refresh). */
export async function loadRevokedTokenHashes(now = Date.now()): Promise<string[] | null> {
  try {
    const rows = await db().revokedToken.findMany({
      where: { expiresAt: { gt: new Date(now) } }, select: { tokenHash: true }, take: 10_000,
    });
    return (rows || []).map((r: any) => String(r.tokenHash));
  } catch { return null; }
}
export async function isTokenRevokedDurable(tokenHash: string): Promise<boolean> {
  try {
    const row = await db().revokedToken.findUnique({ where: { tokenHash } });
    return !!row && new Date(row.expiresAt).getTime() > Date.now();
  } catch { return false; }
}
