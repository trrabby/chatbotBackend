/**
 * V6 T-03 — public clientKey guard: domain allowlist + rate limit.
 *
 * The widget's clientKey is public by design (it ships in page source), so
 * the controls that actually bound abuse are:
 *  - Domain allowlist: when a client sets `allowedDomains` (provisioning /
 *    portal / developer), browser calls whose Origin (or Referer) host is
 *    not listed are refused 403. Patterns: "shop.example.com" (exact host)
 *    or "*.example.com" (any subdomain). Full URLs are normalised to hosts.
 *    Empty list = allow all (back-compatible legacy; owner-created clients
 *    always carry a domain). Requests with NO Origin and NO Referer
 *    (server-to-server SDK, curl, health probes): Phase 8 strict-by-default
 *    in production (DOMAIN_ALLOWLIST_STRICT unset + NODE_ENV=production =
 *    strict; explicit false opts out, explicit true forces it anywhere).
 *    A verified client secret satisfies the allowlist in every mode, so
 *    legitimate SDK use keeps working. Loopback hosts are always allowed
 *    (local development).
 *  - Rate limit: fixed window per (clientKey, IP), default
 *    PUBLIC_RATE_LIMIT_PER_MIN=300, 429 + Retry-After when exceeded.
 *    Phase 8: buckets persist in rate_limit_buckets (atomic increment,
 *    shared across instances, survive restart); in-memory fallback only
 *    when the DB is unavailable. IP is the trusted req.ip, never raw XFF.
 *
 * Fail-open on DB errors for the allowlist lookup (a DB blip must not take
 * every widget down; the licence check behind this still applies).
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { NextFunction, Request, Response } from "express";
import { prisma } from "../../../shared/prisma";
import { clientIp, domainStrictEnabled, hitRateBucket } from "../../../shared/durable-state";

export const normaliseDomain = (raw: unknown): string => {
  let s = String(raw || "").trim().toLowerCase();
  if (!s) return "";
  s = s.replace(/^[a-z]+:\/\//, "").split("/")[0].split("?")[0];
  if (!s.startsWith("*.")) s = s.split(":")[0];
  else s = "*." + s.slice(2).split(":")[0];
  return s.replace(/\.$/, "");
};

export const hostOf = (urlOrHost: unknown): string => {
  const s = String(urlOrHost || "").trim();
  if (!s) return "";
  try { return new URL(s).hostname.toLowerCase(); } catch { return normaliseDomain(s).replace(/^\*\./, ""); }
};

/** Pure: is `host` allowed by the pattern list? Empty list allows all. */
export function domainAllowed(host: string, patterns: unknown): boolean {
  const list = (Array.isArray(patterns) ? patterns : []).map(normaliseDomain).filter(Boolean);
  if (!list.length) return true;
  const h = String(host || "").toLowerCase();
  if (!h) return false;
  if (h === "localhost" || h === "127.0.0.1" || h === "::1") return true;
  return list.some((p) => (p.startsWith("*.") ? h.endsWith(p.slice(1)) && h !== p.slice(2) : h === p));
}

/* ── rate limit ─────────────────────────────────────────────────────────── */
const WINDOW_MS = 60_000;
const buckets = new Map<string, { n: number; resetAt: number }>();
export const rateLimitPerMin = (): number => {
  const n = Number(process.env.PUBLIC_RATE_LIMIT_PER_MIN ?? 300);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 300;
};
/** Pure-ish: records one hit, returns remaining + retry seconds when blocked. */
export function rateLimitHit(key: string, now = Date.now(), limit = rateLimitPerMin()): { allowed: boolean; remaining: number; retryAfterSec: number } {
  let b = buckets.get(key);
  if (!b || now >= b.resetAt) { b = { n: 0, resetAt: now + WINDOW_MS }; buckets.set(key, b); }
  b.n++;
  if (buckets.size > 50_000) { for (const [k, v] of buckets) if (now >= v.resetAt) buckets.delete(k); }
  return b.n <= limit
    ? { allowed: true, remaining: limit - b.n, retryAfterSec: 0 }
    : { allowed: false, remaining: 0, retryAfterSec: Math.max(1, Math.ceil((b.resetAt - now) / 1000)) };
}
export const __resetPublicGuard = (): void => { buckets.clear(); guardCache.clear(); };

/* ── per-client guard lookup (30 s cache): domains + rate + secret ──────── */
export interface ClientGuardInfo { domains: string[]; rateLimitPerMin: number | null; secretHash: string | null; secretRevoked: boolean }
const guardCache = new Map<string, { at: number; info: ClientGuardInfo }>();
export const invalidateAllowedDomains = (clientKey?: string): void => {
  if (clientKey) guardCache.delete(clientKey); else guardCache.clear();
};
export const invalidateClientGuard = invalidateAllowedDomains;
async function guardInfoFor(clientKey: string): Promise<ClientGuardInfo> {
  const empty: ClientGuardInfo = { domains: [], rateLimitPerMin: null, secretHash: null, secretRevoked: false };
  if (!clientKey) return empty;
  const hit = guardCache.get(clientKey);
  if (hit && Date.now() - hit.at < 30_000) return hit.info;
  let info = empty;
  try {
    const row: any = await prisma.clientConfig.findUnique({ where: { clientKey } });
    const raw = row?.allowedDomains ?? row?.config?.allowedDomains ?? [];
    const rate = Number(row?.config?.rateLimitPerMin);
    info = {
      domains: (Array.isArray(raw) ? raw : []).map(normaliseDomain).filter(Boolean),
      rateLimitPerMin: Number.isFinite(rate) && rate > 0 ? Math.floor(rate) : null,
      secretHash: row?.config?.clientSecret?.hash || null,
      secretRevoked: !!row?.config?.clientSecret?.revokedAt,
    };
  } catch { info = empty; /* fail open, see header */ }
  guardCache.set(clientKey, { at: Date.now(), info });
  return info;
}
export const hashClientSecret = (secret: string): string =>
  createHash("sha256").update(String(secret || "")).digest("hex");
/** Server-to-server secret check. The public clientID alone only works from
 *  the approved domain; a presented secret must match the hashed secret. */
export function clientSecretOk(info: ClientGuardInfo, presented: string): "ok" | "invalid" | "revoked" | "unset" {
  if (!info.secretHash) return info.secretRevoked ? "revoked" : "unset";
  const a = Buffer.from(hashClientSecret(presented)), b = Buffer.from(String(info.secretHash));
  return a.length === b.length && timingSafeEqual(a, b) ? "ok" : "invalid";
}

export const clientKeyOfRequest = (req: Request): string =>
  String(req.header("x-chatbot-client-key") || req.query.clientKey || (req.body as any)?.clientKey || "");

export const publicClientGuard = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const clientKey = clientKeyOfRequest(req);
  const info = await guardInfoFor(clientKey);
  // Presented client secret (server SDK / connector calls) must be valid.
  const presentedSecret = String(req.header("x-chatbot-client-secret") || "");
  let secretVerified = false;
  if (presentedSecret && clientKey) {
    const verdict = clientSecretOk(info, presentedSecret);
    secretVerified = verdict === "ok";
    if (verdict !== "ok") {
      res.status(401).json({ success: false, code: verdict === "revoked" ? "CLIENT_SECRET_REVOKED" : "CLIENT_SECRET_INVALID",
        message: verdict === "revoked" ? "This client secret has been revoked. Rotate it in the Owner Portal." : "Client secret does not match this clientID." });
      return;
    }
  }
  const ip = clientIp(req);
  const limit = info.rateLimitPerMin ?? rateLimitPerMin(); // owner per-client rate wins over env default
  const rl = await hitRateBucket("chat", `${clientKey || "-"}|${ip}`, limit, WINDOW_MS, { clientKey: clientKey || undefined });
  res.setHeader("X-RateLimit-Limit", String(limit));
  res.setHeader("X-RateLimit-Remaining", String(rl.remaining));
  if (!rl.allowed) {
    res.setHeader("Retry-After", String(rl.retryAfterSec));
    res.status(429).json({ success: false, code: "RATE_LIMIT_EXCEEDED", message: "Too many requests. Please slow down and try again shortly.", retryAfterSec: rl.retryAfterSec, rateLimitPerMin: limit });
    return;
  }
  // Phase 7: a verified per-client secret is server-to-server proof (SDK) —
  // it satisfies the domain allowlist, including DOMAIN_ALLOWLIST_STRICT
  // no-Origin calls. The browser widget never carries the secret, so its
  // domain check is unchanged.
  if (clientKey && info.domains.length && !secretVerified) {
    const originHost = hostOf(req.header("origin") || req.header("referer") || "");
    if (!originHost) {
      if (domainStrictEnabled()) {
        res.status(403).json({ success: false, code: "DOMAIN_NOT_ALLOWED", message: "This chatbot only answers from its approved website domains." });
        return;
      }
    } else if (!domainAllowed(originHost, info.domains)) {
      // Copied clientID on another site: rejected even though the ID is public.
      res.status(403).json({ success: false, code: "DOMAIN_NOT_ALLOWED", message: "This chatbot is not approved for this website domain.", domain: originHost });
      return;
    }
  }
  next();
};
