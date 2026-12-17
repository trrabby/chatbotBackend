/**
 * V6 T-03 — public clientKey guard: domain allowlist + rate limit.
 *
 * The widget's clientKey is public by design (it ships in page source), so
 * the controls that actually bound abuse are:
 *  - Domain allowlist: when a client sets `allowedDomains` (provisioning /
 *    portal / developer), browser calls whose Origin (or Referer) host is
 *    not listed are refused 403. Patterns: "shop.example.com" (exact host)
 *    or "*.example.com" (any subdomain). Full URLs are normalised to hosts.
 *    Empty list = allow all (back-compatible). Requests with NO Origin and
 *    NO Referer (server-to-server SDK, curl, health probes) are allowed
 *    unless DOMAIN_ALLOWLIST_STRICT=true — a non-browser caller can forge
 *    Origin anyway, so blocking it would only break legitimate SDK use.
 *    Loopback hosts are always allowed (local development).
 *  - Rate limit: fixed window per (clientKey, IP), default
 *    PUBLIC_RATE_LIMIT_PER_MIN=300, 429 + Retry-After when exceeded.
 *    In-memory (single instance); counters reset on restart.
 *
 * Fail-open on DB errors for the allowlist lookup (a DB blip must not take
 * every widget down; the licence check behind this still applies).
 */
import { NextFunction, Request, Response } from "express";
import { prisma } from "../../../shared/prisma";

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
export const __resetPublicGuard = (): void => { buckets.clear(); domainCache.clear(); };

/* ── allowed-domains lookup (30 s cache) ────────────────────────────────── */
const domainCache = new Map<string, { at: number; domains: string[] }>();
export const invalidateAllowedDomains = (clientKey?: string): void => {
  if (clientKey) domainCache.delete(clientKey); else domainCache.clear();
};
async function allowedDomainsFor(clientKey: string): Promise<string[]> {
  if (!clientKey) return [];
  const hit = domainCache.get(clientKey);
  if (hit && Date.now() - hit.at < 30_000) return hit.domains;
  let domains: string[] = [];
  try {
    const row: any = await prisma.clientConfig.findUnique({ where: { clientKey } });
    const raw = row?.allowedDomains ?? row?.config?.allowedDomains ?? [];
    domains = (Array.isArray(raw) ? raw : []).map(normaliseDomain).filter(Boolean);
  } catch { domains = []; /* fail open, see header */ }
  domainCache.set(clientKey, { at: Date.now(), domains });
  return domains;
}

export const clientKeyOfRequest = (req: Request): string =>
  String(req.header("x-chatbot-client-key") || req.query.clientKey || (req.body as any)?.clientKey || "");

export const publicClientGuard = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const clientKey = clientKeyOfRequest(req);
  const ip = String(req.header("x-forwarded-for") || req.ip || "unknown").split(",")[0].trim();
  const rl = rateLimitHit(`${clientKey || "-"}|${ip}`);
  res.setHeader("X-RateLimit-Limit", String(rateLimitPerMin()));
  res.setHeader("X-RateLimit-Remaining", String(rl.remaining));
  if (!rl.allowed) {
    res.setHeader("Retry-After", String(rl.retryAfterSec));
    res.status(429).json({ success: false, message: "Too many requests. Please slow down and try again shortly.", retryAfterSec: rl.retryAfterSec });
    return;
  }
  if (clientKey) {
    const domains = await allowedDomainsFor(clientKey);
    if (domains.length) {
      const originHost = hostOf(req.header("origin") || req.header("referer") || "");
      if (!originHost) {
        if (process.env.DOMAIN_ALLOWLIST_STRICT === "true") {
          res.status(403).json({ success: false, message: "This chatbot only answers from its approved website domains." });
          return;
        }
      } else if (!domainAllowed(originHost, domains)) {
        res.status(403).json({ success: false, message: "This chatbot is not approved for this website domain.", domain: originHost });
        return;
      }
    }
  }
  next();
};
