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
  authHeadersFor, getPathValue, loadConnectorRoutes, resolveCustomRouteUrl, resolveRouteUrl,
  type ConnectorRoutesConfig,
} from "../Connector/connector.routes-config";

const db = prisma as any;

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
  const main = raw.match(/<main[\s\S]*?<\/main>/i)?.[0] || raw.match(/<article[\s\S]*?<\/article>/i)?.[0] || raw;
  const text = stripTags(main.replace(/<(header|footer|nav)[\s\S]*?<\/\1>/gi, " ")).slice(0, 20_000);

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
  return { title: title.slice(0, 200), description: description.slice(0, 1000), text, canonicalUrl, routeType, product, links: [...new Set(links)] };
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
  const errors: { url: string; error: string }[] = [];
  let fetched = 0, skipped = 0, created = 0, updated = 0, unchanged = 0;
  const deadline = Date.now() + limits.maxRunMs;
  try {
    // robots.txt (same-domain, SSRF-checked through the fetcher path)
    let robots: RobotsRules = { disallowAll: false, rules: [], sitemaps: [] };
    try {
      const r = await fetcher(new URL("/robots.txt", start).toString(), fetchOpts);
      if (r.status >= 500) robots = { disallowAll: true, rules: [], sitemaps: [] };
      else if (r.status === 200) robots = parseRobots(r.body, limits.userAgent.split("/")[0]);
    } catch (e: any) { errors.push({ url: "/robots.txt", error: `robots.txt check failed, proceeding cautiously: ${e?.message || e}` }); }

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
    const definedSitemap = routesCfg ? resolveRouteUrl(routesCfg, "sitemap") : null;
    const sitemapUrls = [...new Set([...robots.sitemaps, ...(definedSitemap ? [definedSitemap] : []), new URL("/sitemap.xml", start).toString()])]
      .filter((s) => { try { return sameSiteHost(domain, new URL(s).hostname); } catch { return false; } }).slice(0, 5);
    for (const sm of sitemapUrls) {
      if (Date.now() > deadline) break;
      try {
        const r = await fetcher(sm, fetchOpts);
        if (r.status !== 200) continue;
        const parsed = parseSitemap(r.body);
        parsed.urls.slice(0, limits.maxPages * 4).forEach(enqueue);
        for (const child of parsed.sitemaps.slice(0, 5)) {
          if (!sameSiteHost(domain, new URL(child).hostname)) continue;
          const cr = await fetcher(child, fetchOpts).catch(() => null);
          if (cr?.status === 200) parseSitemap(cr.body).urls.slice(0, limits.maxPages * 4).forEach(enqueue);
        }
      } catch (e: any) { errors.push({ url: sm, error: String(e?.message || e).slice(0, 300) }); }
    }
    // Owner update: seed from defined page routes + concrete page patterns.
    if (routesCfg) {
      for (const key of ["delivery", "policy", "faq", "about", "contact", "terms", "privacy"] as const) {
        const u = resolveRouteUrl(routesCfg, key);
        if (u) enqueue(u);
      }
      for (const pattern of routesCfg.pagePatterns) {
        if (pattern.includes("{")) continue; // template only: classify hint, not fetchable
        try { enqueue(new URL(pattern, start).toString()); } catch { /* skip */ }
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

    // Owner update: API list routes become memory via the client's OWN
    // field mapping. Price/stock: stale snapshot metadata only, never in
    // the body (same rule as crawled product pages). Personal routes
    // (duesList/maintenanceList) are deliberately absent.
    const API_LIST_LABELS = {
      productList: "Product", categoryList: "Category",
      propertyList: "Property", areaList: "Area",
      classList: "Class", noticeList: "Notice",
      buildingList: "Building", flatList: "Flat",
      serviceList: "Service", packageList: "Package",
      portfolioList: "Portfolio", testimonialList: "Testimonial", teamList: "Team member",
    } as const;
    if (routesCfg && routesCfg.preset !== "knowledge-only") {
      for (const key of Object.keys(API_LIST_LABELS) as (keyof typeof API_LIST_LABELS)[]) {
        if (routesCfg.routes[key]?.enabled === false) continue; // owner-disabled route
        if (routesCfg.routes[key] && routesCfg.routes[key]!.method !== "GET") continue;
        const routeUrl = resolveRouteUrl(routesCfg, key, { query: "" });
        if (!routeUrl) continue;
        try {
          await assertUrlSafe(routeUrl, { resolver: deps.resolver, allowPrivate: deps.allowPrivate });
          const r = await fetcher(routeUrl, { ...fetchOpts, headers: authHeadersFor(routesCfg) });
          if (r.status !== 200) { errors.push({ url: routeUrl, error: `Connector route ${key}: HTTP ${r.status}` }); continue; }
          const json = JSON.parse(r.body);
          const list = getPathValue(json, routesCfg.fieldMapping.listPath) ?? json?.data ?? json;
          const arr = Array.isArray(list) ? list : Array.isArray(list?.items) ? list.items : [];
          fetched++;
          for (const item of arr.slice(0, 500)) {
            const f = (field: string) => getPathValue(item, routesCfg.fieldMapping.fields[field] || field);
            const name = String(f("name") ?? item?.name ?? item?.title ?? item?.author ?? "").trim();
            if (!name) continue;
            const itemId = String(f("id") ?? item?.slug ?? name);
            const canonicalUrl = `${routeUrl.split("?")[0]}#${key}:${itemId}`;
            const fetchedAt = nowIso();
            const lines = [`${API_LIST_LABELS[key]}: ${name}`];
            const desc = String(f("description") ?? "").trim(); if (desc) lines.push(`Description: ${desc}`);
            // Mapped scalar facts (property location/bedrooms/size/status,
            // fee amount, flat building, …) — price/stock stay snapshot-only.
            for (const field of ["location", "area", "bedrooms", "bathrooms", "size", "status",
              "className", "amount", "date", "building", "flat", "author", "rating"]) {
              const v = f(field);
              if (v !== undefined && v !== null && v !== "" && typeof v !== "object")
                lines.push(`${field}: ${v}`);
            }
            const cat = f("category"); const catName = typeof cat === "object" ? cat?.name : cat;
            if (catName && key === "productList") lines.push(`Category: ${catName}`);
            const brand = f("brand"); const brandName = typeof brand === "object" ? brand?.name : brand;
            if (brandName) lines.push(`Brand: ${brandName}`);
            if (f("sku")) lines.push(`SKU: ${f("sku")}`);
            lines.push(`Source: client backend route "${key}" fetched at ${fetchedAt}. Live price/stock/availability always come from the client API, never from this memory.`);
            const body = lines.join("\n\n").slice(0, 60_000);
            const websiteHash = contentHashOf(`${name}\n${body.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, "<fetched-at>")}`);
            const metadata: Record<string, unknown> = {
              sourceUrl: routeUrl, canonicalUrl, sourceDomain: domain,
              routeType: key === "productList" ? "product" : key === "categoryList" ? "category"
                : API_LIST_LABELS[key].toLowerCase().replace(/\s+/g, "-"), connectorRoute: key,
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
            } catch (e: any) { skipped++; errors.push({ url: canonicalUrl, error: `Entry save/index failed: ${String(e?.message || e).slice(0, 300)}` }); }
          }
        } catch (e: any) {
          errors.push({ url: routeUrl, error: `Connector route ${key} failed: ${String(e?.message || e).slice(0, 300)}` });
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
          errors.push({ url: route.key, error: `Custom route "${route.key}" has no baseUrl to fetch from.` });
          continue;
        }
        try {
          await assertUrlSafe(routeUrl, { resolver: deps.resolver, allowPrivate: deps.allowPrivate });
          const r = await fetcher(routeUrl, { ...fetchOpts, headers: authHeadersFor(routesCfg) });
          if (r.status !== 200) { errors.push({ url: routeUrl, error: `Custom route ${route.key}: HTTP ${r.status}` }); continue; }
          let json: any;
          try { json = JSON.parse(r.body); }
          catch { errors.push({ url: routeUrl, error: `Custom route ${route.key}: response is not JSON, nothing memorised.` }); continue; }
          fetched++;
          const fm = route.fieldMapping;
          const list = getPathValue(json, fm.listPath) ?? json?.data ?? json;
          const arr = Array.isArray(list) ? list : Array.isArray(list?.items) ? list.items : null;
          const single = arr ? null : getPathValue(json, fm.itemPath)
            ?? (list && typeof list === "object" ? list : null);
          const items = arr ?? (single && typeof single === "object" ? [single] : []);
          if (!items.length) {
            errors.push({ url: routeUrl, error: `Custom route ${route.key}: no list or object found at listPath "${fm.listPath}" / itemPath "${fm.itemPath}".` });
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
            } catch (e: any) { skipped++; errors.push({ url: canonicalUrl, error: `Entry save/index failed: ${String(e?.message || e).slice(0, 300)}` }); }
          }
        } catch (e: any) {
          errors.push({ url: routeUrl, error: `Custom route ${route.key} failed: ${String(e?.message || e).slice(0, 300)}` });
        }
      }
    }

    while (queue.length && fetched < maxPages) {
      if (Date.now() > deadline) { errors.push({ url: startUrl, error: `Run time limit (${limits.maxRunMs}ms) reached; ${queue.length} discovered page(s) not fetched.` }); break; }
      const pageUrl = queue.shift()!;
      const u = new URL(pageUrl);
      if (!robotsAllows(robots, u.pathname)) { skipped++; errors.push({ url: pageUrl, error: "Skipped: disallowed by robots.txt." }); continue; }
      let res: FetchResult;
      try {
        await assertUrlSafe(pageUrl, { resolver: deps.resolver, allowPrivate: deps.allowPrivate });
        res = await fetcher(pageUrl, fetchOpts);
      } catch (e: any) { skipped++; errors.push({ url: pageUrl, error: String(e?.message || e).slice(0, 300) }); continue; }
      if (res.status !== 200) { skipped++; errors.push({ url: pageUrl, error: `HTTP ${res.status}` }); continue; }
      fetched++;
      const page = extractPage(res.body, res.finalUrl || pageUrl);
      page.links.forEach(enqueue);
      if (page.text.length < 40 && !page.product?.description) { skipped++; errors.push({ url: pageUrl, error: "Skipped: no readable text extracted." }); continue; }
      const fetchedAt = nowIso();
      const body = buildEntryBody(page, fetchedAt);
      const title = (page.product?.name || page.title || slugOf(page.canonicalUrl)).slice(0, 200);
      const websiteHash = contentHashOf(`${title}\n${body.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, "<fetched-at>")}`);
      const slug = slugOf(page.canonicalUrl);
      const existing = byCanonical.get(page.canonicalUrl) || (page.routeType === "product" && slug ? bySlug.get(slug) : undefined);
      const metadata: Record<string, unknown> = {
        sourceUrl: pageUrl, canonicalUrl: page.canonicalUrl, sourceDomain: domain,
        routeType: page.routeType, fetchedAt, slug, websiteHash,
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
        skipped++; errors.push({ url: pageUrl, error: `Entry save/index failed: ${String(e?.message || e).slice(0, 300)}` });
      }
    }
    const failed = fetched === 0;
    run = await patchRun(run, {
      status: failed ? "failed" : "ready", pagesFetched: fetched, skipped,
      createdCount: created, updatedCount: updated, unchangedCount: unchanged,
      errors: errors.slice(0, 100), finishedAt: new Date(),
    });
    const scheduleHours = Number(source.config?.scheduleHours) > 0 ? Number(source.config.scheduleHours) : null;
    await patchSource(source, {
      lastRunAt: new Date(), status: failed ? "error" : "active",
      nextRunAt: scheduleHours ? new Date(Date.now() + scheduleHours * 3600_000) : null,
    });
    return { run: runView(run), source: sourceView(source),
      connectorRoutes: routesCfg ? { preset: routesCfg.preset, definedRoutes: Object.keys(routesCfg.routes),
        customRouteKeys: (routesCfg.customRoutes || []).map((r) => r.key) } : null,
      limits: { maxPages, maxBytesPerPage: limits.maxBytesPerPage, timeoutMs: limits.timeoutMs } };
  } catch (e: any) {
    run = await patchRun(run, {
      status: "failed", pagesFetched: fetched, skipped, createdCount: created,
      updatedCount: updated, unchangedCount: unchanged,
      errors: [...errors, { url: startUrl, error: String(e?.message || e).slice(0, 500) }].slice(0, 100),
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
