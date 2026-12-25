/**
 * Phase 2 — server-side public-data MIRROR sync + structured cards.
 *
 * Poll (scheduler, per-client interval) + hash diff: each configured LIST
 * endpoint (…/public only — single-item endpoints are never fetched, so an
 * unpublished slug can never leak) is fetched server-side, hashed, and only
 * changed items are rewritten into the client's memory (KnowledgeEntry
 * sourceType "mirror", published, indexed) with structured card data in
 * metadata. On 503/any failure the LAST SNAPSHOT stays live: entries and
 * cards are untouched, status reports degraded + snapshotServed. With no
 * snapshot at all, answering falls back to the master/seeded knowledge.
 *
 * Only public data: site-settings is allowlisted key-by-key (contact, FAQ,
 * process, why-us…); analytics/pixel/VAPID/legal-body keys never mirror.
 */
import { createHash } from "node:crypto";
import { prisma } from "../../../shared/prisma";
import { ClassifiedError } from "../../../shared/errors";
import { audit } from "../Platform/platform.audit";
import { KnowledgeBaseService } from "../KnowledgeBase/knowledgebase.service";
import { assertUrlSafe } from "../KnowledgeBase/website.crawl";
import {
  getMirrorSettings, mirrorAllowPrivate, mirrorPathError, mirrorUrlError,
  type MirrorSettings,
} from "./mirror.settings";

const db = prisma as any;
export const MIRROR_STATUS_KEY = "__mirror_status";

export type MirrorCardType = "product" | "package" | "service";
export interface MirrorCard {
  id: string;
  type: MirrorCardType;
  slug: string;
  productSlug?: string;
  packageId?: string | number;
  image: string | null;
  name: string;
  nameBn: string;
  tagline: string;
  taglineBn: string;
  price: number | null;
  comparePrice: number | null;
  currency: "BDT";
  priceLabel: string;
  priceLabelBn: string;
  planType: string | null;
  features: string[];
  featuresBn: string[];
  ctaUrl: string;
  ctaLabel: string;
  ctaLabelBn: string;
  demoUrl: string | null;
  highlighted: boolean;
  sortOrder: number;
}

export interface MirrorEndpointStatus {
  ok: boolean; status: number | null; hash: string | null;
  count: number; error: string | null; at: string;
}
export interface MirrorStatus {
  clientKey: string;
  enabled: boolean;
  state: "disabled" | "never" | "ok" | "degraded" | "failed";
  snapshotServed: boolean;
  publicApiBase: string;
  siteBaseUrl: string;
  syncIntervalMinutes: number;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  nextSyncAt: string | null;
  lastError: string | null;
  counts: Record<string, number>;
  cards: number;
  endpoints: Record<string, MirrorEndpointStatus>;
}

/* ── small helpers ─────────────────────────────────────────────────────── */
const hashOf = (v: unknown): string =>
  createHash("sha256").update(typeof v === "string" ? v : stable(v)).digest("hex");
function stable(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  return `{${Object.keys(v as object).sort()
    .map((k) => `${JSON.stringify(k)}:${stable((v as any)[k])}`).join(",")}}`;
}
export const stripHtml = (s: unknown): string => String(s ?? "")
  .replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/\s+/g, " ").trim();
/** Feature bullets: HTML groups (<strong>X</strong><ul><li>…) flatten to lines. */
export function flattenFeatures(raw: unknown, cap = 40): string[] {
  const arr = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const out: string[] = [];
  for (const item of arr) {
    const s = String(item ?? "");
    const lis = [...s.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => stripHtml(m[1]));
    const head = stripHtml(s.replace(/<ul[\s\S]*?<\/ul>/gi, " "));
    if (lis.length) {
      for (const li of lis) if (li) out.push(head && head.length <= 40 ? `${head}: ${li}` : li);
    } else {
      const t = stripHtml(s);
      if (t) out.push(t);
    }
    if (out.length >= cap) break;
  }
  return [...new Set(out)].slice(0, cap);
}
const extractDemoUrl = (...texts: unknown[]): string | null => {
  for (const t of texts) {
    const m = String(t ?? "").match(/href=["'](https:\/\/[^"']+)["']/i)
      || String(t ?? "").match(/\b(https:\/\/[^\s"'<]+)/i);
    if (m && !mirrorUrlError(m[1])) return m[1];
  }
  return null;
};
const safeImage = (raw: unknown): string | null => {
  const s = String(raw ?? "").trim();
  return s && !mirrorUrlError(s) ? s : null;
};
const num = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
export const formatTaka = (n: number | null, bn = false): string => {
  if (n === null) return "";
  const grouped = Math.round(n).toLocaleString("en-IN");
  return bn ? `৳${grouped.replace(/[0-9]/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)])}` : `৳${grouped}`;
};
const isSubscription = (planType: unknown): boolean =>
  /SUBSCRIPTION|MONTHLY|RECURRING/i.test(String(planType ?? ""));
const priceLabels = (price: number | null, planType: unknown) => ({
  priceLabel: price === null ? "" : `${formatTaka(price)}${isSubscription(planType) ? "/month" : " one-time"}`,
  priceLabelBn: price === null ? "" : `${formatTaka(price, true)}${isSubscription(planType) ? "/মাস" : " এককালীন"}`,
});
/** A Bn name is trusted only when it looks like a name (CMS rows sometimes
 *  carry a CTA sentence in nameBn); otherwise the EN name stands. */
const bnName = (bn: unknown, en: string): string => {
  const s = stripHtml(bn);
  // Sentence-like BN (CTA copy in nameBn, e.g. "শুরু করুন — ৩০ দিন পর্যন্ত
  // ট্রায়াল উপভোগ করুন") is not a name: long / many words / sentence marks.
  if (!s || s.length > 60 || s.split(/\s+/).length > 6 || /[।!?]/.test(s)) return en;
  return s;
};
const slugify = (s: unknown): string =>
  String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);

/* ── item builders: payload -> memory entry + structured card ─────────── */
interface MirrorItem {
  mirrorKey: string; sourceKind: string; title: string; category: string;
  body: string; card: MirrorCard | null; structured: Record<string, unknown>;
}
const packageCta = (s: MirrorSettings, slug: string): string =>
  `${s.siteBaseUrl}${s.packageLinkTemplate.includes("{slug}")
    ? s.packageLinkTemplate.replaceAll("{slug}", encodeURIComponent(slug))
    : `${s.packageLinkTemplate.replace(/\/+$/, "")}/${encodeURIComponent(slug)}`}`;

function productItems(s: MirrorSettings, products: any[]): MirrorItem[] {
  const out: MirrorItem[] = [];
  for (const p of products) {
    if (!p || typeof p !== "object" || p.isPublished === false) continue;
    const slug = slugify(p.slug || p.name) || `product-${p.id ?? out.length}`;
    const name = stripHtml(p.name || slug);
    const nameBn = bnName(p.nameBn, name);
    const tagline = stripHtml(p.tagline);
    const taglineBn = stripHtml(p.taglineBn) || tagline;
    const image = safeImage(p.imageUrl) || safeImage(Array.isArray(p.imageUrls) ? p.imageUrls[0] : null);
    const demoUrl = extractDemoUrl(p.tagline, p.taglineBn, p.description);
    const packages = (Array.isArray(p.packages) ? p.packages : [])
      .filter((k: any) => k && k.isPublished !== false);
    const priced = packages.map((k: any) => num(k.price)).filter((n: number | null): n is number => n !== null);
    const cheapest = packages.find((k: any) => num(k.price) === Math.min(...priced));
    const minPrice = priced.length ? Math.min(...priced) : null;
    const card: MirrorCard = {
      id: `product:${slug}`, type: "product", slug, image, name, nameBn,
      tagline, taglineBn, price: minPrice,
      comparePrice: cheapest ? num(cheapest.comparePrice) : null,
      currency: "BDT", ...priceLabels(minPrice, cheapest?.planType),
      planType: cheapest?.planType ? String(cheapest.planType) : null,
      features: flattenFeatures(p.features, 12), featuresBn: flattenFeatures(p.featuresBn, 12),
      ctaUrl: packageCta(s, slug), ctaLabel: "View packages", ctaLabelBn: "প্যাকেজ দেখুন",
      demoUrl, highlighted: false, sortOrder: Number(p.sortOrder) || 0,
    };
    const pkgLines = packages.map((k: any) => {
      const dn = displayName(s, k.name);
      return `- ${dn.en}: ${formatTaka(num(k.price))}${isSubscription(k.planType) ? "/month" : " one-time"} (${String(k.planType || "")})`;
    });
    out.push({
      mirrorKey: `product:${slug}`, sourceKind: "products",
      title: `${name} — product`, category: "Mirror products", card,
      structured: { kind: "product", slug, demoUrl, packageCount: packages.length },
      body: [
        `${name} (${nameBn})`, tagline, taglineBn !== tagline ? taglineBn : "",
        stripHtml(p.description).slice(0, 2500),
        pkgLines.length ? `Packages:\n${pkgLines.join("\n")}` : "",
        `Packages page: ${card.ctaUrl}`, demoUrl ? `Demo: ${demoUrl}` : "",
        `Source: public mirror sync (${s.publicApiBase}${s.productsPath}). Prices are the last synced public prices.`,
      ].filter(Boolean).join("\n\n"),
    });
    for (const k of packages) {
      const dn = displayName(s, k.name);
      const mapped = dn.en !== stripHtml(k.name);
      const pkgName = mapped ? dn.en : `${name} — ${dn.en}`;
      const pkgNameBn = mapped ? dn.bn : `${nameBn} — ${bnName(k.nameBn, dn.en)}`;
      const price = num(k.price);
      const features = flattenFeatures(k.features, 40);
      const featuresBn = flattenFeatures(k.featuresBn, 40);
      const pcard: MirrorCard = {
        id: `package:${slug}:${k.id ?? slugify(k.name)}`, type: "package", slug,
        productSlug: slug, packageId: k.id ?? slugify(k.name), image,
        name: pkgName, nameBn: pkgNameBn,
        tagline: stripHtml(k.tagline) || tagline, taglineBn: stripHtml(k.taglineBn) || taglineBn,
        price, comparePrice: num(k.comparePrice), currency: "BDT",
        ...priceLabels(price, k.planType),
        planType: k.planType ? String(k.planType) : null,
        features: features.slice(0, 12), featuresBn: featuresBn.slice(0, 12),
        ctaUrl: packageCta(s, slug),
        ctaLabel: stripHtml(k.ctaLabel) || "View package",
        ctaLabelBn: stripHtml(k.ctaLabelBn) || "প্যাকেজ দেখুন",
        demoUrl, highlighted: k.isHighlighted === true,
        sortOrder: Number(k.sortOrder) || 0,
      };
      out.push({
        mirrorKey: pcard.id, sourceKind: "products",
        title: `${pkgName} — package`, category: "Mirror packages", card: pcard,
        structured: { kind: "package", slug, productSlug: slug, rawName: stripHtml(k.name) },
        body: [
          `${pkgName} (${pkgNameBn}) — package of ${name}.`,
          pcard.tagline, pcard.taglineBn !== pcard.tagline ? pcard.taglineBn : "",
          `Price: ${pcard.priceLabel}${pcard.comparePrice && price !== null && pcard.comparePrice > price ? ` (compare ${formatTaka(pcard.comparePrice)})` : ""}. Plan type: ${pcard.planType || ""}.`,
          `মূল্য: ${pcard.priceLabelBn}`,
          features.length ? `Features:\n${features.map((f) => `- ${f}`).join("\n")}` : "",
          featuresBn.length ? `ফিচার:\n${featuresBn.map((f) => `- ${f}`).join("\n")}` : "",
          `Package page: ${pcard.ctaUrl}`, demoUrl ? `Demo: ${demoUrl}` : "",
          `Source: public mirror sync. Price is the last synced public price — quote it exactly.`,
        ].filter(Boolean).join("\n\n"),
      });
    }
  }
  return out;
}
function displayName(s: MirrorSettings, raw: unknown): { en: string; bn: string } {
  const name = stripHtml(raw);
  const hit = s.displayNames[name]
    || Object.entries(s.displayNames).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
  if (hit) return hit;
  // Unmapped raw codes (CHATBOT_STARTER) still read as words, never as codes.
  if (/^[A-Z][A-Z0-9_]{3,}$/.test(name)) {
    const pretty = name.toLowerCase().replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    return { en: pretty, bn: pretty };
  }
  return { en: name, bn: name };
}
function serviceItems(s: MirrorSettings, services: any[]): MirrorItem[] {
  return services.filter((v) => v && typeof v === "object" && v.isPublished !== false).map((v: any) => {
    const slug = slugify(v.slug || v.title || v.name) || `service-${v.id}`;
    const name = stripHtml(v.title || v.name || slug);
    const nameBn = bnName(v.titleBn || v.nameBn, name);
    const features = flattenFeatures(v.features, 20);
    const featuresBn = flattenFeatures(v.featuresBn, 20);
    const card: MirrorCard = {
      id: `service:${slug}`, type: "service", slug,
      image: safeImage(v.imageUrl) || safeImage(v.image),
      name, nameBn, tagline: stripHtml(v.tagline), taglineBn: stripHtml(v.taglineBn) || stripHtml(v.tagline),
      price: num(v.price), comparePrice: num(v.comparePrice), currency: "BDT",
      ...priceLabels(num(v.price), v.planType),
      planType: v.planType ? String(v.planType) : null,
      features: features.slice(0, 12), featuresBn: featuresBn.slice(0, 12),
      ctaUrl: s.siteBaseUrl, ctaLabel: "Learn more", ctaLabelBn: "আরও জানুন",
      demoUrl: extractDemoUrl(v.tagline, v.description),
      highlighted: false, sortOrder: Number(v.sortOrder) || 0,
    };
    return {
      mirrorKey: card.id, sourceKind: "services", title: `${name} — service`,
      category: "Mirror services", card, structured: { kind: "service", slug },
      body: [`${name} (${nameBn})`, card.tagline, stripHtml(v.description).slice(0, 2000),
        stripHtml(v.descriptionBn).slice(0, 2000),
        features.length ? `Features:\n${features.map((f) => `- ${f}`).join("\n")}` : "",
        `Website: ${s.siteBaseUrl}`].filter(Boolean).join("\n\n"),
    };
  });
}
function genericItems(kind: string, rows: any[], s: MirrorSettings): MirrorItem[] {
  return rows.filter((r) => r && typeof r === "object" && r.isPublished !== false).map((r: any, i: number) => {
    const title = stripHtml(r.title || r.name || r.clientName || r.author || `${kind} ${i + 1}`);
    const slug = slugify(r.slug || title) || `${kind}-${r.id ?? i}`;
    const text = stripHtml(r.description || r.quote || r.body || r.role || r.designation || r.tagline).slice(0, 1500);
    const textBn = stripHtml(r.descriptionBn || r.quoteBn || r.roleBn).slice(0, 1500);
    return {
      mirrorKey: `${kind}:${slug}-${r.id ?? i}`, sourceKind: kind,
      title: `${title} — ${kind}`, category: `Mirror ${kind}`, card: null,
      structured: { kind, slug, image: safeImage(r.imageUrl) || safeImage(r.image) || safeImage(r.avatarUrl) },
      body: [title, text, textBn, `Website: ${s.siteBaseUrl}`].filter(Boolean).join("\n\n"),
    };
  });
}

/* Site-settings: allowlisted keys ONLY (never pixel/VAPID/analytics/legal). */
export const MIRROR_SITE_SETTING_KEYS = [
  "site_name", "tagline", "tagline_bn", "contact_email", "contact_phone",
  "whatsapp_number", "office_address", "office_address_bn", "working_hours",
  "working_hours_bn", "facebook_url", "process_steps", "process_steps_bn",
  "why_us_items", "why_us_items_bn", "faq_items", "faq_items_bn",
  "industries_items", "industries_items_bn", "tech_stack", "tech_stack_bn",
  "about_text", "about_text_bn", "cta_heading", "cta_heading_bn", "cta_text",
  "cta_text_bn", "cta_response_text", "cta_response_text_bn",
  "packages_heading", "packages_heading_bn", "packages_subtext",
  "packages_subtext_bn", "hero_headline_bn", "hero_subheadline_bn",
  "site_url", "frontend_url",
] as const;
export const parsePipeItems = (raw: unknown): { title: string; text: string }[] =>
  String(raw ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const i = l.indexOf("|");
    return i < 0 ? { title: l, text: "" }
      : { title: l.slice(0, i).trim(), text: l.slice(i + 1).trim() };
  }).filter((x) => x.title);
function siteSettingsItems(s: MirrorSettings, values: Record<string, unknown>): MirrorItem[] {
  const v: Record<string, unknown> = {};
  for (const k of MIRROR_SITE_SETTING_KEYS) if (values[k] !== undefined) v[k] = values[k];
  const str = (k: string) => stripHtml(v[k]);
  const faq = parsePipeItems(v.faq_items), faqBn = parsePipeItems(v.faq_items_bn);
  const process = parsePipeItems(v.process_steps), processBn = parsePipeItems(v.process_steps_bn);
  const why = parsePipeItems(v.why_us_items), whyBn = parsePipeItems(v.why_us_items_bn);
  const contact = {
    email: str("contact_email"), phone: str("contact_phone"),
    whatsapp: str("whatsapp_number"), address: str("office_address"),
    addressBn: str("office_address_bn"), hours: str("working_hours"),
    hoursBn: str("working_hours_bn"), facebook: str("facebook_url"),
    siteUrl: str("site_url") || s.siteBaseUrl,
  };
  const mk = (key: string, title: string, body: string, structured: Record<string, unknown>): MirrorItem => ({
    mirrorKey: `site-settings:${key}`, sourceKind: "site-settings", title,
    category: "Mirror site settings", card: null, structured, body,
  });
  const items: MirrorItem[] = [];
  if (faq.length || faqBn.length) items.push(mk("faq", "Frequently asked questions (site)",
    [...faq.map((f) => `Q: ${f.title}\nA: ${f.text}`),
     ...faqBn.map((f) => `প্রশ্ন: ${f.title}\nউত্তর: ${f.text}`)].join("\n\n"),
    { kind: "site-faq", faq, faqBn }));
  if (process.length || processBn.length) items.push(mk("process", "How we work / process (site)",
    [...process.map((p, i) => `${i + 1}. ${p.title} — ${p.text}`),
     ...processBn.map((p, i) => `${i + 1}. ${p.title} — ${p.text}`)].join("\n"),
    { kind: "site-process", process, processBn }));
  if (why.length || whyBn.length) items.push(mk("why-us", "Why choose us (site)",
    [...why.map((p) => `- ${p.title}: ${p.text}`),
     ...whyBn.map((p) => `- ${p.title}: ${p.text}`)].join("\n"),
    { kind: "site-why-us", why, whyBn }));
  items.push(mk("contact", "Contact information (site)",
    [`Site: ${contact.siteUrl}`, contact.email ? `Email: ${contact.email}` : "",
     contact.phone ? `Phone: ${contact.phone}` : "",
     contact.whatsapp ? `WhatsApp: ${contact.whatsapp}` : "",
     contact.address ? `Address: ${contact.address}` : "",
     contact.addressBn ? `ঠিকানা: ${contact.addressBn}` : "",
     contact.hours ? `Working hours: ${contact.hours}` : "",
     str("cta_text"), str("cta_text_bn"), str("cta_response_text")].filter(Boolean).join("\n"),
    { kind: "site-contact", contact }));
  const about = [str("site_name"), str("tagline"), str("tagline_bn"),
    str("hero_headline_bn"), str("hero_subheadline_bn"), str("about_text"),
    str("about_text_bn"), str("packages_subtext"), str("packages_subtext_bn")]
    .filter(Boolean).join("\n");
  if (about) items.push(mk("about", "About (site)", about, { kind: "site-about" }));
  return items;
}

/* ── fetching (SSRF-guarded, redirect re-validated, size/time capped) ──── */
export interface MirrorFetchDeps { fetcher?: typeof fetch }
async function fetchMirrorJson(url: string, deps: MirrorFetchDeps = {}): Promise<{ status: number; json: any }> {
  let current = url;
  for (let hop = 0; hop <= 3; hop++) {
    const urlErr = mirrorUrlError(current);
    if (urlErr) throw new ClassifiedError(400, `Mirror URL refused: ${urlErr}`, "MIRROR_URL_INVALID");
    await assertUrlSafe(current, { allowPrivate: mirrorAllowPrivate() });
    const ctrl = new AbortController();
    const timeoutMs = Math.min(60_000, Math.max(1_000, Number(process.env.MIRROR_FETCH_TIMEOUT_MS) || 10_000));
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await (deps.fetcher || fetch)(current, {
        method: "GET", redirect: "manual", signal: ctrl.signal,
        headers: { accept: "application/json", "user-agent": "WebCraftChatbotMirror/1.0 (+https://webcraft.com.bd)" },
      });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const loc = res.headers.get("location");
        if (!loc || hop === 3) throw new Error(`Mirror endpoint redirected too many times (HTTP ${res.status}).`);
        current = new URL(loc, current).toString();
        continue;
      }
      const text = await res.text();
      if (text.length > 5_000_000) throw new Error("Mirror endpoint response is too large (>5MB).");
      let json: any = null;
      try { json = JSON.parse(text); } catch { /* handled below */ }
      if (!res.ok) throw Object.assign(new Error(`Mirror endpoint answered HTTP ${res.status}.`), { status: res.status });
      if (json === null) throw new Error("Mirror endpoint did not return JSON.");
      if (json.success === false) throw new Error(`Mirror endpoint reported failure: ${String(json.message || "").slice(0, 200)}`);
      return { status: res.status, json };
    } finally { clearTimeout(timer); }
  }
  throw new Error("Mirror endpoint redirected too many times.");
}
const listOf = (json: any): any[] => {
  const d = json?.data ?? json;
  if (Array.isArray(d)) return d;
  if (Array.isArray(d?.items)) return d.items;
  if (Array.isArray(d?.products)) return d.products;
  return [];
};

/* ── status persistence ────────────────────────────────────────────────── */
async function readStoredStatus(clientKey: string): Promise<any> {
  try {
    const row: any = await db.chatbotSetting.findUnique({
      where: { clientKey_key: { clientKey, key: MIRROR_STATUS_KEY } } });
    return row?.value ? JSON.parse(row.value) : null;
  } catch { return null; }
}
async function writeStoredStatus(clientKey: string, status: any): Promise<void> {
  try {
    await db.chatbotSetting.upsert({
      where: { clientKey_key: { clientKey, key: MIRROR_STATUS_KEY } },
      create: { clientKey, key: MIRROR_STATUS_KEY, value: JSON.stringify(status), source: "mirror", updatedBy: "system" },
      update: { value: JSON.stringify(status), source: "mirror", updatedBy: "system" },
    });
  } catch { /* status is best-effort; entries are the snapshot */ }
}
async function mirrorEntries(clientKey: string): Promise<any[]> {
  try {
    const rows: any[] = await db.knowledgeEntry.findMany({ where: { clientKey }, take: 1000 });
    return (rows || []).filter((r) => r?.metadata?.mirror === true && !r.deletedAt);
  } catch { return []; }
}
export async function getMirrorStatus(clientKey: string): Promise<MirrorStatus> {
  const [settings, stored, entries] = await Promise.all([
    getMirrorSettings(clientKey), readStoredStatus(clientKey), mirrorEntries(clientKey),
  ]);
  const counts: Record<string, number> = {};
  let cards = 0;
  for (const e of entries) {
    const kind = String(e.metadata?.sourceKind || "mirror");
    counts[kind] = (counts[kind] || 0) + 1;
    if (e.metadata?.card) cards++;
  }
  const state = !settings.enabled ? "disabled"
    : stored?.state && stored.state !== "disabled" ? stored.state
    : entries.length ? "degraded" : "never";
  return {
    clientKey, enabled: settings.enabled, state,
    snapshotServed: entries.length > 0 && state !== "ok",
    publicApiBase: settings.publicApiBase, siteBaseUrl: settings.siteBaseUrl,
    syncIntervalMinutes: settings.syncIntervalMinutes,
    lastAttemptAt: stored?.lastAttemptAt || null,
    lastSuccessAt: stored?.lastSuccessAt || null,
    nextSyncAt: stored?.nextSyncAt || null,
    lastError: stored?.lastError || null,
    counts, cards, endpoints: stored?.endpoints || {},
  };
}

/* ── sync ──────────────────────────────────────────────────────────────── */
const inFlight = new Map<string, Promise<any>>();
export interface MirrorSyncResult extends MirrorStatus {
  created: number; updated: number; unchanged: number; removed: number; preserved: number;
}
export async function syncMirror(
  clientKey: string,
  opts: { actorType?: string; actorId?: string; ip?: string | null; force?: boolean } = {},
  deps: MirrorFetchDeps = {},
): Promise<MirrorSyncResult> {
  const existing = inFlight.get(clientKey);
  if (existing) return existing;
  const run = (async (): Promise<MirrorSyncResult> => {
    const settings = await getMirrorSettings(clientKey);
    if (!settings.enabled && !opts.force)
      throw new ClassifiedError(409,
        "Public data mirror is OFF for this client. Turn on mirror_enabled in Settings → Public data mirror first.",
        "MIRROR_DISABLED");
    const baseErr = mirrorUrlError(settings.publicApiBase);
    if (baseErr) throw new ClassifiedError(400, `Public API base URL: ${baseErr}`, "MIRROR_URL_INVALID");
    const siteErr = mirrorUrlError(settings.siteBaseUrl);
    if (siteErr) throw new ClassifiedError(400, `Site link base URL: ${siteErr}`, "MIRROR_URL_INVALID");

    const stored = await readStoredStatus(clientKey);
    const endpoints: Record<string, MirrorEndpointStatus> = { ...(stored?.endpoints || {}) };
    const sources: { kind: string; path: string; build: (json: any) => MirrorItem[] }[] = [
      { kind: "products", path: settings.productsPath, build: (j: any) => productItems(settings, listOf(j)) },
      { kind: "services", path: settings.servicesPath, build: (j: any) => serviceItems(settings, listOf(j)) },
      { kind: "portfolio", path: settings.portfolioPath, build: (j: any) => genericItems("portfolio", listOf(j), settings) },
      { kind: "testimonials", path: settings.testimonialsPath, build: (j: any) => genericItems("testimonials", listOf(j), settings) },
      { kind: "team", path: settings.teamPath, build: (j: any) => genericItems("team", listOf(j), settings) },
      { kind: "site-settings", path: settings.siteSettingsPath,
        build: (j: any) => siteSettingsItems(settings, (j?.data?.values || j?.data || j?.values || {}) as Record<string, unknown>) },
    ].filter((src) => src.path.trim());

    let created = 0, updated = 0, unchanged = 0, removed = 0, preserved = 0;
    const errors: string[] = [];
    let anyOk = false;
    const nowIso = new Date().toISOString();
    // Settings fingerprint: a dashboard URL/name-map change rebuilds cards
    // even when the payload itself is byte-identical.
    const fingerprint = hashOf(["mirror-cards-v2", settings.publicApiBase,
      settings.siteBaseUrl, settings.packageLinkTemplate,
      settings.displayNameMapText]);

    for (const src of sources) {
      const pathErr = mirrorPathError(src.path);
      if (pathErr) {
        endpoints[src.kind] = { ok: false, status: null, hash: endpoints[src.kind]?.hash || null,
          count: endpoints[src.kind]?.count || 0, error: pathErr, at: nowIso };
        errors.push(`${src.kind}: ${pathErr}`);
        continue;
      }
      const url = `${settings.publicApiBase}${src.path.startsWith("/") ? src.path : `/${src.path}`}`;
      try {
        const { status, json } = await fetchMirrorJson(url, deps);
        const payloadHash = hashOf([fingerprint, src.path, json?.data ?? json]);
        const items = src.build(json);
        const existingEntries = (await mirrorEntries(clientKey))
          .filter((e) => e.metadata?.sourceKind === src.kind);
        if (endpoints[src.kind]?.hash === payloadHash && existingEntries.length >= items.length && items.length > 0) {
          unchanged += items.length;
          endpoints[src.kind] = { ok: true, status, hash: payloadHash, count: items.length, error: null, at: nowIso };
          anyOk = true;
          continue;
        }
        const byKey = new Map(existingEntries.map((e) => [String(e.metadata.mirrorKey), e]));
        const seen = new Set<string>();
        for (const item of items) {
          seen.add(item.mirrorKey);
          const itemHash = hashOf([item.title, item.body, item.card, item.structured]);
          const prev = byKey.get(item.mirrorKey);
          const metadata = {
            ...(prev?.metadata && typeof prev.metadata === "object" ? prev.metadata : {}),
            mirror: true, mirrorKey: item.mirrorKey, sourceKind: src.kind,
            sourceUrl: url, mirrorHash: itemHash, syncedAt: nowIso,
            card: item.card, structured: item.structured, ownerEdited: false,
          };
          if (prev?.metadata?.ownerEdited) { preserved++; continue; }
          if (!prev) {
            await KnowledgeBaseService.create(clientKey, {
              title: item.title.slice(0, 200), body: item.body, category: item.category,
              status: "published", visibility: "public", language: "auto",
              sourceType: "mirror", sourceName: url, metadata,
            } as any, "mirror-sync");
            created++;
          } else if (prev.metadata?.mirrorHash !== itemHash) {
            await KnowledgeBaseService.update(clientKey, String(prev.id), {
              title: item.title.slice(0, 200), body: item.body, category: item.category,
              status: "published", visibility: "public", metadata,
            } as any);
            updated++;
          } else unchanged++;
        }
        // Successful list = truth: drop mirror items the source no longer
        // publishes (owner-edited ones are preserved).
        for (const prev of existingEntries) {
          if (seen.has(String(prev.metadata.mirrorKey))) continue;
          if (prev.metadata?.ownerEdited) { preserved++; continue; }
          await KnowledgeBaseService.remove(clientKey, String(prev.id)).catch(() => false);
          removed++;
        }
        endpoints[src.kind] = { ok: true, status, hash: payloadHash, count: items.length, error: null, at: nowIso };
        anyOk = true;
      } catch (e: any) {
        // 503 / network / bad payload: LAST SNAPSHOT stays — touch nothing.
        const message = String(e?.message || e).slice(0, 300);
        endpoints[src.kind] = { ok: false, status: Number(e?.status) || null,
          hash: endpoints[src.kind]?.hash || null, count: endpoints[src.kind]?.count || 0,
          error: message, at: nowIso };
        errors.push(`${src.kind}: ${message}`);
      }
    }

    const entriesAfter = await mirrorEntries(clientKey);
    const state = errors.length === 0 ? "ok" : anyOk || entriesAfter.length ? "degraded" : "failed";
    const nextSyncAt = new Date(Date.now() + settings.syncIntervalMinutes * 60_000).toISOString();
    await writeStoredStatus(clientKey, {
      state, endpoints, lastAttemptAt: nowIso,
      lastSuccessAt: anyOk ? nowIso : stored?.lastSuccessAt || null,
      nextSyncAt, lastError: errors.length ? errors.join("; ").slice(0, 1000) : null,
      sourceBase: settings.publicApiBase,
    });
    void audit({ clientKey, actorType: (opts.actorType || "system") as any,
      actorId: opts.actorId || null, action: "mirror.sync",
      metadata: { state, created, updated, unchanged, removed, preserved,
        errors: errors.slice(0, 6), publicApiBase: settings.publicApiBase }, ip: opts.ip || null });
    const status = await getMirrorStatus(clientKey);
    return { ...status, created, updated, unchanged, removed, preserved };
  })();
  inFlight.set(clientKey, run);
  try { return await run; } finally { inFlight.delete(clientKey); }
}

/** Poll: sync every mirror-enabled client whose interval has elapsed. */
export async function runDueMirrorSyncs(now = new Date()): Promise<{ due: string[]; synced: string[] }> {
  let rows: any[] = [];
  try {
    rows = await db.chatbotSetting.findMany({ where: { key: "mirror_enabled", value: "true" } });
  } catch { rows = []; }
  const due: string[] = []; const synced: string[] = [];
  for (const row of rows || []) {
    const clientKey = String(row.clientKey || "");
    if (!clientKey || clientKey === "platform" || clientKey === "default") continue;
    const status = await getMirrorStatus(clientKey).catch(() => null);
    if (!status?.enabled) continue;
    if (status.nextSyncAt && new Date(status.nextSyncAt).getTime() > now.getTime()) continue;
    due.push(clientKey);
    await syncMirror(clientKey, { actorType: "system" }).then(() => synced.push(clientKey)).catch(() => null);
  }
  return { due, synced };
}
let scheduler: NodeJS.Timeout | null = null;
export function startMirrorScheduler(): void {
  if (scheduler) return;
  const minutes = Number(process.env.MIRROR_SCHEDULER_INTERVAL_MIN ?? 5);
  if (!Number.isFinite(minutes) || minutes <= 0) return;
  const tick = () => { void runDueMirrorSyncs().catch(() => null); };
  scheduler = setInterval(tick, Math.max(1, minutes) * 60_000);
  scheduler.unref?.();
  setTimeout(tick, 15_000).unref?.();
}

/* ── answering: topic detection + card selection + facts/fallback ──────── */
export interface MirrorAnswer {
  topic: string;
  cards: MirrorCard[];
  facts: string;
  fallback: string;
  snapshotServed: boolean;
  lastSuccessAt: string | null;
}
const TOPIC_RE: [string, RegExp][] = [
  ["contact", /\b(contact|phone|email|whatsapp|address|office|call you|reach you)\b|যোগাযোগ|ফোন|ইমেইল|ঠিকানা|কল কর/i],
  ["process", /\b(process|how (do|does) (you|it) work|implementation|how to start|get started|steps)\b|প্রক্রিয়া|কীভাবে কাজ|কিভাবে কাজ|শুরু কর/i],
  ["faq", /\b(faq|frequently asked|common questions)\b|সাধারণ প্রশ্ন/i],
  ["pricing", /\b(price|pricing|cost|package|packages|plan|plans|subscription|monthly|one[- ]time|charge|fee)\b|দাম|মূল্য|প্যাকেজ|খরচ|সাবস্ক্রিপশন|মাসিক|এককালীন/i],
  ["feature", /\b(feature|features|what (does|can) it (do|include)|included|capabilit)/i],
  ["feature", /ফিচার|সুবিধা|কী কী আছে|কি কি আছে/i],
  ["service", /\b(service|services|expertise|what do you offer)\b|সেবা|সার্ভিস/i],
  ["demo", /\b(demo|live example|see it|try it)\b|ডেমো/i],
  ["product", /\b(product|products|software|solution|solutions|elite|school|apartment|chatbot|e-?commerce|store)\b|পণ্য|প্রোডাক্ট|সফটওয়্যার|স্কুল|অ্যাপার্টমেন্ট|চ্যাটবট|ই-কমার্স/i],
];
export function detectMirrorTopic(message: string): string | null {
  const m = String(message || "");
  if (/\b(order|track|tracking|delivery charge|courier|refund|return my)\b|অর্ডার ট্র্যাক/i.test(m)) return null;
  for (const [topic, re] of TOPIC_RE) if (re.test(m)) return topic;
  return null;
}
const SYNONYMS: Record<string, string[]> = {
  school: ["school", "স্কুল", "education", "student"],
  apartment: ["apartment", "অ্যাপার্টমেন্ট", "flat"],
  chatbot: ["chatbot", "চ্যাটবট", "chat"],
  elite: ["elite", "e-commerce", "ecommerce", "store", "shop", "ই-কমার্স"],
  ecommerce: ["elite", "e-commerce", "ecommerce", "store"],
};
function cardScore(card: MirrorCard, message: string): number {
  const m = message.toLowerCase();
  const hayName = `${card.name} ${card.nameBn} ${card.slug.replace(/-/g, " ")}`.toLowerCase();
  const hay = `${hayName} ${card.tagline}`.toLowerCase();
  let score = 0;
  for (const word of hay.split(/[^a-z0-9\u0980-\u09FF]+/).filter((w) => w.length >= 3))
    if (m.includes(word)) score += word.length >= 6 ? 3 : 1;
  // Product synonyms match name/slug only — taglines mention other
  // products ("owner", "store"…) and must not pull unrelated cards in.
  for (const [key, words] of Object.entries(SYNONYMS))
    if (words.some((w) => m.includes(w)) && words.some((w) => hayName.includes(w))) score += 6;
  if (card.highlighted) score += 1;
  return score;
}
const cardFact = (c: MirrorCard): string => [
  `- [${c.type}] ${c.name} (${c.nameBn})`,
  c.priceLabel ? `price ${c.priceLabel}` : "",
  c.comparePrice && c.price !== null && c.comparePrice > c.price ? `compare ${formatTaka(c.comparePrice)}` : "",
  c.planType ? `plan ${c.planType}` : "",
  c.tagline ? `— ${c.tagline}` : "",
  c.features.length ? `features: ${c.features.slice(0, 6).join("; ")}` : "",
  `link ${c.ctaUrl}`, c.demoUrl ? `demo ${c.demoUrl}` : "",
].filter(Boolean).join(" | ");
const cardFallbackLine = (c: MirrorCard, bn: boolean): string => {
  const name = bn ? c.nameBn : c.name;
  const price = bn ? c.priceLabelBn : c.priceLabel;
  const feats = (bn && c.featuresBn.length ? c.featuresBn : c.features).slice(0, 4);
  return `• ${name}${price ? ` — ${price}` : ""}${feats.length ? `\n  ${feats.join(", ")}` : ""}\n  ${c.ctaUrl}`;
};

export async function mirrorAnswerFor(
  clientKey: string, message: string, lang: "bn" | "en",
): Promise<MirrorAnswer | null> {
  const topic = detectMirrorTopic(message);
  if (!topic) return null;
  const settings = await getMirrorSettings(clientKey);
  if (!settings.enabled) return null;
  const [entries, status] = await Promise.all([mirrorEntries(clientKey), getMirrorStatus(clientKey)]);
  if (!entries.length) return null; // no snapshot yet -> master fallback
  const bn = lang === "bn";
  const cardsAll = entries
    .filter((e) => e.status === "published" && e.metadata?.card)
    .map((e) => e.metadata.card as MirrorCard);
  const scored = cardsAll.map((c) => ({ c, score: cardScore(c, message) }))
    .sort((a, b) => b.score - a.score || a.c.sortOrder - b.c.sortOrder);
  const matchedProducts = new Set(scored.filter((x) => x.score >= 6)
    .map((x) => x.c.productSlug || x.c.slug));
  let cards: MirrorCard[] = [];
  if (topic === "pricing" || topic === "feature" || topic === "demo") {
    const packages = scored.filter((x) => x.c.type === "package");
    const inMatched = packages.filter((x) => matchedProducts.has(x.c.productSlug || x.c.slug));
    cards = (inMatched.length ? inMatched : packages).map((x) => x.c);
    // Generic pricing: cheapest package per product+plan first, so the
    // answer spans products instead of one product's whole ladder.
    if (!inMatched.length && topic === "pricing") {
      const seen = new Set<string>(); const spread: MirrorCard[] = [];
      for (const c of [...cards].sort((a, b) => (a.price ?? 1e12) - (b.price ?? 1e12))) {
        const key = `${c.productSlug}|${c.planType}`;
        if (seen.has(key)) continue;
        seen.add(key); spread.push(c);
      }
      cards = spread;
    }
  } else if (topic === "service") {
    cards = scored.filter((x) => x.c.type === "service").map((x) => x.c);
  } else if (topic === "product") {
    const products = scored.filter((x) => x.c.type === "product");
    const hit = products.filter((x) => x.score >= 6);
    cards = (hit.length ? hit : products).map((x) => x.c);
  }
  cards = cards.slice(0, settings.maxCards);

  const siteEntry = (kind: string) => entries.find((e) => e.metadata?.structured?.kind === kind);
  let facts = "";
  let fallback = "";
  if (topic === "faq" || topic === "process" || topic === "contact") {
    const kind = topic === "faq" ? "site-faq" : topic === "process" ? "site-process" : "site-contact";
    const entry = siteEntry(kind);
    if (!entry) return null; // snapshot has no such section -> master fallback
    facts = String(entry.body || "").slice(0, 4000);
    fallback = facts.slice(0, 1800);
    if (topic === "contact" && !cards.length) cards = [];
  } else {
    if (!cards.length) return null;
    facts = [
      `Public mirror data (last synced ${status.lastSuccessAt || "unknown"}${status.snapshotServed ? ", serving last snapshot — source currently unreachable" : ""}). Quote prices exactly; cards with image/price/link are shown below your message, so summarise instead of repeating every feature:`,
      ...cards.map(cardFact),
    ].join("\n");
    const intro = bn
      ? (topic === "pricing" ? "আমাদের প্যাকেজ ও মূল্য:" : topic === "service" ? "আমাদের সেবাসমূহ:" : "আমাদের পণ্য ও প্যাকেজ:")
      : (topic === "pricing" ? "Here are the packages and pricing:" : topic === "service" ? "Here are our services:" : "Here are our products and packages:");
    fallback = `${intro}\n${cards.map((c) => cardFallbackLine(c, bn)).join("\n")}`;
  }
  return { topic, cards, facts, fallback,
    snapshotServed: status.snapshotServed, lastSuccessAt: status.lastSuccessAt };
}
