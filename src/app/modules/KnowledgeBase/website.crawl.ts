/**
 * Memory module — "make memory for AI from website".
 *
 * Crawls ONLY the client's own site: the start URL host must match the
 * client's allowedDomains, or the connector/shop site domain
 * (shopApiBaseUrl / connector.baseUrl, www/non-www equivalent). With
 * neither configured the run is refused with a clear message — there is
 * no "confirm any domain" path, so one client can never point the
 * crawler at somebody else's site (or at internal infrastructure).
 *
 * SSRF guard (every fetch, every redirect hop):
 *  - http/https only, no URL credentials;
 *  - hostname must stay on the approved domain (redirects re-validated,
 *    cross-domain redirects are refused, not followed);
 *  - localhost / *.local / *.internal refused;
 *  - IP literals and every DNS-resolved address are checked against
 *    private / loopback / link-local / CGNAT / documentation / multicast
 *    / metadata ranges (169.254.169.254 etc.) — one bad address blocks;
 *  - response size cap (streamed), timeout, content-type allowlist.
 * Honest limit: DNS is resolved for the check and again by fetch, so a
 * hostile DNS server could theoretically rebind between the two
 * (TOCTOU). The approved-domain rule means that needs control of the
 * client's own domain DNS; pinning is not possible with global fetch.
 *
 * JS-rendered / streamed shells (Next.js Suspense fallback inside
 * <main>, real content streamed later in the body — schoolos
 * 27 Dec 2026) are handled by a body-extraction fallback; when even
 * that yields nothing, backend discovery (unified bot route on the
 * configured/derived backend host) runs, and a run that memorises
 * zero entries is FAILED with a classified reason — never a silent
 * "ready, 0 created".
 *
 * robots.txt is respected (User-agent group for our agent, else *;
 * longest-match Allow/Disallow; 5xx robots = crawl nothing, missing
 * robots = allow). Discovery: sitemap.xml (+ robots Sitemap: lines,
 * one level of sitemap index) then same-domain links, route-priority
 * ordered, bounded by env limits.
 *
 * Extracted pages become knowledge entries: sourceType "website", or
 * "website-product" for products (JSON-LD Product / OpenGraph product /
 * /product(s)/ routes). Price/stock are stored ONLY as a labelled stale
 * snapshot in metadata — never in the body, never presented as live;
 * the body states live price/stock come from the shop API.
 *
 * The fetcher and DNS resolver are injectable so tests run against a
 * local mock without network and without weakening production guards.
 */
import { promises as dns } from "node:dns";
import { isIP } from "node:net";
import { prisma } from "../../../shared/prisma";
import { normaliseDomain } from "../Platform/public.guard";
import { contentHashOf, entryView, KbError, KnowledgeBaseService } from "./knowledgebase.service";
import {
  authHeadersFor, authHeadersForRoute, getPathValue, loadConnectorRoutes,
  resolveCustomRouteUrl, resolveRouteUrl,
  type ConnectorRoutesConfig,
} from "../Connector/connector.routes-config";
import { catalogByKey } from "../Connector/connector.catalog";

const db = prisma as any;
/* ── run errors: classified per route, deduped, clean message ─────────────
 * One error per failing route (routeKey + code), never a repeated or
 * garbled duplicate prefix ("Connector route X failed: Fetch failed for
 * <url>: …" with the url/route named three times). Website pages that
 * are simply missing/blocked/empty are skipped gracefully by the caller
 * and never reach this list. */
export interface MemoryRunError {
  url: string; error: string; code: string;
  routeKey?: string; kind?: "backend" | "website" | "custom" | "system"; status?: number;
}
/** Strip stacked prefixes a wrapped error may already carry, so the
 *  final message names the route/url exactly once. */
export function cleanRouteErrorMessage(raw: unknown, url?: string): string {
  let m = String((raw as any)?.message || raw || "Unknown error").trim();
  for (let i = 0; i < 4; i++) {
    const before = m;
    m = m.replace(/^(connector|custom) route\s+"?[^":]+?"?(\s+failed)?\s*:\s*/i, "");
    m = m.replace(/^fetch failed for\s+\S+\s*:\s*/i, "");
    m = m.replace(/^entry save\/index failed\s*:\s*/i, "");
    if (url && m.startsWith(url)) m = m.slice(url.length).replace(/^\s*[:\-]\s*/, "");
    if (m === before) break;
  }
  return (m || "Unknown error").slice(0, 300);
}
/** Classify an HTTP status for a backend/custom route into a stable code
 *  + one clean, actionable message. */
export function classifyRouteHttpError(
  routeKey: string, status: number, opts: { authHeaderName?: string } = {},
): { code: string; error: string } {
  if (status === 401 || status === 403)
    return { code: "ROUTE_AUTH_FAILED",
      error: `${routeKey}: HTTP ${status} — backend refused the connector credentials; check the auth secret${opts.authHeaderName ? ` sent in the ${opts.authHeaderName} header` : ""}.` };
  if (status === 404 || status === 410)
    return { code: "ROUTE_NOT_FOUND",
      error: `${routeKey}: HTTP ${status} — route not found on backendBaseUrl; check the route path or disable this route.` };
  if (status === 429)
    return { code: "ROUTE_RATE_LIMITED", error: `${routeKey}: HTTP 429 — backend rate-limited the connector; try again later.` };
  if (status >= 500)
    return { code: "ROUTE_BACKEND_ERROR", error: `${routeKey}: HTTP ${status} — backend error; check the client backend logs.` };
  return { code: "ROUTE_HTTP_ERROR", error: `${routeKey}: HTTP ${status}.` };
}
/** Classify a thrown fetch/parse error for one route. */
export function classifyRouteThrownError(
  routeKey: string, e: any, url?: string,
): { code: string; error: string } {
  const raw = String(e?.message || e || "");
  const clean = cleanRouteErrorMessage(e, url);
  if (e?.status === 403 && /private|internal|different domain|refusing/i.test(raw))
    return { code: "ROUTE_SSRF_BLOCKED", error: `${routeKey}: ${clean}` };
  if (e?.status === 504 || /timed out|timeout|abort/i.test(raw))
    return { code: "ROUTE_TIMEOUT", error: `${routeKey}: timed out waiting for the backend.` };
  if (e instanceof SyntaxError || /unexpected token|not valid json|is not json/i.test(raw))
    return { code: "ROUTE_INVALID_RESPONSE", error: `${routeKey}: response is not JSON, nothing memorised.` };
  if (/could not resolve|no dns|enotfound|econnrefused|fetch failed|network/i.test(raw))
    return { code: "ROUTE_UNREACHABLE", error: `${routeKey}: could not reach the backend (${clean}).` };
  return { code: "ROUTE_FETCH_FAILED", error: `${routeKey}: ${clean}` };
}


/* ── env limits ─────────────────────────────────────────────────────────── */
const envInt = (name: string, dflt: number, min: number, max: number): number => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, Math.floor(n))) : dflt;
};
export const websiteLimits = () => ({
  maxPages: envInt("MEMORY_WEBSITE_MAX_PAGES", 50, 1, 500),
  maxBytesPerPage: envInt("MEMORY_WEBSITE_MAX_BYTES", 1_000_000, 10_000, 10_000_000),
  timeoutMs: envInt("MEMORY_WEBSITE_TIMEOUT_MS", 10_000, 1_000, 60_000),
  maxRunMs: envInt("MEMORY_WEBSITE_MAX_RUN_MS", 120_000, 5_000, 900_000),
  userAgent: process.env.MEMORY_WEBSITE_USER_AGENT || "WebCraftChatbotMemory/1.0 (+https://webcraft.com.bd)",
  allowPrivate: process.env.MEMORY_WEBSITE_ALLOW_PRIVATE === "true",
});

/* ── SSRF: IP classification (pure) ─────────────────────────────────────── */
export function isPrivateIp(ip: string): boolean {
  const s = String(ip || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  const kind = isIP(s);
  if (kind === 4) {
    const [a, b] = s.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127) return true;                    // this-net, private, loopback
    if (a === 169 && b === 254) return true;                              // link-local incl. cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;                     // private
    if (a === 192 && b === 168) return true;                              // private
    if (a === 192 && b === 0) return true;                                // 192.0.0.0/24 + TEST-NET-1
    if (a === 198 && (b === 51 || b === 18 || b === 19)) return true;     // TEST-NET-2, benchmarking
    if (a === 203 && b === 0) return true;                                // TEST-NET-3
    if (a === 100 && b >= 64 && b <= 127) return true;                    // CGNAT shared space
    if (a >= 224) return true;                                            // multicast / reserved / broadcast
    return false;
  }
  if (kind === 6) {
    if (s === "::1" || s === "::") return true;                           // loopback / unspecified
    if (s.startsWith("::ffff:")) return isPrivateIp(s.slice(7));          // v4-mapped
    const head = s.split(":")[0];
    const h = parseInt(head || "0", 16);
    if ((h & 0xffc0) === 0xfe80) return true;                             // fe80::/10 link-local
    if ((h & 0xfe00) === 0xfc00) return true;                             // fc00::/7 unique-local
    if ((h & 0xff00) === 0xff00) return true;                             // multicast
    if (s.startsWith("2001:db8")) return true;                            // documentation
    if (s.startsWith("64:ff9b")) return true;                             // NAT64 well-known prefix
    return false;
  }
  return true; // unparseable = not safe
}

export type Resolver = (hostname: string) => Promise<string[]>;
const defaultResolver: Resolver = async (hostname) => {
  const rows = await dns.lookup(hostname, { all: true, verbatim: true });
  return rows.map((r) => r.address);
};

/** Validate one URL for fetching. Throws KbError with a clear reason. */
export async function assertUrlSafe(raw: string, opts: { resolver?: Resolver; allowPrivate?: boolean } = {}): Promise<URL> {
  let u: URL;
  try { u = new URL(String(raw || "")); } catch { throw new KbError(400, `Not a valid URL: ${raw}`); }
  if (u.protocol !== "http:" && u.protocol !== "https:")
    throw new KbError(400, "Website memory only fetches http:// or https:// URLs.");
  if (u.username || u.password) throw new KbError(400, "URLs with embedded credentials are not allowed.");
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  const allowPrivate = opts.allowPrivate ?? websiteLimits().allowPrivate;
  if (!allowPrivate) {
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal"))
      throw new KbError(403, `Refusing to fetch local/internal host "${host}".`);
    if (isIP(host)) {
      if (isPrivateIp(host)) throw new KbError(403, `Refusing to fetch private/internal address ${host}.`);
    } else {
      let addrs: string[] = [];
      try { addrs = await (opts.resolver || defaultResolver)(host); }
      catch { throw new KbError(422, `Could not resolve ${host} in DNS. Check the domain is live.`); }
      if (!addrs.length) throw new KbError(422, `No DNS records found for ${host}.`);
      const bad = addrs.find((a) => isPrivateIp(a));
      if (bad) throw new KbError(403, `${host} resolves to a private/internal address (${bad}) — refusing to fetch it.`);
    }
  }
  return u;
}

/* ── approved-domain rule (pure) ────────────────────────────────────────── */
const wwwVariants = (host: string): string[] => {
  const h = host.toLowerCase().replace(/\.$/, "");
  return h.startsWith("www.") ? [h, h.slice(4)] : [h, `www.${h}`];
};
/** Strict host match against allowedDomains patterns (exact or *.sub).
 *  Unlike the public-widget guard, an empty list allows NOTHING here. */
export function hostMatchesPatterns(host: string, patterns: unknown): boolean {
  const list = (Array.isArray(patterns) ? patterns : []).map(normaliseDomain).filter(Boolean);
  const h = String(host || "").toLowerCase();
  if (!h || !list.length) return false;
  return list.some((p) => (p.startsWith("*.") ? h.endsWith(p.slice(1)) && h !== p.slice(2) : wwwVariants(p).includes(h)));
}
export interface ClientSiteDomains { allowedDomains: string[]; siteDomains: string[]; approved: string[] }
export function clientSiteDomains(client: any): ClientSiteDomains {
  const cfg = (client?.config && typeof client.config === "object") ? client.config : {};
  const allowedDomains = (Array.isArray(client?.allowedDomains) ? client.allowedDomains : Array.isArray(cfg.allowedDomains) ? cfg.allowedDomains : [])
    .map(normaliseDomain).filter(Boolean);
  const connector = client?.connector ?? cfg.connector ?? {};
  const customRouteUrls = [
    ...(Array.isArray(cfg.connectorRoutes?.customRoutes) ? cfg.connectorRoutes.customRoutes : []),
    ...(Array.isArray(connector?.customRoutes) ? connector.customRoutes : []),
  ].map((r: any) => r?.baseUrl).filter(Boolean);
  const siteUrls = [client?.shopApiBaseUrl, connector?.baseUrl, cfg.shopUrl, cfg.siteUrl, cfg.websiteUrl, cfg.shopApiBaseUrl,
    cfg.connectorRoutes?.websiteUrl, cfg.connectorRoutes?.backendBaseUrl, ...customRouteUrls];
  const siteDomains = [...new Set(siteUrls.map((v: any) => {
    try { return v ? new URL(String(v)).hostname.toLowerCase() : ""; } catch { return normaliseDomain(v).replace(/^\*\./, ""); }
  }).filter(Boolean))];
  return { allowedDomains, siteDomains, approved: [...allowedDomains, ...siteDomains] };
}
export function assertApprovedDomain(url: URL, client: any): ClientSiteDomains {
  const domains = clientSiteDomains(client);
  if (!domains.approved.length)
    throw new KbError(422, "No website domain is configured for this client yet. Add the site domain to allowedDomains (WebCraft provisioning / developer console) or install/connect the shop connector first, then run website memory again.");
  if (!hostMatchesPatterns(url.hostname, domains.approved))
    throw new KbError(403, `${url.hostname} is not this client's approved website domain (approved: ${domains.approved.join(", ")}). Website memory only reads the client's own site — add the domain to allowedDomains or connect the shop if this really is their site.`);
  return domains;
}
const sameSiteHost = (a: string, b: string): boolean => wwwVariants(a).includes(b.toLowerCase());

/* ── robots.txt (pure) ──────────────────────────────────────────────────── */
export interface RobotsRules { disallowAll: boolean; rules: { allow: boolean; pattern: string }[]; sitemaps: string[] }
export function parseRobots(text: string, agent = "WebCraftChatbotMemory"): RobotsRules {
  const groups: { agents: string[]; rules: { allow: boolean; pattern: string }[] }[] = [];
  const sitemaps: string[] = [];
  let cur: { agents: string[]; rules: { allow: boolean; pattern: string }[] } | null = null;
  let lastWasAgent = false;
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase(), value = m[2].trim();
    if (key === "sitemap") { if (value) sitemaps.push(value); continue; }
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(value.toLowerCase()); lastWasAgent = true; continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if ((key === "allow" || key === "disallow") && value) cur.rules.push({ allow: key === "allow", pattern: value });
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && agent.toLowerCase().includes(a)));
  const star = groups.filter((g) => g.agents.includes("*"));
  const chosen = mine.length ? mine : star;
  return { disallowAll: false, rules: chosen.flatMap((g) => g.rules), sitemaps };
}
export function robotsAllows(robots: RobotsRules, pathname: string): boolean {
  if (robots.disallowAll) return false;
  let best: { allow: boolean; len: number } | null = null;
  for (const r of robots.rules) {
    const anchored = r.pattern.endsWith("$");
    const pat = anchored ? r.pattern.slice(0, -1) : r.pattern;
    const re = new RegExp("^" + pat.split("*").map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*") + (anchored ? "$" : ""));
    if (re.test(pathname) && (!best || pat.length > best.len)) best = { allow: r.allow, len: pat.length };
  }
  return best ? best.allow : true;
}

/* ── URL canonicalisation + route classification (pure) ─────────────────── */
const TRACKING = /^(utm_|fbclid$|gclid$|mc_|ref$|_ga$)/i;
export function canonicalizeUrl(raw: string): string {
  const u = new URL(raw);
  u.hash = "";
  u.hostname = u.hostname.toLowerCase();
  const params = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b));
  u.search = params.length ? "?" + new URLSearchParams(params).toString() : "";
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, "") || "/";
  return u.toString();
}
export const slugOf = (url: string): string => {
  try {
    const parts = new URL(url).pathname.split("/").filter(Boolean);
    return decodeURIComponent(parts[parts.length - 1] || "").toLowerCase().replace(/\.(html?|php)$/i, "");
  } catch { return ""; }
};
export type RouteType = "product" | "category" | "about" | "delivery" | "return-policy" | "faq" | "contact" | "page";
export function classifyRoute(rawUrl: string, signals: { jsonLdProduct?: boolean; ogType?: string } = {}): RouteType {
  let path = "/";
  try { path = new URL(rawUrl).pathname.toLowerCase(); } catch { /* keep */ }
  if (signals.jsonLdProduct || /product/.test(String(signals.ogType || "").toLowerCase())) return "product";
  if (/\/(products?|item|p)\/[^/]+/.test(path)) return "product";
  if (/\/(category|categories|collection|collections|shop|catalog)\b/.test(path)) return "category";
  if (/(return|refund|exchange|policy|policies|terms|privacy|warranty)/.test(path)) return "return-policy";
  if (/(delivery|shipping|shipment)/.test(path)) return "delivery";
  if (/(faq|frequently|help|support|questions)/.test(path)) return "faq";
  if (/(contact|reach-us|get-in-touch)/.test(path)) return "contact";
  if (/(about|our-story|who-we-are|company)/.test(path)) return "about";
  return "page";
}
const ROUTE_PRIORITY: Record<RouteType, number> = { product: 0, category: 1, delivery: 2, "return-policy": 2, faq: 3, about: 4, contact: 4, page: 5 };

/* ── HTML extraction (pure, no dependencies) ────────────────────────────── */
export const decodeEntities = (s: string): string => String(s || "")
  .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
  .replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;/gi, "'")
  .replace(/&#(\d+);/g, (_m, n) => { try { return String.fromCodePoint(Number(n)); } catch { return ""; } })
  .replace(/&#x([0-9a-f]+);/gi, (_m, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch { return ""; } });
const stripTags = (html: string): string => decodeEntities(
  String(html || "")
    .replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " "),
).replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").replace(/^\s+|\s+$/gm, "").trim();
const metaContent = (html: string, key: string): string => {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*>`, "i");
  const tag = html.match(re)?.[0] || "";
  return decodeEntities(tag.match(/content=["']([^"']*)["']/i)?.[1] || "").trim();
};
export interface ExtractedProduct {
  name?: string; description?: string; category?: string; brand?: string; sku?: string;
  attributes: Record<string, string>; variants: string[];
  priceSnapshot?: { price?: string; currency?: string; availability?: string };
}
export interface ExtractedPage {
  title: string; description: string; text: string; canonicalUrl: string;
  routeType: RouteType; product: ExtractedProduct | null; links: string[];
  /** True when the HTML is a JS-rendered/streamed shell with no usable
   *  server-rendered text (Next.js Suspense loading fallback etc.). */
  shellOnly: boolean;
  /** Which extraction produced `text`: main | article | body-fallback. */
  extractedFrom: "main" | "article" | "body-fallback" | "none";
}
function jsonLdObjects(html: string): any[] {
  const out: any[] = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(decodeEntities(m[1]).trim());
      const walk = (v: any): void => {
        if (Array.isArray(v)) return v.forEach(walk);
        if (v && typeof v === "object") { out.push(v); if (Array.isArray(v["@graph"])) v["@graph"].forEach(walk); }
      };
      walk(parsed);
    } catch { /* broken JSON-LD is ignored, page text still used */ }
  }
  return out;
}
const strOf = (v: any): string => {
  if (v == null) return "";
  if (typeof v === "string" || typeof v === "number") return String(v).trim();
  if (Array.isArray(v)) return v.map(strOf).filter(Boolean).join(", ");
  if (typeof v === "object") return strOf(v.name ?? v.value ?? v["@id"] ?? "");
  return "";
};
export function extractPage(html: string, pageUrl: string): ExtractedPage {
  const raw = String(html || "");
  const canonicalHref = raw.match(/<link[^>]+rel=["']canonical["'][^>]*>/i)?.[0]?.match(/href=["']([^"']+)["']/i)?.[1];
  let canonicalUrl = canonicalizeUrl(pageUrl);
  if (canonicalHref) {
    try {
      const c = new URL(decodeEntities(canonicalHref), pageUrl);
      if (sameSiteHost(new URL(pageUrl).hostname, c.hostname)) canonicalUrl = canonicalizeUrl(c.toString());
    } catch { /* keep page URL */ }
  }
  const ld = jsonLdObjects(raw);
  const ldProduct = ld.find((o) => /(^|\/)Product$/i.test(String(o["@type"] || "")) || (Array.isArray(o["@type"]) && o["@type"].some((t: any) => /Product$/i.test(String(t)))));
  const ogType = metaContent(raw, "og:type");
  const routeType = classifyRoute(canonicalUrl, { jsonLdProduct: !!ldProduct, ogType });
  const title = decodeEntities(raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").replace(/\s+/g, " ").trim()
    || metaContent(raw, "og:title") || strOf(ldProduct?.name) || slugOf(canonicalUrl).replace(/[-_]+/g, " ");
  const description = metaContent(raw, "description") || metaContent(raw, "og:description") || strOf(ldProduct?.description);
  // Streamed/JS shells: <main> may hold only a Suspense loading
  // fallback while the real content is streamed later in the body
  // (schoolos: main text 0-31 chars, body text 400-3000). Prefer
  // <main>/<article> when they carry real text; otherwise fall back
  // to the whole body minus header/footer/nav, deduped line-wise and
  // with loading/install chrome dropped.
  const cleanLines = (t: string): string => [...new Set(t.split("\n")
    .map((l) => l.replace(/লোড হচ্ছে[….]*/g, "").replace(/\bloading[…]+/gi, "").trim()).filter((l) => l
      && !/^(লোড হচ্ছে|loading|please wait|install app|add it to your home screen|মূল অংশে যান|skip to (main )?content)[.…!]*$/i.test(l)))]
    .join("\n");
  const stripChrome = (html: string) =>
    stripTags(html.replace(/<(header|footer|nav)[\s\S]*?<\/\1>/gi, " "));
  const mainHtml = raw.match(/<main[\s\S]*?<\/main>/i)?.[0] || "";
  const articleHtml = raw.match(/<article[\s\S]*?<\/article>/i)?.[0] || "";
  const mainText = mainHtml ? cleanLines(stripChrome(mainHtml)) : "";
  const articleText = articleHtml ? cleanLines(stripChrome(articleHtml)) : "";
  const bodyText = cleanLines(stripChrome(raw));
  let text = mainText; let extractedFrom: ExtractedPage["extractedFrom"] = mainText ? "main" : "none";
  if (articleText.length > text.length && text.length < 200) { text = articleText; extractedFrom = "article"; }
  if (text.length < 200 && bodyText.length >= Math.max(80, text.length * 3)) {
    text = bodyText; extractedFrom = "body-fallback";
  }
  text = text.slice(0, 20_000);
  const shellOnly = text.length < 40
    && /(self\.__next_f|__NEXT_DATA__|id=["']__next["']|id=["']root["']|লোড হচ্ছে|loading)/i.test(raw);

  let product: ExtractedProduct | null = null;
  if (routeType === "product") {
    const offers = Array.isArray(ldProduct?.offers) ? ldProduct.offers[0] : ldProduct?.offers;
    const attributes: Record<string, string> = {};
    for (const prop of Array.isArray(ldProduct?.additionalProperty) ? ldProduct.additionalProperty : []) {
      const k = strOf(prop?.name), v = strOf(prop?.value);
      if (k && v) attributes[k] = v;
    }
    for (const k of ["color", "material", "size", "weight", "model", "mpn", "gtin13", "gtin"]) {
      const v = strOf(ldProduct?.[k]); if (v && !attributes[k]) attributes[k] = v;
    }
    const variants: string[] = [];
    for (const v of Array.isArray(ldProduct?.hasVariant) ? ldProduct.hasVariant : []) {
      const label = [strOf(v?.name), strOf(v?.color), strOf(v?.size), strOf(v?.sku)].filter(Boolean).join(" · ");
      if (label) variants.push(label);
    }
    const price = strOf(offers?.price ?? offers?.lowPrice) || metaContent(raw, "product:price:amount") || metaContent(raw, "og:price:amount");
    const currency = strOf(offers?.priceCurrency) || metaContent(raw, "product:price:currency") || metaContent(raw, "og:price:currency");
    const availability = strOf(offers?.availability).replace(/^https?:\/\/schema\.org\//i, "");
    product = {
      name: strOf(ldProduct?.name) || metaContent(raw, "og:title") || title,
      description: strOf(ldProduct?.description) || description,
      category: strOf(ldProduct?.category), brand: strOf(ldProduct?.brand), sku: strOf(ldProduct?.sku),
      attributes, variants,
      ...(price || availability ? { priceSnapshot: { ...(price ? { price } : {}), ...(currency ? { currency } : {}), ...(availability ? { availability } : {}) } } : {}),
    };
  }
  const links: string[] = [];
  for (const m of raw.matchAll(/<a[^>]+href=["']([^"'#]+)["']/gi)) {
    try {
      const u = new URL(decodeEntities(m[1]), pageUrl);
      if (!/^https?:$/.test(u.protocol)) continue;
      if (/\.(png|jpe?g|gif|webp|svg|pdf|zip|css|js|ico|mp4|woff2?)(\?|$)/i.test(u.pathname)) continue;
      links.push(canonicalizeUrl(u.toString()));
    } catch { /* skip bad href */ }
  }
  return { title: title.slice(0, 200), description: description.slice(0, 1000), text, canonicalUrl, routeType, product, links: [...new Set(links)], shellOnly, extractedFrom };
}

/** Entry body for a fetched page. Price/stock numbers NEVER enter the
 *  body; the snapshot disclaimer is always present for products. */
export function buildEntryBody(page: ExtractedPage, fetchedAt: string): string {
  const lines: string[] = [];
  if (page.product) {
    const p = page.product;
    if (p.name) lines.push(`Product: ${p.name}`);
    if (p.category) lines.push(`Category: ${p.category}`);
    if (p.brand) lines.push(`Brand: ${p.brand}`);
    if (p.sku) lines.push(`SKU: ${p.sku}`);
    if (p.description) lines.push(`Description: ${p.description}`);
    const attrs = Object.entries(p.attributes);
    if (attrs.length) lines.push("Attributes:\n" + attrs.map(([k, v]) => `- ${k}: ${v}`).join("\n"));
    if (p.variants.length) lines.push("Variants:\n" + p.variants.map((v) => `- ${v}`).join("\n"));
    const useful = attrs.filter(([k]) => /(use|benefit|purpose|for|কাজ|উপকার)/i.test(k)).map(([k, v]) => `${k}: ${v}`);
    if (useful.length) lines.push("Usefulness: " + useful.join("; "));
    if (page.text && !page.text.includes(p.description || "\0")) lines.push(page.text);
    lines.push(`Note: any price/stock seen on the website at fetch time (${fetchedAt}) is a stale snapshot, not live. Always answer live price and stock from the shop API, never from this memory.`);
  } else {
    if (page.description) lines.push(page.description);
    if (page.text && page.text !== page.description) lines.push(page.text);
    lines.push(`Source page fetched at ${fetchedAt}. For live price/stock always use the shop API, not this memory.`);
  }
  return lines.filter(Boolean).join("\n\n").slice(0, 60_000);
}

export function parseSitemap(xml: string): { urls: string[]; sitemaps: string[] } {
  const locs = [...String(xml || "").matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)].map((m) => decodeEntities(m[1]).trim());
  const isIndex = /<sitemapindex[\s>]/i.test(xml);
  return isIndex ? { urls: [], sitemaps: locs } : { urls: locs, sitemaps: [] };
}

/* ── fetcher (injectable) ───────────────────────────────────────────────── */
export interface FetchResult { status: number; contentType: string; body: string; finalUrl: string }
export type Fetcher = (url: string, opts: { timeoutMs: number; maxBytes: number; userAgent: string; headers?: Record<string, string> }) => Promise<FetchResult>;

/** Default fetcher: manual redirects (each hop SSRF + same-domain
 *  re-validated), streamed size cap, timeout, HTML/XML/text only. */
export const defaultFetcher: Fetcher = async (url, opts) => {
  const limits = websiteLimits();
  let current = url;
  const originHost = new URL(url).hostname;
  for (let hop = 0; hop <= 5; hop++) {
    const u = await assertUrlSafe(current, { allowPrivate: limits.allowPrivate });
    if (!sameSiteHost(originHost, u.hostname))
      throw new KbError(403, `Redirect to a different domain (${u.hostname}) was refused — website memory stays on the client's own site.`);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
    try {
      const res = await fetch(u.toString(), {
        redirect: "manual", signal: ctrl.signal,
        headers: { "user-agent": opts.userAgent, accept: "application/json,text/html,application/xhtml+xml,application/xml,text/xml,text/plain;q=0.8", ...(opts.headers || {}) },
      });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const loc = res.headers.get("location");
        if (!loc) throw new KbError(502, `Redirect without a location from ${current}.`);
        current = new URL(loc, u).toString();
        continue;
      }
      const contentType = String(res.headers.get("content-type") || "").toLowerCase();
      if (res.ok && contentType && !/(application\/json|text\/html|application\/xhtml|application\/xml|text\/xml|text\/plain)/.test(contentType))
        throw new KbError(415, `Skipping non-page content (${contentType}) at ${current}.`);
      let body = "";
      if (res.body) {
        const reader = (res.body as any).getReader();
        const chunks: Buffer[] = []; let total = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.length;
          if (total > opts.maxBytes) { try { await reader.cancel(); } catch { /* noop */ } throw new KbError(413, `Page larger than the ${opts.maxBytes}-byte limit: ${current}`); }
          chunks.push(Buffer.from(value));
        }
        body = Buffer.concat(chunks).toString("utf8");
      } else body = (await res.text()).slice(0, opts.maxBytes);
      return { status: res.status, contentType, body, finalUrl: u.toString() };
    } catch (e: any) {
      if (e instanceof KbError) throw e;
      if (e?.name === "AbortError") throw new KbError(504, `Timed out after ${opts.timeoutMs}ms fetching ${current}.`);
      throw new KbError(502, `Fetch failed for ${current}: ${e?.message || e}`);
    } finally { clearTimeout(timer); }
  }
  throw new KbError(502, `Too many redirects from ${url}.`);
};

/* ── source / run records (Prisma models, in-memory fallback) ─────────────
 * MemorySource/MemoryRun are real tables (migration
 * 20261217000000_v6_memory_website). If the delegate is absent (DB not
 * migrated yet / older in-memory test harness) records live in process
 * memory so the feature degrades honestly instead of crashing; the
 * entries themselves are always in KnowledgeEntry. */
const memSources: any[] = []; const memRuns: any[] = []; let memSeq = 1;
const hasDelegate = (name: string): boolean => !!(db[name] && typeof db[name].findMany === "function");
const nowIso = () => new Date().toISOString();
export const sourceView = (r: any) => ({
  id: String(r.id), clientKey: r.clientKey, type: r.type || "website", domain: r.domain,
  startUrl: r.startUrl, config: r.config || {}, scheduleHours: r.config?.scheduleHours ?? null,
  status: r.status || "active",
  lastRunAt: r.lastRunAt ? new Date(r.lastRunAt).toISOString() : null,
  nextRunAt: r.nextRunAt ? new Date(r.nextRunAt).toISOString() : null,
  createdBy: r.createdBy || null,
  createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : undefined,
  updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : undefined,
});
export const runView = (r: any) => ({
  id: String(r.id), clientKey: r.clientKey, sourceId: r.sourceId || null, domain: r.domain,
  startUrl: r.startUrl, status: r.status,
  pagesFetched: r.pagesFetched || 0, skipped: r.skipped || 0,
  created: r.createdCount || 0, updated: r.updatedCount || 0, unchanged: r.unchangedCount || 0,
  errors: Array.isArray(r.errors) ? r.errors : [],
  startedAt: r.startedAt ? new Date(r.startedAt).toISOString() : null,
  finishedAt: r.finishedAt ? new Date(r.finishedAt).toISOString() : null,
  createdBy: r.createdBy || null,
});
async function listSourceRows(clientKey?: string): Promise<any[]> {
  if (hasDelegate("memorySource")) {
    try { return await db.memorySource.findMany({ where: clientKey ? { clientKey } : {}, orderBy: { updatedAt: "desc" }, take: 200 }); }
    catch { /* fall through to memory */ }
  }
  return memSources.filter((r) => !clientKey || r.clientKey === clientKey);
}
async function listRunRows(clientKey?: string, limit = 50): Promise<any[]> {
  if (hasDelegate("memoryRun")) {
    try { return await db.memoryRun.findMany({ where: clientKey ? { clientKey } : {}, orderBy: { createdAt: "desc" }, take: limit }); }
    catch { /* fall through */ }
  }
  return memRuns.filter((r) => !clientKey || r.clientKey === clientKey).slice(-limit).reverse();
}
async function upsertSource(clientKey: string, domain: string, startUrl: string, config: Record<string, unknown>, createdBy?: string): Promise<any> {
  const existing = (await listSourceRows(clientKey)).find((r) => r.domain === domain && r.startUrl === startUrl);
  const rawSchedule = (config as any).scheduleHours !== undefined ? (config as any).scheduleHours : existing?.config?.scheduleHours;
  const scheduleHours = Number(rawSchedule) > 0 ? Math.min(720, Math.max(1, Number(rawSchedule))) : null;
  const mergedConfig = { ...(existing?.config || {}), ...config, scheduleHours };
  const nextRunAt = scheduleHours ? new Date(Date.now() + scheduleHours * 3600_000) : null;
  if (hasDelegate("memorySource")) {
    try {
      if (existing) return await db.memorySource.update({ where: { id: existing.id }, data: { config: mergedConfig, status: "active", nextRunAt } });
      return await db.memorySource.create({ data: { clientKey, type: "website", domain, startUrl, config: mergedConfig, status: "active", nextRunAt, createdBy: createdBy || null } });
    } catch { /* fall through to memory */ }
  }
  if (existing) { Object.assign(existing, { config: mergedConfig, status: "active", nextRunAt, updatedAt: new Date() }); return existing; }
  const row = { id: `memsrc-${memSeq++}`, clientKey, type: "website", domain, startUrl, config: mergedConfig, status: "active", lastRunAt: null, nextRunAt, createdBy: createdBy || null, createdAt: new Date(), updatedAt: new Date() };
  memSources.push(row); return row;
}
async function patchSource(row: any, data: Record<string, unknown>): Promise<any> {
  if (hasDelegate("memorySource")) {
    try { return await db.memorySource.update({ where: { id: row.id }, data }); } catch { /* memory below */ }
  }
  Object.assign(row, data, { updatedAt: new Date() }); return row;
}
async function createRun(data: Record<string, unknown>): Promise<any> {
  if (hasDelegate("memoryRun")) {
    try { return await db.memoryRun.create({ data }); } catch { /* memory below */ }
  }
  const row = { id: `memrun-${memSeq++}`, createdAt: new Date(), ...data };
  memRuns.push(row); return row;
}
async function patchRun(row: any, data: Record<string, unknown>): Promise<any> {
  if (hasDelegate("memoryRun")) {
    try { return await db.memoryRun.update({ where: { id: row.id }, data }); } catch { /* memory below */ }
  }
  Object.assign(row, data); return row;
}
export const MemorySourceService = {
  async listSources(clientKey: string) { return (await listSourceRows(clientKey)).map(sourceView); },
  async listRuns(clientKey: string, limit = 50) { return (await listRunRows(clientKey, limit)).map(runView); },
  async getSource(clientKey: string, id: string) {
    const row = (await listSourceRows(clientKey)).find((r) => String(r.id) === String(id));
    return row || null;
  },
  async setSchedule(clientKey: string, id: string, scheduleHours: number | null) {
    const row = await this.getSource(clientKey, id);
    if (!row) return null;
    const hours = scheduleHours && scheduleHours > 0 ? Math.min(720, Math.max(1, Math.floor(scheduleHours))) : null;
    const config = { ...(row.config || {}), scheduleHours: hours };
    const nextRunAt = hours ? new Date((row.lastRunAt ? new Date(row.lastRunAt).getTime() : Date.now()) + hours * 3600_000) : null;
    return sourceView(await patchSource(row, { config, nextRunAt }));
  },
  /** Sources whose scheduled refresh is due (all clients or one). */
  async dueSources(clientKey?: string) {
    const rows = await listSourceRows(clientKey);
    const now = Date.now();
    return rows.filter((r) => r.status !== "disabled" && r.config?.scheduleHours > 0 && r.nextRunAt && new Date(r.nextRunAt).getTime() <= now).map(sourceView);
  },
  /** Delete a website source: its entries (chunks removed too) + record.
   *  Matches by sourceId, falling back to domain for older entries. */
  async deleteSource(clientKey: string, id: string): Promise<{ deletedEntries: number; domain: string } | null> {
    const row = await this.getSource(clientKey, id);
    if (!row) return null;
    const deletedEntries = await deleteWebsiteEntries(clientKey, (m) => m.sourceId === String(row.id) || (!m.sourceId && m.sourceDomain === row.domain));
    if (hasDelegate("memorySource")) { try { await db.memorySource.delete({ where: { id: row.id } }); } catch { /* memory below */ } }
    const i = memSources.findIndex((r) => r.id === row.id); if (i >= 0) memSources.splice(i, 1);
    return { deletedEntries, domain: row.domain };
  },
  async deleteByDomainOrRun(clientKey: string, q: { domain?: string; runId?: string }): Promise<number> {
    return deleteWebsiteEntries(clientKey, (m) =>
      (!!q.domain && m.sourceDomain === q.domain) || (!!q.runId && m.runId === q.runId));
  },
};
async function deleteWebsiteEntries(clientKey: string, match: (metadata: any) => boolean): Promise<number> {
  const rows = await db.knowledgeEntry.findMany({ where: { clientKey }, take: 1000 }).catch(() => []);
  let n = 0;
  for (const r of rows) {
    if (!String(r.sourceType || "").startsWith("website")) continue;
    if (!match(r.metadata || {})) continue;
    if (await KnowledgeBaseService.remove(clientKey, r.id)) n++;
  }
  return n;
}

/* ── backend discovery candidates (pure) ──────────────────────────────────
 * When HTML memory fetch memorises nothing (JS shell, blocked pages),
 * the unified bot route is probed on deterministic backend hosts
 * derived ONLY from the client's approved website host or its
 * configured connector backendBaseUrl — never an arbitrary host:
 *   schoolos.webcraft.com.bd -> schoolapi.webcraft.com.bd (os->api)
 *   schoolapi.webcraft.com.bd -> itself, exactly (already a backend
 *     host: NEVER api.schoolapi.webcraft.com.bd)
 *   www.example.com          -> api.example.com
 *   shop.example.com         -> api.shop.example.com, shopapi.example.com
 *   (same host last, skipped when robots disallows /api/)
 * A configured backendBaseUrl is tried first; derivation from the
 * website host remains only as a rescue for a wrong configured host,
 * and never derives anything from a backend host itself. An
 * accidentally stored api.<x>api host self-heals to <x>api.
 * The configured connector secret (if any) rides in the
 * x-chatbot-client-secret header exactly as for a defined route. */
export interface BackendCandidate { origin: string; url: string; via: string }
/** api.schoolapi.example.com -> schoolapi.example.com (never doubled). */
export function collapseApiPrefixHost(hostname: string): string {
  const labels = hostname.toLowerCase().split(".").filter(Boolean);
  if (labels.length >= 3 && labels[0] === "api" && /api$/i.test(labels[1]) && labels[1].length > 3)
    return labels.slice(1).join(".");
  return hostname.toLowerCase();
}
export function deriveBackendCandidates(
  startUrl: string,
  opts: { backendBaseUrl?: string; botPath?: string; robotsDisallowsApi?: boolean } = {},
): BackendCandidate[] {
  const botPath = opts.botPath || "/api/bot/public/all";
  const out: BackendCandidate[] = []; const seen = new Set<string>();
  const add = (origin: string, via: string) => {
    try {
      const o = new URL(origin);
      if (!/^https?:$/.test(o.protocol) || o.username || o.password) return;
      o.hostname = collapseApiPrefixHost(o.hostname);
      const url = `${o.origin}${botPath.startsWith("/") ? botPath : `/${botPath}`}`;
      if (seen.has(url)) return; seen.add(url);
      out.push({ origin: o.origin, url, via });
    } catch { /* skip */ }
  };
  if (opts.backendBaseUrl) add(opts.backendBaseUrl, "configured backendBaseUrl");
  let start: URL;
  try { start = new URL(startUrl); } catch { return out; }
  start.hostname = collapseApiPrefixHost(start.hostname);
  const labels = start.hostname.toLowerCase().split(".").filter(Boolean);
  const parent = labels.slice(1).join(".");
  const first = labels[0] || "";
  const host = (label: string) => `${start.protocol}//${label}${parent ? `.${parent}` : ""}`;
  // Already a backend host (schoolapi…, api…): preserve it exactly and
  // derive nothing — api.schoolapi… must never be invented.
  if (first === "api" || /api$/i.test(first)) {
    add(start.origin, "backend host as given");
    return out;
  }
  if (/os$/i.test(first) && first.length > 2) {
    // schoolos -> schoolapi is THE backend host; no api.schoolos /
    // schoolosapi guesses beside it.
    add(host(`${first.slice(0, -2)}api`), "derived os->api backend host");
    if (!opts.robotsDisallowsApi) add(start.origin, "same host");
    return out.slice(0, 6);
  }
  if (first === "www" && parent) add(host("api"), "derived api host");
  else if (labels.length >= 2) add(`${start.protocol}//api.${start.hostname}`, "derived api subdomain");
  if (first && labels.length >= 2) add(host(`${first}api`), "derived <site>api backend host");
  if (!opts.robotsDisallowsApi) add(start.origin, "same host");
  return out.slice(0, 6);
}
/** School section paths probed only when a discovered backend answers
 *  but has no unified route (404) and the client is a school. */
export const SCHOOL_BOT_SECTION_PATHS = [
  "/api/bot/public/school", "/api/bot/public/admissions",
  "/api/bot/public/classes", "/api/bot/public/notices",
  "/api/bot/public/fees", "/api/bot/public/achievements",
] as const;
export interface DiscoveryAttempt {
  url: string; via: string; status: number | null; code: string; items: number;
}

/* ── the run ────────────────────────────────────────────────────────────── */
export interface WebsiteRunInput {
  url?: string; maxPages?: number; status?: string; scheduleHours?: number | null;
  createdBy?: string; actorType?: string; useConnectorRoutes?: boolean;
}
export interface WebsiteRunDeps { fetcher?: Fetcher; resolver?: Resolver; allowPrivate?: boolean }
export async function runWebsiteImport(clientKey: string, input: WebsiteRunInput, deps: WebsiteRunDeps = {}) {
  const limits = websiteLimits();
  const client: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  if (!client) throw new KbError(404, "Client not found.");
  // Owner update: defined connector routes can drive the fetch with no URL
  // typed at all. No routes + no URL = classified explanation, never a
  // silent assumption about another site's structure.
  const routesCfg: ConnectorRoutesConfig | null = input.useConnectorRoutes === false
    ? null : await loadConnectorRoutes(clientKey).catch(() => null);
  // Enabled custom GET routes are memory sources in their own right —
  // they work even under knowledge-only (the owner defined them
  // explicitly) and can supply the start origin when nothing else does.
  const enabledCustomRoutes = (routesCfg?.customRoutes || [])
    .filter((r) => r.enabled !== false && r.method === "GET");
  let startRaw = String(input.url || "").trim();
  if (!startRaw) {
    if (routesCfg?.preset === "knowledge-only" && !enabledCustomRoutes.length)
      throw new KbError(422, "This client is in knowledge-only mode: add manual memory entries, or define connector routes / a website URL first.", "MEMORY_KNOWLEDGE_ONLY");
    startRaw = routesCfg?.websiteUrl || routesCfg?.backendBaseUrl
      || enabledCustomRoutes.find((r) => r.baseUrl)?.baseUrl || "";
    if (!startRaw)
      throw new KbError(422, "No connector routes or website URL are defined for this client yet. Define connector routes (preset elite-store / generic-rest / custom) or give the website URL, then run memory fetch again. Manual memory entries work without either.", "MEMORY_ROUTES_NOT_DEFINED");
  }
  let parsed: URL;
  try { parsed = new URL(startRaw); } catch { throw new KbError(400, `Not a valid URL: ${startRaw}`, "CONNECTOR_ROUTES_INVALID"); }
  assertApprovedDomain(parsed, client); // before any DNS/fetch of an unapproved host
  const start = await assertUrlSafe(parsed.toString(), { resolver: deps.resolver, allowPrivate: deps.allowPrivate });
  const domain = start.hostname.toLowerCase();
  const startUrl = canonicalizeUrl(start.toString());
  const maxPages = Math.min(limits.maxPages, Math.max(1, Math.floor(Number(input.maxPages) || limits.maxPages)));
  const publishStatus = input.status === "draft" ? "draft" : "published";
  const source = await upsertSource(clientKey, domain, startUrl,
    { ...(input.scheduleHours !== undefined ? { scheduleHours: input.scheduleHours } : {}), maxPages, status: publishStatus }, input.createdBy);
  let run = await createRun({
    clientKey, sourceId: String(source.id), domain, startUrl, status: "queued",
    pagesFetched: 0, skipped: 0, createdCount: 0, updatedCount: 0, unchangedCount: 0,
    errors: [], startedAt: null, finishedAt: null, createdBy: input.createdBy || null,
  });
  run = await patchRun(run, { status: "processing", startedAt: new Date() });
  const fetcher = deps.fetcher || defaultFetcher;
  const fetchOpts = { timeoutMs: limits.timeoutMs, maxBytes: limits.maxBytesPerPage, userAgent: limits.userAgent };
  const errors: MemoryRunError[] = [];
  const seenErrors = new Set<string>();
  /** Add one classified error; identical route+code+url repeats are
   *  dropped so a failing route can never spam the run report. */
  const pushError = (e: MemoryRunError): void => {
    const key = `${e.routeKey || ""}|${e.code}|${e.url}|${e.error}`;
    if (seenErrors.has(key)) return;
    seenErrors.add(key); errors.push(e);
  };
  let fetched = 0, skipped = 0, created = 0, updated = 0, unchanged = 0;
  // Meaningful counts for the run summary / never-silent-zero rule.
  let backendFetched = 0, pageFetched = 0, shellPages = 0, metaOnlyPages = 0;
  let sitemapDiscovered = 0;
  const discovery: DiscoveryAttempt[] = [];
  const warnings: string[] = [];
  const deadline = Date.now() + limits.maxRunMs;
  try {
    // robots.txt (same-domain, SSRF-checked through the fetcher path)
    let robots: RobotsRules = { disallowAll: false, rules: [], sitemaps: [] };
    try {
      const r = await fetcher(new URL("/robots.txt", start).toString(), fetchOpts);
      if (r.status >= 500) robots = { disallowAll: true, rules: [], sitemaps: [] };
      else if (r.status === 200) robots = parseRobots(r.body, limits.userAgent.split("/")[0]);
    } catch { /* no robots.txt reachable = allow, silently (normal for many sites) */ }

    // discovery: start URL + sitemaps, then same-domain links (BFS)
    const queue: string[] = [startUrl];
    const seen = new Set<string>([startUrl]);
    const enqueue = (raw: string) => {
      try {
        const u = new URL(raw);
        if (!sameSiteHost(domain, u.hostname) || !/^https?:$/.test(u.protocol)) return;
        const c = canonicalizeUrl(u.toString());
        if (!seen.has(c)) { seen.add(c); queue.push(c); }
      } catch { /* skip */ }
    };
    const definedSitemap = routesCfg && routesCfg.routes.sitemap?.enabled !== false
      ? resolveRouteUrl(routesCfg, "sitemap") : null;
    const sitemapUrls = [...new Set([...robots.sitemaps, ...(definedSitemap ? [definedSitemap] : []),
      new URL("/sitemap.xml", start).toString(), new URL("/sitemap_index.xml", start).toString()])]
      .filter((s) => { try { return sameSiteHost(domain, new URL(s).hostname); } catch { return false; } }).slice(0, 5);
    for (const sm of sitemapUrls) {
      if (Date.now() > deadline) break;
      try {
        const r = await fetcher(sm, fetchOpts);
        if (r.status !== 200) continue;
        const parsed = parseSitemap(r.body);
        sitemapDiscovered += parsed.urls.length;
        parsed.urls.slice(0, limits.maxPages * 4).forEach(enqueue);
        for (const child of parsed.sitemaps.slice(0, 5)) {
          if (!sameSiteHost(domain, new URL(child).hostname)) continue;
          const cr = await fetcher(child, fetchOpts).catch(() => null);
          if (cr?.status === 200) { const cu = parseSitemap(cr.body).urls; sitemapDiscovered += cu.length; cu.slice(0, limits.maxPages * 4).forEach(enqueue); }
        }
      } catch { /* missing/unreachable sitemap is normal — skip silently */ }
    }
    // Seed from ENABLED website page routes + concrete page patterns.
    // These are website-kind pages on websiteUrl: optional by nature, so
    // a missing/blocked one is skipped gracefully in the page loop below
    // instead of becoming run-error spam. Disabled pages never seed.
    const seededWebsitePages = new Set<string>();
    if (routesCfg) {
      for (const key of ["delivery", "policy", "faq", "about", "contact", "terms", "privacy"] as const) {
        if (routesCfg.routes[key]?.enabled === false) continue;
        const u = resolveRouteUrl(routesCfg, key);
        if (u) { seededWebsitePages.add(canonicalizeUrl(u)); enqueue(u); }
      }
      for (const pattern of routesCfg.pagePatterns) {
        if (pattern.includes("{")) continue; // template only: classify hint, not fetchable
        try {
          const u = new URL(pattern, routesCfg.websiteUrl || start).toString();
          seededWebsitePages.add(canonicalizeUrl(u)); enqueue(u);
        } catch { /* skip */ }
      }
    }
    queue.sort((a, b) => ROUTE_PRIORITY[classifyRoute(a)] - ROUTE_PRIORITY[classifyRoute(b)]);

    // dedupe index: canonical URL + product slug, per client
    const existingRows = await db.knowledgeEntry.findMany({ where: { clientKey }, take: 1000 }).catch(() => []);
    const byCanonical = new Map<string, any>(); const bySlug = new Map<string, any>();
    for (const r of existingRows) {
      if (!String(r.sourceType || "").startsWith("website")) continue;
      const m = r.metadata || {};
      if (m.canonicalUrl) byCanonical.set(m.canonicalUrl, r);
      if (m.slug) bySlug.set(m.slug, r);
    }

    // Backend API routes become memory via the client's OWN field
    // mapping. Price/stock: stale snapshot metadata only, never in the
    // body (same rule as crawled product pages). Personal routes
    // (duesList/maintenanceList) are deliberately absent. Disabled
    // routes (incl. every unverified guess a preset ships disabled) are
    // never fetched; a failing enabled route yields exactly ONE
    // classified error naming that route.
    const API_LIST_LABELS = {
      botPublicAll: "Bot public information",
      productList: "Product", categoryTree: "Category",
      propertyList: "Property", areaList: "Area",
      botSchoolInfo: "School", admissionInfo: "Admission circular",
      classList: "Class", schoolNoticeList: "Notice",
      feeStructure: "Fee", achievementList: "Achievement",
      publicApartmentList: "Apartment", publicFlatMap: "Building",
      serviceList: "Service", packageList: "Product package",
      portfolioList: "Portfolio", testimonialList: "Testimonial", teamList: "Team member",
    } as const;
    // Items from one backend response. List routes return an array (or
    // an object wrapping one: data.circulars / data.structures /
    // data.classes / data.buildings). botPublicAll returns ONE object
    // whose sections each become items labelled by section, in every
    // project shape (verified 27 Dec 2026):
    //   Elite/Apartment: data.sections.{store,catalogue{products,…},
    //     delivery,faq,policies,about / apartments,pricing,contact,…}
    //   School: data.{school,circulars,notices,fees{structures},
    //     classes{classes},achievements,quickMessages,memoryText}
    //   WebCraft: data.{site,products,packages,services,contact,about,
    //     policies,portfolio,testimonials,faq}
    // Containers (sections/catalogue/policies/fees/classes) are walked
    // through; array entries and scalar-bearing section objects become
    // items; memoryText (Elite/School) is kept as one searchable item.
    const BOT_CONTAINERS = new Set(["sections", "catalogue", "policies", "fees", "classes"]);
    const apiItems = (key: string, json: any): { item: any; section?: string }[] => {
      const entryList = catalogByKey.get(key)?.listPath;
      const list = (entryList ? getPathValue(json, entryList) : undefined)
        ?? getPathValue(json, routesCfg?.fieldMapping.listPath ?? "data") ?? json?.data ?? json;
      if (Array.isArray(list)) return list.map((item) => ({ item }));
      if (Array.isArray(list?.items)) return list.items.map((item: any) => ({ item }));
      if (!list || typeof list !== "object") return [];
      if (key !== "botPublicAll") {
        // Individual section routes wrap their list (circulars,
        // structures, classes, buildings, notices, achievements…).
        for (const v of Object.values(list))
          if (Array.isArray(v) && v.some((x) => x && typeof x === "object"))
            return v.filter((x) => x && typeof x === "object").map((item: any) => ({ item }));
        return [{ item: list }];
      }
      const out: { item: any; section?: string }[] = [];
      const scalars: Record<string, unknown> = {};
      const walk = (obj: Record<string, unknown>, section: string, depth: number) => {
        if (depth > 4 || out.length >= 500) return;
        const ownScalars = Object.entries(obj).filter(([k, v]) =>
          k !== "memoryText" && v !== null && v !== undefined && v !== ""
          && typeof v !== "object");
        if (depth > 0 && ownScalars.length && !BOT_CONTAINERS.has(section))
          out.push({ item: obj, section });
        for (const [k, v] of Object.entries(obj)) {
          if (k === "generatedAt" || k === "source" || k === "businessType") continue;
          if (k === "memoryText" && typeof v === "string" && v.trim()) {
            out.push({ item: { name: "Bot public information", description: v }, section: "memoryText" });
          } else if (Array.isArray(v)) {
            for (const item of v) {
              if (item && typeof item === "object") out.push({ item, section: k });
              else if (item !== null && item !== undefined && item !== "")
                out.push({ item: { name: k, description: String(item) }, section: k });
            }
          } else if (v && typeof v === "object") {
            walk(v as Record<string, unknown>, k, depth + 1);
          } else if (depth === 0 && v !== null && v !== undefined && v !== "") {
            scalars[k] = v;
          }
        }
      };
      walk(list, "", 0);
      if (Object.keys(scalars).length)
        out.unshift({ item: { name: "Bot public information", ...scalars } });
      return out.length ? out : [{ item: list }];
    };
    // Ingest one backend JSON response as memory entries; returns how
    // many entries were created/updated/unchanged. Shared by defined
    // connector routes and by fallback backend discovery, so a
    // discovered unified route memorises exactly like a defined one.
    const ingestApiItems = async (
      key: keyof typeof API_LIST_LABELS, routeUrl: string, json: any,
    ): Promise<number> => {
      const before = created + updated + unchanged;
      for (const { item, section } of apiItems(key, json).slice(0, 500)) {
        if (!item || typeof item !== "object") continue;
        const f = (field: string) => getPathValue(item, routesCfg?.fieldMapping.fields[field] || field);
        const sectionName = section
          ? section.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ")
              .replace(/^./, (ch) => ch.toUpperCase())
          : "";
        // Exact headline fields per backend: product/service/
        // portfolio title, testimonial clientName, team
        // firstName+lastName, flat label, vendor storeName,
        // FAQ question, policy heading, fee feeHead.
        const personName = [item?.firstName, item?.lastName].filter(Boolean).join(" ").trim();
        const name = String(f("name") ?? item?.name ?? item?.title ?? item?.titleEn
          ?? item?.clientName ?? (personName || undefined) ?? item?.label
          ?? item?.storeName ?? item?.question ?? item?.heading ?? item?.feeHead
          ?? item?.author ?? sectionName ?? "").trim();
        if (!name) continue;
        const itemId = String(f("id") ?? item?.slug ?? name);
        const canonicalUrl = `${routeUrl.split("?")[0]}#${key}:${section ? `${section}:` : ""}${itemId}`;
        const fetchedAt = nowIso();
        const lines = [`${API_LIST_LABELS[key]}: ${name}`];
        if (sectionName && sectionName.toLowerCase() !== name.toLowerCase())
          lines.push(`Section: ${sectionName}`);
        const desc = String(f("description") ?? item?.description ?? item?.body
          ?? item?.summary ?? item?.tagline ?? item?.answer ?? item?.text ?? "").trim();
        if (desc && desc !== name) lines.push(`Description: ${desc}`);
        // Mapped scalar facts (property location/bedrooms/size/status,
        // fee amount, flat building, …) — price/stock stay snapshot-only.
        for (const field of ["location", "area", "bedrooms", "bathrooms", "size", "sizeSqft",
          "status", "stockStatus", "className", "feeHead", "amount", "monthlyRent",
          "applicationFee", "date", "building", "flat", "label", "author", "clientName",
          "company", "rating", "phone", "email", "whatsapp", "address", "tagline",
          "category", "kind", "type", "floor", "session", "frequency"]) {
          const v = f(field);
          if (v !== undefined && v !== null && v !== "" && typeof v !== "object")
            lines.push(`${field}: ${v}`);
        }
        if (key === "botPublicAll") {
          // Unmapped scalars (phone, address, admission dates, …) and
          // one level of nested scalars (contact.phone) are facts.
          for (const [k, v] of Object.entries(item)) {
            if (lines.length >= 40) break;
            if (["name", "title", "description", "id", "slug", "url", "image"].includes(k)) continue;
            if (/price|stock/i.test(k)) continue;
            if (v === null || v === undefined || v === "") continue;
            if (typeof v !== "object") { if (!lines.some((l) => l === `${k}: ${v}`)) lines.push(`${k}: ${v}`); }
            else if (Array.isArray(v) && v.every((x) => typeof x !== "object"))
              lines.push(`${k}: ${v.join(", ")}`);
            else if (Array.isArray(v) && k === "packages")
              // WebCraft product packages: nested pricing is the
              // answerable fact (name/plan/price/features).
              for (const pkg of v as Record<string, unknown>[])
                lines.push(`package: ${pkg.name ?? ""}${pkg.planType ? ` (${pkg.planType})` : ""}`
                  + `${pkg.price !== undefined ? ` — ${pkg.price} ${pkg.currency ?? ""}`.trimEnd() : ""}`
                  + `${pkg.comparePrice ? ` (compare ${pkg.comparePrice})` : ""}`
                  + `${Array.isArray(pkg.features) && pkg.features.length ? `; features: ${(pkg.features as unknown[]).join(", ")}` : ""}`);
            else if (!Array.isArray(v))
              for (const [k2, v2] of Object.entries(v as Record<string, unknown>))
                if (v2 !== null && v2 !== undefined && v2 !== "" && typeof v2 !== "object"
                    && !/price|stock/i.test(k2)) lines.push(`${k}.${k2}: ${v2}`);
          }
        }
        const cat = f("category"); const catName = typeof cat === "object" ? cat?.name : cat;
        if (catName && !lines.some((l) => l === `category: ${catName}`)) lines.push(`Category: ${catName}`);
        const brand = f("brand"); const brandName = typeof brand === "object" ? brand?.name : brand;
        if (brandName) lines.push(`Brand: ${brandName}`);
        if (f("sku")) lines.push(`SKU: ${f("sku")}`);
        lines.push(`Source: client backend route "${key}" fetched at ${fetchedAt}. Live price/stock/availability always come from the client API, never from this memory.`);
        const body = lines.join("\n\n").slice(0, 60_000);
        const websiteHash = contentHashOf(`${name}\n${body.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, "<fetched-at>")}`);
        const metadata: Record<string, unknown> = {
          sourceUrl: routeUrl, canonicalUrl, sourceDomain: domain,
          routeType: key === "productList" ? "product" : key === "categoryTree" ? "category"
            : API_LIST_LABELS[key].toLowerCase().replace(/\s+/g, "-"), connectorRoute: key,
          ...(section ? { section } : {}),
          fetchedAt, slug: String(item?.slug || itemId), websiteHash,
          sourceId: String(source.id), runId: String(run.id),
          ...(f("price") !== undefined || f("stock") !== undefined ? {
            priceSnapshot: { price: f("price") !== undefined ? String(f("price")) : undefined,
              stock: f("stock") !== undefined ? String(f("stock")) : undefined, fetchedAt,
              label: "stale snapshot from connector route fetch — NOT live; live price/stock come from the shop API" },
          } : {}),
        };
        const existing = byCanonical.get(canonicalUrl);
        try {
          if (existing && existing.metadata?.websiteHash === websiteHash) { unchanged++; continue; }
          if (existing) {
            await KnowledgeBaseService.update(clientKey, existing.id, { title: name.slice(0, 200), body,
              sourceType: key === "productList" ? "website-product" : "website", sourceName: domain,
              metadata: { ...(existing.metadata || {}), ...metadata } });
            updated++;
          } else {
            const out = await KnowledgeBaseService.create(clientKey, { title: name.slice(0, 200), body,
              sourceType: key === "productList" ? "website-product" : "website", sourceName: domain,
              status: publishStatus, metadata }, input.createdBy);
            byCanonical.set(canonicalUrl, { id: out.entry.id, metadata: out.entry.metadata });
            created++;
          }
        } catch (e: any) {
          skipped++;
          pushError({ url: canonicalUrl, routeKey: key, kind: "backend", code: "ENTRY_SAVE_FAILED",
            error: `${key}: entry save/index failed (${cleanRouteErrorMessage(e, canonicalUrl)}).` });
        }
      }
      return created + updated + unchanged - before;
    };
    if (routesCfg && routesCfg.preset !== "knowledge-only") {
      for (const key of Object.keys(API_LIST_LABELS) as (keyof typeof API_LIST_LABELS)[]) {
        if (!routesCfg.routes[key]) continue; // not defined for this client
        if (routesCfg.routes[key]!.enabled === false) continue; // disabled (incl. unverified guesses)
        if (routesCfg.routes[key]!.method !== "GET") continue;
        const routeUrl = resolveRouteUrl(routesCfg, key, { query: "" });
        if (!routeUrl) {
          pushError({ url: key, routeKey: key, kind: "backend", code: "ROUTE_BASE_URL_MISSING",
            error: `${key}: backend route is enabled but no backendBaseUrl is set.` });
          continue;
        }
        const entry = catalogByKey.get(key);
        try {
          await assertUrlSafe(routeUrl, { resolver: deps.resolver, allowPrivate: deps.allowPrivate });
          const r = await fetcher(routeUrl,
            { ...fetchOpts, headers: authHeadersForRoute(routesCfg, entry) });
          if (r.status !== 200) {
            const c = classifyRouteHttpError(key, r.status, { authHeaderName: entry?.authHeaderName });
            pushError({ url: routeUrl, routeKey: key, kind: "backend", status: r.status, ...c });
            continue;
          }
          let json: any;
          try { json = JSON.parse(r.body); }
          catch (e: any) {
            const c = classifyRouteThrownError(key, e, routeUrl);
            pushError({ url: routeUrl, routeKey: key, kind: "backend", ...c });
            continue;
          }
          fetched++;
          fetched++; backendFetched++;
          await ingestApiItems(key, routeUrl, json);
        } catch (e: any) {
          const c = classifyRouteThrownError(key, e, routeUrl);
          pushError({ url: routeUrl, routeKey: key, kind: "backend", ...c });
        }
      }
    }

    // Owner-defined custom routes: enabled GET list/object responses
    // become memory under the route's own name as the generic label
    // (e.g. "Packages detail: Retail POS"), mapped by the route's own
    // fieldMapping. Price/stock stay stale-snapshot metadata only.
    // Disabled and non-GET custom routes are never fetched.
    if (routesCfg && enabledCustomRoutes.length) {
      for (const route of enabledCustomRoutes) {
        if (Date.now() > deadline) break;
        const routeUrl = resolveCustomRouteUrl(route, {}, routesCfg.backendBaseUrl || routesCfg.websiteUrl);
        if (!routeUrl) {
          pushError({ url: route.key, routeKey: route.key, kind: "custom", code: "ROUTE_BASE_URL_MISSING",
            error: `${route.key}: custom route has no baseUrl to fetch from.` });
          continue;
        }
        try {
          await assertUrlSafe(routeUrl, { resolver: deps.resolver, allowPrivate: deps.allowPrivate });
          const r = await fetcher(routeUrl, { ...fetchOpts, headers: authHeadersFor(routesCfg) });
          if (r.status !== 200) {
            const c = classifyRouteHttpError(route.key, r.status);
            pushError({ url: routeUrl, routeKey: route.key, kind: "custom", status: r.status, ...c });
            continue;
          }
          let json: any;
          try { json = JSON.parse(r.body); }
          catch (e: any) {
            const c = classifyRouteThrownError(route.key, e, routeUrl);
            pushError({ url: routeUrl, routeKey: route.key, kind: "custom", ...c });
            continue;
          }
          fetched++; backendFetched++;
          const fm = route.fieldMapping;
          const list = getPathValue(json, fm.listPath) ?? json?.data ?? json;
          const arr = Array.isArray(list) ? list : Array.isArray(list?.items) ? list.items : null;
          const single = arr ? null : getPathValue(json, fm.itemPath)
            ?? (list && typeof list === "object" ? list : null);
          const items = arr ?? (single && typeof single === "object" ? [single] : []);
          if (!items.length) {
            pushError({ url: routeUrl, routeKey: route.key, kind: "custom", code: "ROUTE_INVALID_RESPONSE",
              error: `${route.key}: no list or object found at listPath "${fm.listPath}" / itemPath "${fm.itemPath}".` });
            continue;
          }
          const routeHost = (() => { try { return new URL(routeUrl).hostname.toLowerCase(); } catch { return domain; } })();
          let itemIndex = 0;
          for (const item of items.slice(0, 500)) {
            itemIndex++;
            if (!item || typeof item !== "object" || Array.isArray(item)) continue;
            const f = (field: string) => getPathValue(item, fm.fields[field] || field);
            const name = String(f("name") ?? item.title ?? item.name ?? "").trim();
            const title = (name || route.name).slice(0, 200);
            const itemId = String(f("id") ?? item.slug ?? name ?? itemIndex);
            const canonicalUrl = `${routeUrl}#custom:${route.key}:${itemId}`;
            const fetchedAt = nowIso();
            const lines = [name ? `${route.name}: ${name}` : route.name];
            const desc = String(f("description") ?? "").trim();
            if (desc) lines.push(`Description: ${desc}`);
            const represented = new Set<string>();
            for (const [field, path] of Object.entries(fm.fields)) {
              represented.add(path.split(".")[0]);
              if (["name", "description", "id", "url", "image", "price", "stock", "comparePrice"].includes(field)) continue;
              const v = f(field);
              if (v !== undefined && v !== null && v !== "" && typeof v !== "object")
                lines.push(`${field}: ${v}`);
            }
            // Unmapped top-level scalars are still facts worth memorising
            // for a generic route; price/stock-like keys never enter the body.
            for (const [k, v] of Object.entries(item)) {
              if (lines.length >= 40) break;
              if (represented.has(k) || /price|stock/i.test(k)) continue;
              if (["name", "title", "description", "id", "slug", "url", "image"].includes(k)) continue;
              if (v === null || v === undefined || v === "") continue;
              if (typeof v !== "object") lines.push(`${k}: ${v}`);
              else if (Array.isArray(v) && v.length && v.every((x) => typeof x !== "object"))
                lines.push(`${k}: ${v.join(", ")}`);
            }
            lines.push(`Source: client backend custom route "${route.key}" (${route.name}) fetched at ${fetchedAt}. Live price/stock/availability always come from the client API, never from this memory.`);
            const body = lines.join("\n\n").slice(0, 60_000);
            const websiteHash = contentHashOf(`${title}\n${body.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, "<fetched-at>")}`);
            const metadata: Record<string, unknown> = {
              sourceUrl: routeUrl, canonicalUrl, sourceDomain: routeHost,
              routeType: "custom", connectorRoute: route.key,
              customRoute: true, customRouteName: route.name,
              fetchedAt, slug: String(item.slug || itemId), websiteHash,
              sourceId: String(source.id), runId: String(run.id),
              ...(f("price") !== undefined || f("stock") !== undefined ? {
                priceSnapshot: { price: f("price") !== undefined ? String(f("price")) : undefined,
                  stock: f("stock") !== undefined ? String(f("stock")) : undefined, fetchedAt,
                  label: "stale snapshot from custom route fetch — NOT live; live price/stock come from the shop API" },
              } : {}),
            };
            const existing = byCanonical.get(canonicalUrl);
            try {
              if (existing && existing.metadata?.websiteHash === websiteHash) { unchanged++; continue; }
              if (existing) {
                await KnowledgeBaseService.update(clientKey, existing.id, { title, body,
                  sourceType: "website", sourceName: domain,
                  metadata: { ...(existing.metadata || {}), ...metadata } });
                updated++;
              } else {
                const out = await KnowledgeBaseService.create(clientKey, { title, body,
                  sourceType: "website", sourceName: domain,
                  status: publishStatus, metadata }, input.createdBy);
                byCanonical.set(canonicalUrl, { id: out.entry.id, metadata: out.entry.metadata });
                created++;
              }
            } catch (e: any) {
              skipped++;
              pushError({ url: canonicalUrl, routeKey: route.key, kind: "custom", code: "ENTRY_SAVE_FAILED",
                error: `${route.key}: entry save/index failed (${cleanRouteErrorMessage(e, canonicalUrl)}).` });
            }
          }
        } catch (e: any) {
          const c = classifyRouteThrownError(route.key, e, routeUrl);
          pushError({ url: routeUrl, routeKey: route.key, kind: "custom", ...c });
        }
      }
    }

    while (queue.length && pageFetched < maxPages) {
      if (Date.now() > deadline) {
        pushError({ url: startUrl, kind: "system", code: "RUN_TIME_LIMIT",
          error: `Run time limit (${limits.maxRunMs}ms) reached; ${queue.length} discovered page(s) not fetched.` });
        break;
      }
      const pageUrl = queue.shift()!;
      const u = new URL(pageUrl);
      // Robots-disallowed, missing, blocked or empty website pages are
      // skipped gracefully (counted in `skipped`) — never error spam.
      // Only the start page failing, or a server/auth error on a
      // discovered page, is a classified run error.
      const isSeededWebsitePage = seededWebsitePages.has(canonicalizeUrl(pageUrl));
      const isStartPage = canonicalizeUrl(pageUrl) === startUrl;
      if (!robotsAllows(robots, u.pathname)) { skipped++; continue; }
      let res: FetchResult;
      try {
        await assertUrlSafe(pageUrl, { resolver: deps.resolver, allowPrivate: deps.allowPrivate });
        res = await fetcher(pageUrl, fetchOpts);
      } catch (e: any) {
        skipped++;
        if (!isSeededWebsitePage) {
          const c = classifyRouteThrownError(u.pathname, e, pageUrl);
          pushError({ url: pageUrl, kind: "website", ...c,
            error: isStartPage ? `Start page: ${cleanRouteErrorMessage(e, pageUrl)}` : c.error });
        }
        continue;
      }
      if (res.status !== 200) {
        skipped++;
        const missing = res.status === 404 || res.status === 410;
        if (!isSeededWebsitePage && (isStartPage || !missing)) {
          const c = classifyRouteHttpError(u.pathname, res.status);
          pushError({ url: pageUrl, kind: "website", status: res.status, ...c,
            code: missing ? "PAGE_NOT_FOUND" : c.code.replace(/^ROUTE_/, "PAGE_"),
            error: isStartPage
              ? `Start page: HTTP ${res.status} — check the website URL.`
              : `${u.pathname}: HTTP ${res.status}.` });
        }
        continue;
      }
      fetched++; pageFetched++;
      const page = extractPage(res.body, res.finalUrl || pageUrl);
      page.links.forEach(enqueue);
      if (page.shellOnly) shellPages++;
      if (page.text.length < 40 && !page.product?.description) {
        // Meta-description-only page: still memorise the description
        // (flagged), but it does not count as meaningful content —
        // backend discovery below still runs when nothing else did.
        if (page.description.length >= 60 && page.title) metaOnlyPages++;
        else { skipped++; continue; }
      }
      const fetchedAt = nowIso();
      const body = buildEntryBody(page, fetchedAt);
      const title = (page.product?.name || page.title || slugOf(page.canonicalUrl)).slice(0, 200);
      const websiteHash = contentHashOf(`${title}\n${body.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, "<fetched-at>")}`);
      const slug = slugOf(page.canonicalUrl);
      const existing = byCanonical.get(page.canonicalUrl) || (page.routeType === "product" && slug ? bySlug.get(slug) : undefined);
      const metadata: Record<string, unknown> = {
        sourceUrl: pageUrl, canonicalUrl: page.canonicalUrl, sourceDomain: domain,
        routeType: page.routeType, fetchedAt, slug, websiteHash,
        extractedFrom: page.extractedFrom, shellOnly: page.shellOnly,
        sourceId: String(source.id), runId: String(run.id),
        ...(page.product ? {
          product: {
            name: page.product.name || title, category: page.product.category || null,
            brand: page.product.brand || null, sku: page.product.sku || null,
            attributes: page.product.attributes, variants: page.product.variants,
          },
          ...(page.product.priceSnapshot ? {
            priceSnapshot: { ...page.product.priceSnapshot, fetchedAt, label: "stale snapshot from website fetch — NOT live; live price/stock come from the shop API" },
          } : {}),
        } : {}),
      };
      const sourceType = page.routeType === "product" ? "website-product" : "website";
      try {
        if (existing && existing.metadata?.websiteHash === websiteHash) { unchanged++; continue; }
        if (existing) {
          const out = await KnowledgeBaseService.update(clientKey, existing.id, {
            title, body, sourceType, sourceName: domain,
            metadata: { ...(existing.metadata || {}), ...metadata },
          });
          byCanonical.set(page.canonicalUrl, { ...existing, metadata: out?.entry.metadata || metadata });
          updated++;
        } else {
          const out = await KnowledgeBaseService.create(clientKey, {
            title, body, sourceType, sourceName: domain, status: publishStatus, metadata,
          }, input.createdBy);
          byCanonical.set(page.canonicalUrl, { id: out.entry.id, metadata: out.entry.metadata });
          if (slug) bySlug.set(slug, { id: out.entry.id, metadata: out.entry.metadata });
          created++;
        }
      } catch (e: any) {
        skipped++;
        pushError({ url: pageUrl, kind: "website", code: "ENTRY_SAVE_FAILED",
          error: `${u.pathname}: entry save/index failed (${cleanRouteErrorMessage(e, pageUrl)}).` });
      }
    }
    /* ── fallback backend discovery ────────────────────────────────────
     * HTML fetch + defined routes memorised nothing meaningful (JS
     * shell site, no connector, wrong backendBaseUrl…): probe the
     * unified bot route on deterministic backend hosts derived from
     * the approved website host / configured backendBaseUrl, with the
     * configured connector secret when there is one. Knowledge-only
     * clients and an explicitly disabled botPublicAll are respected. */
    const meaningful = () => created + updated + unchanged - metaOnlyPages;
    const botExplicitlyDisabled = routesCfg?.routes.botPublicAll?.enabled === false;
    if (meaningful() <= 0 && routesCfg?.preset !== "knowledge-only" && !botExplicitlyDisabled) {
      const definedBotUrl = routesCfg ? resolveRouteUrl(routesCfg, "botPublicAll", { query: "" }) : null;
      const candidates = deriveBackendCandidates(startUrl, {
        backendBaseUrl: routesCfg?.backendBaseUrl || undefined,
        botPath: routesCfg?.routes.botPublicAll?.path || "/api/bot/public/all",
        robotsDisallowsApi: !robotsAllows(robots, "/api/bot/public/all"),
      }).filter((c) => c.url !== definedBotUrl);
      const secretHeaders = routesCfg
        ? authHeadersForRoute(routesCfg, catalogByKey.get("botPublicAll")) : {};
      const isSchool = routesCfg?.preset === "school"
        || String(client.businessType || client.config?.businessType || "") === "school"
        || /school/.test(domain);
      const SECTION_KEYS: Record<string, keyof typeof API_LIST_LABELS> = {
        "/api/bot/public/school": "botSchoolInfo",
        "/api/bot/public/admissions": "admissionInfo",
        "/api/bot/public/classes": "classList",
        "/api/bot/public/notices": "schoolNoticeList",
        "/api/bot/public/fees": "feeStructure",
        "/api/bot/public/achievements": "achievementList",
      };
      let sectionsTried = false;
      for (const cand of candidates) {
        if (meaningful() > 0 || Date.now() > deadline) break;
        try {
          await assertUrlSafe(cand.url, { resolver: deps.resolver, allowPrivate: deps.allowPrivate });
          const r = await fetcher(cand.url, { ...fetchOpts, headers: secretHeaders });
          if (r.status === 200) {
            let json: any = null;
            try { json = JSON.parse(r.body); } catch { /* not JSON */ }
            if (json === null) {
              discovery.push({ url: cand.url, via: cand.via, status: 200, code: "ROUTE_INVALID_RESPONSE", items: 0 });
              continue;
            }
            fetched++; backendFetched++;
            const items = await ingestApiItems("botPublicAll", cand.url, json);
            discovery.push({ url: cand.url, via: cand.via, status: 200,
              code: items > 0 ? "DISCOVERED" : "ROUTE_EMPTY_RESPONSE", items });
            if (items > 0) warnings.push(
              `Memory came from the discovered unified bot route ${cand.url} (${cand.via}). Save it as the connector backendBaseUrl (${cand.origin}) so future syncs use it directly.`);
            continue;
          }
          discovery.push({ url: cand.url, via: cand.via, status: r.status,
            code: r.status === 401 || r.status === 403 ? "BOT_ROUTE_AUTH_REQUIRED"
              : r.status === 404 || r.status === 410 ? "ROUTE_NOT_FOUND" : "ROUTE_HTTP_ERROR",
            items: 0 });
          // Backend answered but has no unified route: school section
          // routes are the public-API fallback (one origin only).
          if ((r.status === 404 || r.status === 410) && isSchool && !sectionsTried
              && cand.via !== "same host") {
            sectionsTried = true;
            for (const path of SCHOOL_BOT_SECTION_PATHS) {
              if (Date.now() > deadline) break;
              const sectionUrl = `${cand.origin}${path}`;
              try {
                await assertUrlSafe(sectionUrl, { resolver: deps.resolver, allowPrivate: deps.allowPrivate });
                const sr = await fetcher(sectionUrl, { ...fetchOpts, headers: secretHeaders });
                if (sr.status !== 200) {
                  discovery.push({ url: sectionUrl, via: "school section route", status: sr.status,
                    code: sr.status === 401 || sr.status === 403 ? "BOT_ROUTE_AUTH_REQUIRED" : "ROUTE_NOT_FOUND", items: 0 });
                  continue;
                }
                const sjson = JSON.parse(sr.body);
                fetched++; backendFetched++;
                const items = await ingestApiItems(SECTION_KEYS[path], sectionUrl, sjson);
                discovery.push({ url: sectionUrl, via: "school section route", status: 200,
                  code: items > 0 ? "DISCOVERED" : "ROUTE_EMPTY_RESPONSE", items });
              } catch (e: any) {
                discovery.push({ url: sectionUrl, via: "school section route", status: null,
                  code: classifyRouteThrownError(SECTION_KEYS[path], e, sectionUrl).code, items: 0 });
              }
            }
          }
        } catch (e: any) {
          discovery.push({ url: cand.url, via: cand.via, status: null,
            code: classifyRouteThrownError("botPublicAll", e, cand.url).code, items: 0 });
        }
      }
    }

    /* ── never silent zero ─────────────────────────────────────────────
     * A run that memorised nothing is FAILED with one classified,
     * actionable reason (counts + what was tried), never "ready,
     * 0 created" with no errors. */
    const total = created + updated + unchanged;
    const discoverySummary = discovery.length
      ? ` Backend discovery tried: ${discovery.map((d) =>
          `${d.url} -> ${d.status ?? d.code}${d.items ? ` (${d.items} item(s))` : ""}`).join("; ")}.`
      : "";
    const authBlocked = discovery.find((d) => d.code === "BOT_ROUTE_AUTH_REQUIRED");
    if (total === 0) {
      pushError({ url: startUrl, kind: "system",
        code: authBlocked ? "BOT_ROUTE_AUTH_REQUIRED" : shellPages > 0 ? "WEBSITE_JS_SHELL_NO_CONTENT" : "MEMORY_EMPTY",
        error: authBlocked
          ? `No memory created: the website gave no usable text (${pageFetched} page(s) fetched, ${shellPages} JS-shell, sitemap listed ${sitemapDiscovered} URL(s)) and the unified bot route at ${authBlocked.url} refused the request (HTTP ${authBlocked.status}). Configure the connector for this client: backendBaseUrl = ${new URL(authBlocked.url).origin}, preset with botPublicAll enabled, and the client secret (x-chatbot-client-secret) matching the backend — then run memory fetch again.${discoverySummary}`
          : `No memory created: ${pageFetched} website page(s) fetched (${shellPages} JS-rendered shell(s) with no server text, sitemap listed ${sitemapDiscovered} URL(s)), ${backendFetched} backend route(s) fetched, ${skipped} skipped, 0 entries. ${shellPages > 0 ? "This site renders its content with JavaScript, so HTML fetch cannot read it — " : ""}configure the connector unified bot route (backendBaseUrl + client secret, botPublicAll enabled) or add manual/document memory, then run again.${discoverySummary}` });
    } else if (meaningful() <= 0) {
      const msg = `Only meta-description memory was created (${total} entr${total === 1 ? "y" : "ies"} from ${metaOnlyPages} shell page(s)); page content itself is JS-rendered. Configure the connector unified bot route (backendBaseUrl + client secret) for full memory.${discoverySummary}`;
      warnings.push(msg);
      pushError({ url: startUrl, kind: "website", code: "WEBSITE_META_ONLY", error: msg });
    } else if (shellPages > 0) {
      warnings.push(`${shellPages} page(s) were JS-rendered shells; their streamed body text / meta description was used where available. The unified bot route remains the preferred source.`);
    }
    const failed = total === 0;
    const summary = {
      status: failed ? "failed" : "ready",
      created, updated, unchanged, total, skipped,
      pagesFetched: pageFetched, backendRoutesFetched: backendFetched,
      shellPages, metaOnlyPages, sitemapDiscovered,
      discovery, warnings,
      message: failed
        ? errors[errors.length - 1]?.error || "Memory fetch created no entries."
        : `Memory fetch ready: ${created} created, ${updated} updated, ${unchanged} unchanged (${pageFetched} website page(s), ${backendFetched} backend route(s)).`,
    };
    run = await patchRun(run, {
      status: summary.status, pagesFetched: fetched, skipped,
      createdCount: created, updatedCount: updated, unchangedCount: unchanged,
      errors: errors.slice(0, 100), finishedAt: new Date(),
    });
    const scheduleHours = Number(source.config?.scheduleHours) > 0 ? Number(source.config.scheduleHours) : null;
    await patchSource(source, {
      lastRunAt: new Date(), status: failed ? "error" : "active",
      nextRunAt: scheduleHours ? new Date(Date.now() + scheduleHours * 3600_000) : null,
    });
    return { run: { ...runView(run), summary }, source: sourceView(source), summary,
      connectorRoutes: routesCfg ? { preset: routesCfg.preset, definedRoutes: Object.keys(routesCfg.routes),
        customRouteKeys: (routesCfg.customRoutes || []).map((r) => r.key) } : null,
      limits: { maxPages, maxBytesPerPage: limits.maxBytesPerPage, timeoutMs: limits.timeoutMs } };
  } catch (e: any) {
    run = await patchRun(run, {
      status: "failed", pagesFetched: fetched, skipped, createdCount: created,
      updatedCount: updated, unchangedCount: unchanged,
      errors: [...errors, ...(errors.some((x) => x.error.includes(cleanRouteErrorMessage(e, startUrl)))
        ? [] : [{ url: startUrl, kind: "system" as const, code: "RUN_FAILED",
            error: cleanRouteErrorMessage(e, startUrl) }])].slice(0, 100),
      finishedAt: new Date(),
    }).catch(() => run);
    if (e instanceof KbError) throw e;
    throw new KbError(500, `Website memory run failed: ${e?.message || e}`);
  }
}

/** Refresh one stored source (manual or scheduled). */
export async function refreshSource(clientKey: string, sourceId: string, deps: WebsiteRunDeps = {}, createdBy?: string) {
  const row = await MemorySourceService.getSource(clientKey, sourceId);
  if (!row) throw new KbError(404, "Website source not found for this client.");
  return runWebsiteImport(clientKey, {
    url: row.startUrl, maxPages: row.config?.maxPages, status: row.config?.status, createdBy,
  }, deps);
}

/** Run every due scheduled source once (sequential, honest single-instance). */
export async function runDueSources(deps: WebsiteRunDeps = {}): Promise<{ ran: number; results: any[] }> {
  const due = await MemorySourceService.dueSources();
  const results: any[] = [];
  for (const s of due) {
    try { results.push({ ...(await refreshSource(s.clientKey, s.id, deps, "scheduler")).run, sourceId: s.id, clientKey: s.clientKey }); }
    catch (e: any) { results.push({ sourceId: s.id, clientKey: s.clientKey, status: "failed", error: String(e?.message || e) }); }
  }
  return { ran: results.length, results };
}

let schedulerTimer: ReturnType<typeof setInterval> | null = null;
/** Background scheduled-refresh timer. Interval env
 *  MEMORY_WEBSITE_SCHEDULER_INTERVAL_MIN (default 60, 0 = off). */
export function startMemoryScheduler(): void {
  const mins = Number(process.env.MEMORY_WEBSITE_SCHEDULER_INTERVAL_MIN ?? 60);
  if (!Number.isFinite(mins) || mins <= 0 || schedulerTimer) return;
  schedulerTimer = setInterval(() => {
    runDueSources().catch((e) => console.error("[memory] scheduled refresh failed:", e?.message || e));
  }, Math.max(1, mins) * 60_000);
  (schedulerTimer as any).unref?.();
}
export { entryView };
