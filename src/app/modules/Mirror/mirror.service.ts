/**
 * Phase 2 — server-side public-data MIRROR sync + structured cards.
 *
 * Poll (scheduler, per-client interval) + hash diff: each configured
 * public endpoint TYPE (products, product details, services, service
 * details, public settings, about, terms, privacy/refund policies,
 * portfolio/testimonials/team — dashboard-editable paths or full https
 * URLs) is fetched server-side on the refresh interval (or sync-now),
 * hashed, and only
 * changed items are rewritten into the client's memory (KnowledgeEntry
 * sourceType "mirror", published, indexed) with structured card data in
 * metadata. On 503/any failure the LAST SNAPSHOT stays live: entries and
 * cards are untouched, status reports degraded + snapshotServed. With no
 * snapshot at all, answering falls back to the master/seeded knowledge.
 *
 * Only public data: public-settings is allowlisted key-by-key (contact,
 * FAQ, process, why-us…); analytics/pixel/VAPID keys never mirror. About /
 * terms / policy bodies sync through their OWN sources (own status, own
 * memory entry + index chunks), defaulting to the public-settings fields
 * WebCraft publishes them in. Detail templates are fetched only for slugs
 * the public list returned, so an unpublished slug can never leak.
 */
import { createHash } from "node:crypto";
import { prisma } from "../../../shared/prisma";
import { ClassifiedError } from "../../../shared/errors";
import { audit } from "../Platform/platform.audit";
import { KnowledgeBaseService } from "../KnowledgeBase/knowledgebase.service";
import { assertUrlSafe } from "../KnowledgeBase/website.crawl";
import {
  getMirrorSettings, mirrorAllowPrivate, mirrorSourcePathError, mirrorUrlError,
  resolveMirrorSourceUrl, type MirrorSettings, type MirrorSourceShape,
} from "./mirror.settings";
import { normaliseFuzzyMessage } from "../Chat/fuzzy";
import { extractLanguageDirective, txt3, type ReplyScript } from "../Language/language";
import { isIdentityMessage } from "../Chat/chat.intent";
import { effectiveBusinessType, normaliseBusinessType, type PresetBusinessType } from "../Presets/preset-lines";
import { loadConnectorRoutes } from "../Connector/connector.routes-config";

const db = prisma as any;
export const MIRROR_STATUS_KEY = "__mirror_status";
/** Every dashboard-editable public source type -> the URL it syncs from. */
export function mirrorSourcePaths(s: MirrorSettings): Record<string, string> {
  return {
    products: s.productsPath, "product-details": s.productDetailsPath,
    services: s.servicesPath, "service-details": s.serviceDetailsPath,
    portfolio: s.portfolioPath, testimonials: s.testimonialsPath,
    team: s.teamPath, "site-settings": s.siteSettingsPath,
    about: s.aboutPath, terms: s.termsPath, policies: s.policiesPath,
    faq: s.faqPath, categories: s.categoriesPath,
  };
}
export function mirrorSourceUrls(s: MirrorSettings): Record<string, string> {
  const kinds: [string, string][] = [
    ["products", s.productsPath], ["product-details", s.productDetailsPath],
    ["services", s.servicesPath], ["service-details", s.serviceDetailsPath],
    ["portfolio", s.portfolioPath], ["testimonials", s.testimonialsPath],
    ["team", s.teamPath], ["site-settings", s.siteSettingsPath],
    ["about", s.aboutPath], ["terms", s.termsPath],
    ["policies", s.policiesPath], ["faq", s.faqPath],
    ["categories", s.categoriesPath],
  ];
  return Object.fromEntries(kinds.filter(([, path]) => path.trim())
    .map(([kind, path]) => [kind, resolveMirrorSourceUrl(s.publicApiBase, path)]));
}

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
  /** Explicit trial proof from the source payload (trialDays). Absent /
   *  zero = no trial may be claimed, whatever the copy says. */
  trialDays?: number | null;
}

export interface MirrorEndpointStatus {
  /** Configured path or full URL for this source type. */
  path: string;
  /** ok | error | never | disabled */
  status: "ok" | "error" | "never" | "disabled";
  count: number;
  lastSyncAt: string | null;
  error: string | null;
  /** Back-compat extras for existing consumers. */
  ok: boolean; statusCode: number | null; hash: string | null; at: string | null;
  url: string;
}
/** Internal stored per-endpoint record (mapped to the contract shape in
 *  getMirrorStatus: {path,status,count,lastSyncAt,error}). */
interface StoredMirrorEndpointStatus {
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
  /** Full URL each configured source type syncs from (detail = template). */
  sourceUrls: Record<string, string>;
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
/* ── claim cleaning (advisor transcript round) ─────────────────────────
 * Mirrored CMS copy leaks three things into chat that must never ship:
 * (1) feature GROUP prefixes ("Storefront & Shopping: …", "Catalog: …",
 * "Chatbot: …") from grouped HTML / prefixed strings; (2) an "up to 30
 * days trial" claim with no source proof behind it; (3) future chatbot
 * features (gift mode, image/photo search) written as if current.
 * Cleaning runs at build time AND in sanitiseCards, so an already-stored
 * snapshot is fixed on read without waiting for a resync. */
const TRIAL_CLAIM_RE =
  /\b(?:up\s*to|upto)?\s*\d+\s*[- ]?days?\s*(?:free\s*)?trial\b|\bfree\s+trial\b|\btrial\b[^.!?।]{0,30}\b\d+\s*days?\b|ট্রায়াল|ট্রায়াল/i;
export const hasTrialClaim = (s: unknown): boolean => TRIAL_CLAIM_RE.test(String(s ?? ""));
/** Drop trial-claim clauses unless the source proves a trial
 *  (explicit trialDays). A line that is only the claim becomes "". */
export function cleanClaimText(raw: unknown, trialProven = false): string {
  const s = stripHtml(raw);
  if (!s || trialProven || !hasTrialClaim(s)) return s;
  const kept = s.split(/(?<=[.!?।])\s+|\s+[—–-]\s+|\s*;\s*/)
    .map((seg) => seg.trim())
    .filter((seg) => seg && !hasTrialClaim(seg));
  return kept.join(" ").replace(/\s+/g, " ").replace(/^[,،\s]+|[,،\s]+$/g, "").trim();
}
const FEATURE_PREFIX_RE =
  /^\s*(?:storefront(?:\s*&\s*shopping)?|shopping|catalog(?:ue)?|chatbot|orders?(?:\s*&\s*delivery)?|delivery|payments?|marketing|admin(?:istration)?|dashboard|inventory|pos|point of sale|crm|reports?(?:\s*&\s*analytics)?|analytics|customers?|vendors?|products?|features?|general|core|website|store|sales|support|notifications?|settings?|security|staff|accounts?|finance|ai(?:\s+tools?)?|স্টোরফ্রন্ট|ক্যাটালগ|চ্যাটবট|অর্ডার|ডেলিভারি|পেমেন্ট|মার্কেটিং|ড্যাশবোর্ড)\s*[:：]\s*/i;
const GENERIC_PREFIX_RE = /^\s*[A-Z][A-Za-z&/]*(?:\s+[A-Z&][A-Za-z&/]*){0,3}\s*[:：]\s+(?=[A-Z0-9\u0980-\u09FF])/;
/* Replanned copy (2 Jan 2027) claims photo product search as
 * current; gift mode/wrapping remains future-labelled. */
const FUTURE_FEATURE_RE =
  /\bgift\s*(?:mode|wrapping|wrap|option|feature|cards?)?\b|গিফট/i;
const FUTURE_LABELLED_RE = /coming soon|শীঘ্রই|future|আসছে/i;
/** One feature line, customer-ready: no group prefix, no unproven trial,
 *  future features labelled as future instead of claimed current. */
export function cleanFeatureText(raw: unknown, trialProven = false): string {
  let s = cleanClaimText(raw, trialProven);
  for (let i = 0; i < 3; i++) {
    const next = s.replace(FEATURE_PREFIX_RE, "").replace(GENERIC_PREFIX_RE, "").trim();
    if (next === s) break;
    s = next;
  }
  s = cleanClaimText(s, trialProven);
  if (s && FUTURE_FEATURE_RE.test(s) && !FUTURE_LABELLED_RE.test(s))
    s = `${s.replace(/[.\s]+$/, "")} ${/[\u0980-\u09FF]{4,}/.test(s) ? "(শীঘ্রই আসছে)" : "(coming soon)"}`;
  return s;
}
/** Source code is in NO package (owner replanned terms, 2 Jan 2027):
 *  a CMS package named "Full Source License" is filtered out in
 *  sanitiseCards — never listed, carded or recommended. */
export const isSourceLicenceCard = (c: { name?: string; nameBn?: string; features?: string[] }): boolean =>
  /\bsource\s*(code\s*)?licen[cs]e\b|\bfull\s+source\b|সোর্স\s*কোড|সোর্স\s*লাইসেন্স/i
    .test(`${c.name || ""} ${c.nameBn || ""}`);
export const sourceLicenceFlag = (script: ReplyScript): string =>
  script === "bn"
    ? "(সোর্স-কোডের শর্ত টিমের সঙ্গে নিশ্চিত করে নিতে হবে — এটি সাধারণ হোস্টেড প্যাকেজ নয়)"
    : script === "banglish"
      ? "(source-code-er shorto team-er sathe nishchit kore nite hobe — eti sadharon hosted package noy)"
      : "(source-code terms must be confirmed with the team — not a standard hosted package)";
/** Feature bullets: HTML groups (<strong>X</strong><ul><li>…) flatten to
 *  plain lines — the group head is NOT prefixed onto each bullet. */
export function flattenFeatures(raw: unknown, cap = 40, trialProven = false): string[] {
  const arr = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const out: string[] = [];
  for (const item of arr) {
    const s = String(item ?? "");
    const lis = [...s.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => stripHtml(m[1]));
    if (lis.length) {
      for (const li of lis) { const t = cleanFeatureText(li, trialProven); if (t) out.push(t); }
    } else {
      const t = cleanFeatureText(s, trialProven);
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
    const taglineRaw = cleanClaimText(p.tagline);
    const tagline = taglineRaw === name || taglineRaw === nameBn ? "" : taglineRaw;
    const taglineBnRaw = cleanClaimText(p.taglineBn) || tagline;
    const taglineBn = taglineBnRaw === nameBn || taglineBnRaw === name ? "" : taglineBnRaw;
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
      const trialDays = num(k.trialDays ?? k.trial_days);
      const trialProven = (trialDays ?? 0) > 0;
      const features = flattenFeatures(k.features, 40, trialProven);
      const featuresBn = flattenFeatures(k.featuresBn, 40, trialProven);
      const pcard: MirrorCard = {
        id: `package:${slug}:${k.id ?? slugify(k.name)}`, type: "package", slug,
        productSlug: slug, packageId: k.id ?? slugify(k.name), image,
        name: pkgName, nameBn: pkgNameBn,
        tagline: cleanClaimText(k.tagline, trialProven) || tagline,
        taglineBn: cleanClaimText(k.taglineBn, trialProven) || taglineBn,
        price, comparePrice: num(k.comparePrice), currency: "BDT",
        ...priceLabels(price, k.planType),
        planType: k.planType ? String(k.planType) : null,
        features: features.slice(0, 12), featuresBn: featuresBn.slice(0, 12),
        ctaUrl: packageCta(s, slug),
        ctaLabel: cleanClaimText(k.ctaLabel, trialProven) || "View package",
        ctaLabelBn: cleanClaimText(k.ctaLabelBn, trialProven) || "প্যাকেজ দেখুন",
        demoUrl, highlighted: k.isHighlighted === true,
        sortOrder: Number(k.sortOrder) || 0, trialDays,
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
      name, nameBn, tagline: cleanClaimText(v.tagline), taglineBn: cleanClaimText(v.taglineBn) || cleanClaimText(v.tagline),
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
  // FAQ/about/terms/policies have their own sources (below).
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
  // About/terms/policies are NOT built here — each has its own source
  // (pageItems below) so it refreshes/reports/answers independently.
  return items;
}

/* Page-content sources: about / terms / privacy / refund. Each syncs as
 * its OWN memory entry + index chunks with its own endpoint status, even
 * when the dashboard points several at the same public-settings URL
 * (WebCraft publishes about_text / terms_body / privacy_policy_body there).
 * A dedicated page payload ({title, body|content|html, titleBn, bodyBn})
 * works too. Empty body = no entry, status ok with count 0. */
const PAGE_SOURCES: Record<string, {
  structuredKind: string; defaultTitle: string; sitePath: string;
  valueKeys: string[]; titleKeys: string[]; bnKeys: string[];
}> = {
  about: { structuredKind: "site-about", defaultTitle: "About (site)", sitePath: "/about",
    valueKeys: ["about_text"], titleKeys: [], bnKeys: ["about_text_bn"] },
  terms: { structuredKind: "site-terms", defaultTitle: "Terms of Service", sitePath: "/terms-of-service",
    valueKeys: ["terms_body"], titleKeys: ["terms_title"], bnKeys: ["terms_body_bn"] },
  privacy: { structuredKind: "site-privacy", defaultTitle: "Privacy Policy", sitePath: "/privacy-policy",
    valueKeys: ["privacy_policy_body"], titleKeys: ["privacy_policy_title"], bnKeys: ["privacy_policy_body_bn"] },
  refund: { structuredKind: "site-refund", defaultTitle: "Refund Policy", sitePath: "/refund-policy",
    valueKeys: ["refund_policy_body", "refund_body", "return_policy_body", "returns_policy_body"],
    titleKeys: ["refund_policy_title", "return_policy_title"], bnKeys: ["refund_policy_body_bn", "return_policy_body_bn"] },
};
function pageItems(kind: string, s: MirrorSettings, json: any, sourceKind = kind): MirrorItem[] {
  const cfg = PAGE_SOURCES[kind];
  if (!cfg) return [];
  const data = json?.data ?? json ?? {};
  const values: Record<string, unknown> = (data?.values || json?.values || {}) as Record<string, unknown>;
  const fillPlaceholders = (text: string): string => text.replace(
    /\{\{\s*(site_name|site_url|contact_email|contact_phone|office_address)\s*\}\}/g,
    (_m, k) => stripHtml(values[k]) || (k === "site_url" ? s.siteBaseUrl : ""));
  const dedicatedBody = stripHtml(data?.body || data?.content || data?.html || data?.text || data?.description);
  const valueBody = cfg.valueKeys.map((k) => stripHtml(values[k])).find(Boolean) || "";
  const bodyBn = stripHtml(data?.bodyBn || data?.contentBn)
    || cfg.bnKeys.map((k) => stripHtml(values[k])).find(Boolean) || "";
  // About also carries the site identity lines when read from settings.
  const aboutLead = kind === "about" && !dedicatedBody
    ? [stripHtml(values.site_name), stripHtml(values.tagline), stripHtml(values.tagline_bn),
       stripHtml(values.hero_headline_bn), stripHtml(values.hero_subheadline_bn),
       stripHtml(values.packages_subtext), stripHtml(values.packages_subtext_bn)].filter(Boolean)
    : [];
  const body = fillPlaceholders([dedicatedBody || valueBody, bodyBn && bodyBn !== (dedicatedBody || valueBody) ? bodyBn : ""]
    .filter(Boolean).join("\n\n")).slice(0, 12000);
  const fullBody = [...aboutLead, body].filter(Boolean).join("\n\n");
  if (!fullBody) return [];
  const title = stripHtml(data?.title || data?.name)
    || cfg.titleKeys.map((k) => stripHtml(values[k])).find(Boolean) || cfg.defaultTitle;
  const pageUrl = `${s.siteBaseUrl}${cfg.sitePath}`;
  return [{
    mirrorKey: `${kind}:page`, sourceKind,
    title: kind === "about" ? cfg.defaultTitle : title,
    category: `Mirror ${kind}`, card: null,
    structured: { kind: cfg.structuredKind, pageUrl },
    body: `${fullBody}\n\nPage: ${pageUrl}`,
  }];
}

/** Policies source = privacy + refund/return entries in one sync. */
function policiesItems(s: MirrorSettings, json: any): MirrorItem[] {
  return [...pageItems("privacy", s, json, "policies"),
    ...pageItems("refund", s, json, "policies")];
}
/** FAQ source: faq_items pipe format (public settings) or a dedicated
 *  public list of {question, answer} / {title, text}. */
function faqItems(s: MirrorSettings, json: any): MirrorItem[] {
  const data = json?.data ?? json ?? {};
  const values: Record<string, unknown> = (data?.values || json?.values || {}) as Record<string, unknown>;
  let faq = parsePipeItems(values.faq_items);
  let faqBn = parsePipeItems(values.faq_items_bn);
  if (!faq.length && Array.isArray(data)) {
    faq = data.filter((r: any) => r && r.isPublished !== false).map((r: any) => ({
      title: stripHtml(r.question || r.title || r.q), text: stripHtml(r.answer || r.text || r.body || r.a),
    })).filter((f: any) => f.title);
  }
  if (!faq.length && !faqBn.length) return [];
  return [{
    mirrorKey: "faq:page", sourceKind: "faq",
    title: "Frequently asked questions (site)", category: "Mirror faq", card: null,
    structured: { kind: "site-faq", faq, faqBn },
    body: [...faq.map((f) => `Q: ${f.title}\nA: ${f.text}`),
      ...faqBn.map((f) => `প্রশ্ন: ${f.title}\nউত্তর: ${f.text}`)].join("\n\n"),
  }];
}
function categoryItems(s: MirrorSettings, rows: any[]): MirrorItem[] {
  return rows.filter((r) => r && typeof r === "object" && r.isPublished !== false).map((r: any, i: number) => {
    const title = stripHtml(r.title || r.name || `Category ${i + 1}`);
    const slug = slugify(r.slug || title) || `category-${r.id ?? i}`;
    const text = stripHtml(r.description || r.tagline).slice(0, 1000);
    const textBn = stripHtml(r.descriptionBn || r.nameBn).slice(0, 1000);
    return {
      mirrorKey: `categories:${slug}`, sourceKind: "categories",
      title: `${title} — category`, category: "Mirror categories", card: null,
      structured: { kind: "category", slug },
      body: [title, text, textBn, `Website: ${s.siteBaseUrl}`].filter(Boolean).join("\n\n"),
    };
  });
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
    counts, cards,
    endpoints: Object.fromEntries(Object.entries(mirrorSourcePaths(settings))
      .filter(([, path]) => path.trim())
      .map(([kind, path]) => {
        const e = stored?.endpoints?.[kind] || {};
        const ok = e.ok === true;
        return [kind, {
          path,
          status: !settings.enabled ? "disabled" : e.at ? (ok ? "ok" : "error") : "never",
          count: Number(e.count) || counts[kind] || 0,
          lastSyncAt: e.at || null,
          error: e.error || null,
          ok, statusCode: e.status ?? e.statusCode ?? null,
          hash: e.hash || null, at: e.at || null,
          url: resolveMirrorSourceUrl(settings.publicApiBase, path),
        } as MirrorEndpointStatus];
      })),
    sourceUrls: mirrorSourceUrls(settings),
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
    const endpoints: Record<string, StoredMirrorEndpointStatus> = { ...(stored?.endpoints || {}) };
    // Each URL TYPE is its own source: own fetch, own status row, own
    // memory entries/index. Detail templates merge over their list rows.
    const sources: { kind: string; path: string; shape: MirrorSourceShape;
      detailKind?: string; detailPath?: string;
      build: (json: any, rows?: any[]) => MirrorItem[] }[] = [
      { kind: "products", path: settings.productsPath, shape: "list" as MirrorSourceShape,
        detailKind: "product-details", detailPath: settings.productDetailsPath,
        build: (j: any, rows?: any[]) => productItems(settings, rows ?? listOf(j)) },
      { kind: "services", path: settings.servicesPath, shape: "list" as MirrorSourceShape,
        detailKind: "service-details", detailPath: settings.serviceDetailsPath,
        build: (j: any, rows?: any[]) => serviceItems(settings, rows ?? listOf(j)) },
      { kind: "portfolio", path: settings.portfolioPath, shape: "list" as MirrorSourceShape, build: (j: any) => genericItems("portfolio", listOf(j), settings) },
      { kind: "testimonials", path: settings.testimonialsPath, shape: "list" as MirrorSourceShape, build: (j: any) => genericItems("testimonials", listOf(j), settings) },
      { kind: "team", path: settings.teamPath, shape: "list" as MirrorSourceShape, build: (j: any) => genericItems("team", listOf(j), settings) },
      { kind: "site-settings", path: settings.siteSettingsPath, shape: "list" as MirrorSourceShape,
        build: (j: any) => siteSettingsItems(settings, (j?.data?.values || j?.data || j?.values || {}) as Record<string, unknown>) },
      { kind: "about", path: settings.aboutPath, shape: "page" as MirrorSourceShape, build: (j: any) => pageItems("about", settings, j) },
      { kind: "terms", path: settings.termsPath, shape: "page" as MirrorSourceShape, build: (j: any) => pageItems("terms", settings, j) },
      { kind: "policies", path: settings.policiesPath, shape: "page" as MirrorSourceShape, build: (j: any) => policiesItems(settings, j) },
      { kind: "faq", path: settings.faqPath, shape: "page" as MirrorSourceShape, build: (j: any) => faqItems(settings, j) },
      { kind: "categories", path: settings.categoriesPath, shape: "list" as MirrorSourceShape, build: (j: any) => categoryItems(settings, listOf(j)) },
    ].filter((src) => src.path.trim());

    let created = 0, updated = 0, unchanged = 0, removed = 0, preserved = 0;
    const errors: string[] = [];
    let anyOk = false;
    const nowIso = new Date().toISOString();
    // Settings fingerprint: a dashboard URL/name-map change rebuilds cards
    // even when the payload itself is byte-identical.
    const fingerprint = hashOf(["mirror-cards-v4-advisor-clean", settings.publicApiBase,
      settings.siteBaseUrl, settings.packageLinkTemplate,
      settings.displayNameMapText, mirrorSourceUrls(settings)]);

    for (const src of sources) {
      const pathErr = mirrorSourcePathError(src.path, src.shape);
      if (pathErr) {
        endpoints[src.kind] = { ok: false, status: null, hash: endpoints[src.kind]?.hash || null,
          count: endpoints[src.kind]?.count || 0, error: pathErr, at: nowIso };
        errors.push(`${src.kind}: ${pathErr}`);
        continue;
      }
      const url = resolveMirrorSourceUrl(settings.publicApiBase, src.path);
      try {
        const { status, json } = await fetchMirrorJson(url, deps);
        // Detail template: fetch each published slug the LIST returned
        // (never a guessed/unpublished slug), merge detail over list row.
        // A detail failure keeps the list row and marks that type degraded.
        let rows: any[] | undefined;
        let detailPayloads: any[] = [];
        if (src.detailKind && src.detailPath?.trim()) {
          const detailErr = mirrorSourcePathError(src.detailPath, "detail");
          const template = resolveMirrorSourceUrl(settings.publicApiBase, src.detailPath);
          rows = listOf(json);
          if (detailErr) {
            endpoints[src.detailKind] = { ok: false, status: null,
              hash: endpoints[src.detailKind]?.hash || null,
              count: endpoints[src.detailKind]?.count || 0, error: detailErr, at: nowIso };
            errors.push(`${src.detailKind}: ${detailErr}`);
          } else {
            const slugs = [...new Set(rows
              .filter((row: any) => row && row.isPublished !== false)
              .map((row: any) => slugify(row.slug || row.name || row.title))
              .filter((slug: string) => /^[a-z0-9][a-z0-9-]*$/.test(slug)))].slice(0, 50);
            const bySlug = new Map<string, any>();
            const detailErrors: string[] = [];
            let detailStatus: number | null = null;
            for (const slug of slugs) {
              try {
                const got = await fetchMirrorJson(template.replaceAll("{slug}", encodeURIComponent(slug)), deps);
                detailStatus = got.status;
                const detail = got.json?.data ?? got.json;
                if (detail && typeof detail === "object" && !Array.isArray(detail)) {
                  bySlug.set(slug, detail); detailPayloads.push(detail);
                }
              } catch (e: any) {
                detailStatus = Number(e?.status) || detailStatus;
                detailErrors.push(`${slug}: ${String(e?.message || e).slice(0, 160)}`);
              }
            }
            if (bySlug.size) rows = rows.map((row: any) => {
              const detail = bySlug.get(slugify(row?.slug || row?.name || row?.title));
              if (!detail) return row;
              return { ...row, ...detail,
                packages: Array.isArray(detail.packages) && detail.packages.length ? detail.packages : row.packages,
                features: Array.isArray(detail.features) && detail.features.length ? detail.features : row.features,
                featuresBn: Array.isArray(detail.featuresBn) && detail.featuresBn.length ? detail.featuresBn : row.featuresBn };
            });
            endpoints[src.detailKind] = { ok: detailErrors.length === 0, status: detailStatus,
              hash: hashOf([template, detailPayloads]), count: bySlug.size,
              error: detailErrors.length ? detailErrors.join("; ").slice(0, 500) : null, at: nowIso };
            if (detailErrors.length) errors.push(`${src.detailKind}: ${detailErrors.join("; ").slice(0, 300)}`);
            else anyOk = true;
          }
        }
        const payloadHash = hashOf([fingerprint, src.kind, src.path, src.detailPath || "", json?.data ?? json, detailPayloads]);
        // Duplicate rows/titles from the source collapse to one memory
        // entry/card (first wins) — never duplicate cards in the payload.
        const items = [...new Map(src.build(json, rows).map((item) => [item.mirrorKey, item])).values()];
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

/* ── answering: topic detection + card selection + facts/fallback ────────
 * Correction round (live WebCraft mirror failures): a mirror/agency/
 * informative client NEVER routes to shop catalogue/flash/coupon/cart/
 * stock language. Topics now cover list (products+services), current
 * package offers, discount/waiver negotiation, domain-cost questions,
 * contact-number verification and about — with entity narrowing
 * ("elite store only"), one-time/monthly filtering, typo/Banglish
 * normalisation, deduped cards/sources and Banglish fallbacks.
 * Answers are DETERMINISTIC grounded wording (advisor fallback /
 * mirrored body verbatim): an AI rewrite fluctuated package
 * selection, order, prices and links between identical questions.
 * Facts still ride along for callers that need them. */
export interface MirrorAnswer {
  topic: string;
  cards: MirrorCard[];
  facts: string;
  fallback: string;
  snapshotServed: boolean;
  lastSuccessAt: string | null;
  /** Entity the answer is about (session context for follow-ups). */
  entity?: { slug?: string; name: string };
  /** Deduped, capped sources actually used by this answer. */
  sources: { title: string; url: string; snippet?: string }[];
  /** Money/contact/lead step: chat uses fallback verbatim, no AI rewrite. */
  deterministic?: boolean;
  /** Offer a lead/custom-quote follow-up after this answer ("yes." continues). */
  leadOffer?: { interest?: string; source: string };
}
export interface MirrorContext {
  script?: ReplyScript;
  contextEntity?: { slug?: string; name: string };
  /** Swiped product/package card: narrow this turn to that entity
   *  even when the follow-up names nothing ("dam koto?"). */
  quotedEntity?: { type?: string; slug?: string; productSlug?: string;
    name?: string; nameBn?: string; price?: number | null };
  lastTopic?: string;
  /** Recent message texts (for "is this number correct?" verification). */
  historyTexts?: string[];
}
export interface ClientRouting {
  businessType: PresetBusinessType;
  mirrorEnabled: boolean;
  /** Agency/informative/school/apartment/mirror clients are NOT shops. */
  nonShop: boolean;
}
export async function getClientRouting(clientKey: string): Promise<ClientRouting> {
  const [row, settings] = await Promise.all([
    db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null),
    getMirrorSettings(clientKey).catch(() => null),
  ]);
  const routesCfg: any = await loadConnectorRoutes(clientKey).catch(() => null);
  const businessType = effectiveBusinessType({
    businessType: row?.businessType || row?.config?.businessType,
    connectorPreset: routesCfg?.preset, name: row?.shopName,
    domain: (row?.allowedDomains || [])[0] || row?.config?.domain });
  const mirrorEnabled = settings?.enabled === true;
  // Explicit generic (owner picked Generic in the wizard — its presets
  // are services/pricing/contact) and knowledge-only clients are NOT
  // shops either. An UNSET type stays a legacy shop, unchanged.
  const explicitGeneric = businessType === "generic"
    && normaliseBusinessType(row?.businessType || row?.config?.businessType) === "generic"
    && String(row?.businessType || row?.config?.businessType || "").trim() !== "";
  const nonShop = mirrorEnabled
    || ["webcraft", "informative", "school", "apartment", "real-estate"].includes(businessType)
    || explicitGeneric
    || routesCfg?.preset === "knowledge-only";
  return { businessType, mirrorEnabled, nonShop };
}

const TOPIC_RE: [string, RegExp][] = [
  ["terms", /\b(terms of service|terms and conditions|terms)\b|শর্তাবলি|টার্মস/i],
  ["privacy", /\b(privacy policy|privacy)\b|গোপনীয়তা/i],
  ["refund", /\b(refund policy|return policy|refund|money back)\b|রিফান্ড|ফেরত নীতি/i],
  ["contact_verify", /\b(is|was) (this|that|the) (number|phone|email|address) (correct|right|valid|yours)\b|\b(correct|right) number\b|\b(is|was)\b[^.?!]{0,40}\b(correct|right|valid)\b|\+\d[\d\s-]{8,}\d[^.?!]{0,20}\b(correct|right)\b|নম্বরটি (কি )?(ঠিক|সঠিক)|নাম্বার.*ঠিক/i],
  ["domain", /\b(domain|hosting)\b[^.?!]{0,60}\b(pay|pays|paid|cost|charge|included|include|free|who|whose|price|fee)\b|\bwho pays\b[^.?!]{0,40}\b(domain|hosting)\b|ডোমেইন[^।?!]{0,40}(খরচ|টাকা|দেবে|দিবে|কার)|হোস্টিং[^।?!]{0,40}(খরচ|টাকা|দেবে)/i],
  ["discount", /\b(waiver|waver|discount|less price|price less|reduce|reduction|negotiate|bargain|cheaper|kom dam|dam kom)\b|ছাড় (দিন|দেবেন|পাব)|দাম কম|কম দামে/i],
  ["offers", /\b(what|which|any|current|running|today'?s|special) offers?\b|\boffers? (are )?(running|available|going on)\b|\b(promotion|promotions|deals?)\b|অফার (চলছে|আছে|কী|কি)|কোন অফার/i],
  ["list", /\b(show|see|list|give|find|browse|view|display)\b[^.?!]{0,40}\b(all )?(products?|services?|items?|packages?)\b|\bwhat (products?|services?|software|solutions?)( and (products?|services?))? do you (have|offer|sell|provide)\b|\b(products?|services?) (list|ache|available)\b|\bki ki (product|service)\b|কী কী (পণ্য|সেবা|প্রোডাক্ট|সার্ভিস)|কি কি (পণ্য|সেবা)|সব (পণ্য|সেবা)|পণ্য দেখান|সেবা দেখান/i],
  ["about", /\b(tell|say|talk) (me |us )?about (webcraft|your (company|business|agency|team)|you|yourselves)\b|\babout webcraft\b|\bwho (is|are) webcraft\b|\bwhat is webcraft\b|\b(webcraft|apnader (company|business)|company) somporke\b|webcraft (সম্পর্কে|কী|কি)|ওয়েবক্রাফট সম্পর্কে/i],
  ["contact", /\b(contact|phone|email|whatsapp|address|office|call you|reach you|support( number| team| contact)?|customer support|talk to (a )?(person|human|support))\b|যোগাযোগ|ফোন|ইমেইল|ঠিকানা|কল কর|সাপোর্ট/i],
  ["process", /\b(process|how (do|does) (you|it) work|implementation|how to start|get started|steps)\b|প্রক্রিয়া|কীভাবে কাজ|কিভাবে কাজ|শুরু কর/i],
  ["faq", /\b(faq|frequently asked|common questions)\b|সাধারণ প্রশ্ন/i],
  ["pricing", /\b(price|pricing|cost|package|packages|plan|plans|subscription|monthly|one[- ]time|charge|fee|dam|koto)\b|দাম|মূল্য|প্যাকেজ|খরচ|সাবস্ক্রিপশন|মাসিক|এককালীন/i],
  ["feature", /\b(feature|features|what (does|can) it (do|include)|included|capabilit)/i],
  ["feature", /ফিচার|সুবিধা|কী কী আছে|কি কি আছে/i],
  ["categories", /\b(categories|category list|what categories)\b|ক্যাটাগরি/i],
  ["service", /\b(service|services|expertise|what do you offer)\b|সেবা|সার্ভিস/i],
  ["demo", /\b(demo|live example|see it|try it)\b|ডেমো/i],
  ["product", /\b(product|products|software|solution|solutions|elite|school|apartment|chatbot|e-?commerce|store)\b|পণ্য|প্রোডাক্ট|সফটওয়্যার|স্কুল|অ্যাপার্টমেন্ট|চ্যাটবট|ই-কমার্স/i],
];
export function detectMirrorTopic(message: string): string | null {
  const m = String(message || "");
  // Identity/language questions are conversations about the
  // assistant, never a mirror topic ("tell about yourself",
  // "can you write in bemgali" must not become a product dump).
  if (isIdentityMessage(m) || extractLanguageDirective(m)?.pure) return null;
  const norm = normaliseFuzzyMessage(m);
  if (/\b(order tracking|track (my|the) order|delivery charge|courier|refund my|return my)\b|অর্ডার ট্র্যাক/i.test(norm)) return null;
  for (const [topic, re] of TOPIC_RE) if (re.test(m) || re.test(norm)) return topic;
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
  const m = normaliseFuzzyMessage(message).toLowerCase();
  // Whole-token matching for Latin words: substring matching let a
  // tagline word ("store" inside another word, "chat" anywhere)
  // pull the WRONG product into the answer and its link with it.
  // Bengali words keep substring matching (no ASCII word boundary).
  const mTokens = new Set(m.split(/[^a-z0-9\u0980-\u09FF]+/).filter(Boolean));
  const inMessage = (w: string): boolean =>
    /[\u0980-\u09FF]/.test(w) ? m.includes(w) : mTokens.has(w);
  const hayName = `${card.name} ${card.nameBn} ${card.slug.replace(/-/g, " ")}`.toLowerCase();
  const hay = `${hayName} ${card.tagline}`.toLowerCase();
  let score = 0;
  for (const word of new Set(hay.split(/[^a-z0-9\u0980-\u09FF]+/).filter((w) => w.length >= 3)))
    if (inMessage(word)) score += word.length >= 6 ? 3 : 1;
  for (const [key, words] of Object.entries(SYNONYMS))
    if (words.some((w) => inMessage(w))
      && words.some((w) => /[\u0980-\u09FF]/.test(w)
        ? hayName.includes(w)
        : hayName.split(/[^a-z0-9]+/).includes(w))) score += 6;
  // `highlighted` is a website display flag only — it must never boost
  // ranking or become the recommendation reason in chat.
  return score;
}
/** Normalised comparison key for duplicate titles/sources. */
const normKey = (v: unknown): string => stripHtml(v).toLowerCase()
  .replace(/[^a-z0-9\u0980-\u09FF]+/g, " ").trim();
/**
 * Dedupe cards in the backend payload: same id, or same title at the same
 * price/plan (duplicate source rows), collapse to one. Tagline equal to
 * the title (either language, normalised) is dropped; features dedupe
 * normalised and never repeat the title/tagline.
 */
export function sanitiseCards(cards: MirrorCard[]): MirrorCard[] {
  const seen = new Set<string>(); const out: MirrorCard[] = [];
  const seenTaglines = new Set<string>();
  for (const c of cards || []) {
    if (!c) continue;
    if (c.type === "package" && isSourceLicenceCard(c)) continue;
    const titleKey = normKey(c.name);
    // Product card once per slug; same package+plan once (monthly and
    // one-time rows of one package are different plans — both kept).
    const keys = [`id:${c.id}`, `title:${titleKey}|${c.price ?? ""}|${c.planType || ""}`,
      ...(c.type === "product" && c.slug ? [`product:${c.slug}`] : []),
      ...(c.type === "package"
        ? [`pkg:${c.productSlug || c.slug}|${titleKey}|${isSubscription(c.planType) ? "monthly" : "one-time"}`]
        : [])];
    if (keys.some((k) => seen.has(k))) continue;
    keys.forEach((k) => seen.add(k));
    const trialProven = (c.trialDays ?? 0) > 0;
    const cleanTag = cleanClaimText(c.tagline, trialProven);
    const cleanTagBn = cleanClaimText(c.taglineBn, trialProven);
    let tagline = cleanTag && normKey(cleanTag) !== titleKey && normKey(cleanTag) !== normKey(c.nameBn) ? cleanTag : "";
    let taglineBn = cleanTagBn && normKey(cleanTagBn) !== normKey(c.nameBn) && normKey(cleanTagBn) !== titleKey ? cleanTagBn : "";
    // A tagline repeated on another card (CMS copy-paste, e.g.
    // Maintenance carrying the E-commerce description) is dropped
    // from later cards instead of misleading in chat.
    if (tagline && seenTaglines.has(normKey(tagline))) tagline = "";
    if (taglineBn && seenTaglines.has(normKey(taglineBn))) taglineBn = "";
    if (tagline) seenTaglines.add(normKey(tagline));
    if (taglineBn) seenTaglines.add(normKey(taglineBn));
    const dedupeList = (list: string[] | undefined, drop: string[]): string[] => {
      const seenF = new Set(drop.map(normKey).filter(Boolean)); const kept: string[] = [];
      for (const raw of list || []) {
        const f = cleanFeatureText(raw, trialProven);
        const k = normKey(f);
        if (!k || seenF.has(k)) continue;
        seenF.add(k); kept.push(f);
      }
      return kept;
    };
    // Price labels are RECOMPUTED from the numeric price/plan on
    // every read — a stored snapshot label is never trusted (the
    // live transcript showed ৳১,১৫০০ for a ৳1,500 package; the
    // numeric price formats deterministically to ৳১,৫০০). A compare
    // price that is not above the price is not an offer: drop it.
    const price = typeof c.price === "number" && Number.isFinite(c.price) && c.price >= 0
      ? c.price : null;
    const comparePrice = typeof c.comparePrice === "number" && price !== null
      && c.comparePrice > price ? c.comparePrice : null;
    out.push({ ...c, tagline, taglineBn, price, comparePrice,
      ...priceLabels(price, c.planType),
      ctaLabel: cleanClaimText(c.ctaLabel, trialProven) || "View package",
      ctaLabelBn: cleanClaimText(c.ctaLabelBn, trialProven) || "প্যাকেজ দেখুন",
      features: dedupeList(c.features, [c.name, c.nameBn, tagline]),
      featuresBn: dedupeList(c.featuresBn, [c.nameBn, c.name, taglineBn]) });
  }
  return out;
}
/** Deterministic total order for cards: every sort in the answering
 *  path ends here, never in DB/input order (which fluctuated the
 *  package list between identical questions). Plain string compare,
 *  no locale dependence. */
export function compareCardsStable(a: MirrorCard, b: MirrorCard): number {
  const ka = [a.productSlug || a.slug || "", a.slug || "", normKey(a.name),
    String(a.planType || ""), String(a.id || "")];
  const kb = [b.productSlug || b.slug || "", b.slug || "", normKey(b.name),
    String(b.planType || ""), String(b.id || "")];
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] < kb[i]) return -1;
    if (ka[i] > kb[i]) return 1;
  }
  return (a.price ?? Number.MAX_SAFE_INTEGER) - (b.price ?? Number.MAX_SAFE_INTEGER);
}
/** Card order = text order: product card(s) once, then monthly packages,
 *  then one-time packages, then services/other; sortOrder then price
 *  inside a group. Deduped via sanitiseCards first. */
export function orderAdvisorCards(cards: MirrorCard[]): MirrorCard[] {
  const group = (c: MirrorCard): number =>
    c.type === "product" ? 0
      : c.type === "package" ? (isSubscription(c.planType) ? 1 : 2)
      : 3;
  return sanitiseCards(cards)
    .sort((a, b) => group(a) - group(b)
      // Packages read low→high inside their group (Starter→Standard→
      // Premium, Basic→Professional→Business) whatever the CMS
      // sortOrder/highlight says; products/services keep sortOrder.
      || (group(a) === 1 || group(a) === 2
        ? (a.price ?? Number.MAX_SAFE_INTEGER) - (b.price ?? Number.MAX_SAFE_INTEGER)
          || (a.sortOrder || 0) - (b.sortOrder || 0)
        : (a.sortOrder || 0) - (b.sortOrder || 0)
          || (a.price ?? Number.MAX_SAFE_INTEGER) - (b.price ?? Number.MAX_SAFE_INTEGER))
      || compareCardsStable(a, b));
}
/** Dedupe sources by normalised title OR normalised URL (trailing slash /
 *  case ignored); empty-URL memory sources dedupe by title only. */
export function dedupeSources(
  sources: { title: string; url: string; snippet?: string }[], cap = 4,
): { title: string; url: string; snippet?: string }[] {
  const seen = new Set<string>(); const out: typeof sources = [];
  for (const s of sources || []) {
    const title = String(s?.title || "").trim();
    if (!title) continue;
    const urlKey = String(s.url || "").trim().toLowerCase().replace(/\/+$/, "");
    const keys = [`title:${normKey(title)}`, ...(urlKey ? [`url:${urlKey}`] : [])];
    if (keys.some((k) => seen.has(k))) continue;
    keys.forEach((k) => seen.add(k));
    out.push({ ...s, title });
    if (out.length >= cap) break;
  }
  return out;
}
const cardFact = (c: MirrorCard): string => [
  `- [${c.type}] ${c.name} (${c.nameBn})`,
  c.priceLabel ? `price ${c.priceLabel}` : "",
  c.comparePrice && c.price !== null && c.comparePrice > c.price ? `compare ${formatTaka(c.comparePrice)} (current offer)` : "",
  c.planType ? `plan ${c.planType}` : "",
  c.tagline ? `— ${c.tagline}` : "",
  c.features.length ? `features: ${c.features.slice(0, 6).join("; ")}` : "",
  isSourceLicenceCard(c) ? "SOURCE-CODE TRUTH FLAG: terms unconfirmed — confirm with team, never pitch/recommend as standard hosted package" : "",
  `link ${c.ctaUrl}`, c.demoUrl ? `demo ${c.demoUrl}` : "",
].filter(Boolean).join(" | ");
const banglishPrice = (label: string): string => label
  .replace(/\/month/g, "/mash").replace(/one-time/g, "ekkalin");
/* ── advisor tone (correction round 3) ──────────────────────────────────
 * Mirror/product replies read like a formal advisor, never a list dump:
 * warm intro about the product and the problem it solves (grounded in
 * the mirrored tagline/features only) → packages offered, concise and
 * grouped monthly vs one-time so the same package sold both ways is
 * never read as two charges → a recommendation and one next question.
 * Prices, links and cards stay exactly as mirrored. The same shape is
 * instructed to the AI in `guard` below; this builder is the grounded
 * fallback when no AI composes (and the guard target in chat.service). */
const BN_SCRIPT_RE = /[\u0980-\u09FF]{4,}/;
const cardName = (c: MirrorCard, script: ReplyScript): string =>
  script === "bn" ? c.nameBn : c.name;
/** Price text is always recomputed from the numeric price — never a
 *  stored/AI label (BN 1500 is ৳১,৫০০/মাস, never ৳১,১৫০০). */
const cardPrice = (c: MirrorCard, script: ReplyScript): string => {
  if (c.price === null || c.price === undefined) return "";
  const labels = priceLabels(c.price, c.planType);
  return script === "bn" ? labels.priceLabelBn
    : script === "banglish" ? banglishPrice(labels.priceLabel) : labels.priceLabel;
};
/** Tagline only when it is actually written in the reply script — a
 *  mirrored EN tagline must not leak into a Bangla-script reply (or
 *  vice versa); the intro then leans on the name/features instead. */
const cardTagline = (c: MirrorCard, script: ReplyScript): string => {
  const raw = cleanClaimText(script === "bn" ? c.taglineBn : c.tagline, (c.trialDays ?? 0) > 0);
  if (!raw || normKey(raw) === normKey(cardName(c, script))) return "";
  if (script === "bn" ? !BN_SCRIPT_RE.test(raw) : BN_SCRIPT_RE.test(raw)) return "";
  return raw.replace(/[.\s]+$/, "");
};
const cardFeatures = (c: MirrorCard, script: ReplyScript, cap: number): string[] => {
  const trialProven = (c.trialDays ?? 0) > 0;
  const list = (script === "bn" && c.featuresBn.some((f) => BN_SCRIPT_RE.test(f))
    ? c.featuresBn.filter((f) => BN_SCRIPT_RE.test(f)) : c.features)
    .map((f) => cleanFeatureText(f, trialProven)).filter(Boolean);
  return [...new Set(list)].slice(0, cap);
};
const sentence = (s: string): string => (s ? `${s.replace(/[.\s।]+$/, "")}.` : "");
/** Customer signals that may move the suggestion off the lowest monthly
 *  package. Nothing here reads `highlighted`. */
export function advisorSignals(
  message?: string, opts: { oneTime?: boolean; monthly?: boolean } = {},
): { oneTime: boolean; monthly: boolean; scale: boolean } {
  const m = normaliseFuzzyMessage(String(message || "")).toLowerCase();
  const oneTime = opts.oneTime === true
    || /\bone[- ]time\b|\bpay once\b|\blifetime\b|\bownership\b|ekkalin|এককালীন|একবারে (দিয়ে|টাকা)/i.test(m);
  const monthly = !oneTime && (opts.monthly === true
    || /\bmonthly\b|\bper month\b|masik|মাসিক|প্রতি মাসে/i.test(m));
  const bigCount = m.match(/\b(\d{3,})\s*\+?\s*(products?|items?|students?|vendors?|orders?)\b/);
  const scale = /\bunlimited\b|\benterprise\b|\bwholesale\b|\b(big|large|huge)\b[^.?!]{0,30}\b(business|shop|store|company)\b|\b(many|lots of|thousands of)\b[^.?!]{0,30}\b(products?|items?|vendors?|branches|shops?)\b|\bmultiple\b[^.?!]{0,30}\b(branches|shops?|stores?|vendors?|outlets?)\b|onek (product|ponno)|boro (bebsha|business|dokaan|dokan)|আনলিমিটেড|সীমাহীন|অনেক (পণ্য|প্রোডাক্ট)|বড় (ব্যবসা|দোকান)|একাধিক (শাখা|দোকান|ভেন্ডর)/i.test(m)
    || (bigCount ? Number(bigCount[1]) >= 300 : false);
  return { oneTime, monthly, scale };
}

/** Replanned package terms (owner final, 2 Jan 2027) — stated with
 *  every package summary so promo/hosting/renewal terms are never
 *  left to AI invention. Yearly managed-hosting renewal (year 2+)
 *  is per project; an unknown product gets NO invented rate. */
export function yearlyRenewalFor(c: MirrorCard): number | null {
  const slug = `${c.productSlug || c.slug || ""} ${c.name || ""}`.toLowerCase();
  if (/chatbot/.test(slug)) return 1000;
  if (/apartment/.test(slug)) return 5000;
  if (/elite|e-?commerce|school/.test(slug))
    return /pro|shine/.test(slug) ? 6500 : 5500;
  return null;
}
export function packageTermsNote(script: ReplyScript, packages: MirrorCard[]): string {
  const monthly = packages.some((c) => isSubscription(c.planType));
  const oneTime = packages.filter((c) => !isSubscription(c.planType));
  const lines: string[] = [];
  if (monthly) lines.push(txt3(script,
    "Monthly prices shown are promotional: the promo rate holds for the first 6 months, then the regular price applies. Subscription includes hosting, a free subdomain, backups, security updates and support; a custom domain's renewal cost is yours.",
    "দেখানো মাসিক মূল্য প্রোমোশনাল: প্রোমো রেট প্রথম ৬ মাস থাকবে, এরপর সাধারণ মূল্য প্রযোজ্য হবে। সাবস্ক্রিপশনে হোস্টিং, ফ্রি সাবডোমেইন, ব্যাকআপ, সিকিউরিটি আপডেট ও সাপোর্ট অন্তর্ভুক্ত; কাস্টম ডোমেইনের রিনিউয়াল খরচ আপনার।",
    "Dekhano masik dam promotional: promo rate prothom 6 mash thakbe, erpor regular dam projyo hobe. Subscription-e hosting, free subdomain, backup, security update o support antorbhukto; custom domain-er renewal khoroch apnar."));
  if (oneTime.length) {
    const rates = [...new Set(oneTime.map(yearlyRenewalFor).filter((r): r is number => r !== null))];
    const rateText = rates.length
      ? txt3(script, `from the second year, managed-hosting renewal is ${rates.map((r) => `${formatTaka(r)}/year`).join(" / ")}`,
          `দ্বিতীয় বছর থেকে ম্যানেজড হোস্টিং রিনিউয়াল ${rates.map((r) => `${formatTaka(r, true)}/বছর`).join(" / ")}`,
          `ditiyo bochor theke managed-hosting renewal ${rates.map((r) => `${formatTaka(r)}/year`).join(" / ")}`)
      : txt3(script, "from the second year, an annual managed-hosting renewal applies",
          "দ্বিতীয় বছর থেকে বার্ষিক ম্যানেজড হোস্টিং রিনিউয়াল প্রযোজ্য হবে",
          "ditiyo bochor theke barshik managed-hosting renewal projyo hobe");
    lines.push(txt3(script,
      `One-time prices shown are promotional and valid for 1 year, with features and terms unchanged in that period. No monthly platform fee; use your own hosting or WebCraft-managed hosting — the first year of hosting, updates, backups and support is included, and ${rateText} (rates may change with hosting costs; you will be notified before renewal). Your domain and business data remain yours and exportable. Source code is not included in any package.`,
      `দেখানো এককালীন মূল্য প্রোমোশনাল এবং ১ বছর পর্যন্ত প্রযোজ্য, এই সময়ে ফিচার ও শর্ত অপরিবর্তিত থাকবে। মাসিক প্ল্যাটফর্ম ফি নেই; নিজের হোস্টিং বা WebCraft-ম্যানেজড হোস্টিং ব্যবহার করতে পারবেন — প্রথম বছরের হোস্টিং, আপডেট, ব্যাকআপ ও সাপোর্ট অন্তর্ভুক্ত, এবং ${rateText} (হোস্টিং খরচ অনুযায়ী রেট বদলাতে পারে; রিনিউয়ালের আগে জানানো হবে)। আপনার ডোমেইন ও ব্যবসার ডেটা আপনারই থাকবে এবং এক্সপোর্ট করা যাবে। কোনো প্যাকেজেই সোর্স কোড অন্তর্ভুক্ত নয়।`,
      `Dekhano ekkalin dam promotional ebong 1 bochor porjonto projyo, ei somoye feature o shorto oporibortito thakbe. Masik platform fee nei; nijer hosting ba WebCraft-managed hosting bebohar korte parben — prothom bochorer hosting, update, backup o support antorbhukto, ebong ${rateText} (hosting khoroch onujayi rate bodlate pare; renewal-er age janano hobe). Apnar domain o bebshar data apnari thakbe ebong export kora jabe. Kono package-ei source code antorbhukto noy.`));
  }
  return lines.join("\n");
}

export function advisorFallback(opts: {
  topic: string; script: ReplyScript; cards: MirrorCard[];
  entityCard?: MirrorCard; entityName?: string; message?: string;
  oneTime?: boolean; monthly?: boolean;
}): string {
  const { topic, script } = opts;
  // Text and cards share one deduped, ordered set (product once →
  // monthly → one-time), so the two can never disagree.
  const cards = orderAdvisorCards(opts.cards);
  const entityCard = (opts.entityCard
      ? cards.find((c) => c.id === opts.entityCard?.id) || sanitiseCards([opts.entityCard])[0]
      : undefined)
    || cards.find((c) => c.type === "product" && opts.entityName
      && normKey(c.name) === normKey(opts.entityName));
  const entityName = entityCard ? cardName(entityCard, script) : opts.entityName;
  const packages = cards.filter((c) => c.type === "package");
  // The entity product itself is introduced in the intro, not re-listed.
  const offerings = cards.filter((c) => c.type !== "package" && c.id !== entityCard?.id);
  /* Link/reference discipline: a packages/demo link may only point at
   * the entity product (or, with no entity, at the single product the
   * packages belong to). A mixed list never borrows another
   * product's link — that read as a wrong-product reference. */
  const pkgSlugs = [...new Set(packages.map((c) => c.productSlug || c.slug).filter(Boolean))];
  const linkSlug = entityCard?.slug
    || (pkgSlugs.length === 1 ? pkgSlugs[0] : undefined);
  /* Multi-product package list: qualify each package with its product
   * ("Elite Store — Starter") so identical package names from
   * different products can never be confused. Single-product lists
   * keep the short name (the intro already names the product). */
  const productNameFor = (slug: string): string => {
    const pc = cards.find((c) => c.type === "product" && c.slug === slug);
    return pc ? cardName(pc, script)
      : slug.replace(/-/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
  };
  const qualifiedName = (c: MirrorCard): string => {
    const name = cardName(c, script);
    if (pkgSlugs.length <= 1) return name;
    const product = productNameFor(c.productSlug || c.slug);
    return normKey(name).startsWith(normKey(product)) ? name : `${product} — ${name}`;
  };
  /* See-packages links: entity/single-product = that one link;
   * a genuine multi-product list = one LABELLED link per product,
   * so every link's reference is explicit and correct. */
  const pkgLinks: string[] = linkSlug
    ? [...new Set(packages
        .filter((c) => (c.productSlug || c.slug) === linkSlug)
        .map((c) => c.ctaUrl).filter(Boolean))].slice(0, 1)
    : pkgSlugs.map((slug) => {
        const url = packages.find((c) => (c.productSlug || c.slug) === slug)?.ctaUrl;
        return url ? `${productNameFor(slug)}: ${url}` : "";
      }).filter(Boolean);
  const greeted = /^\s*(hi|hello|hey|assalamu|salam|হাই|হ্যালো|আসসালামু)/i
    .test(String(opts.message || ""));
  const greet = greeted
    ? txt3(script, "Hello! ", "আসসালামু আলাইকুম! ", "Assalamu alaikum! ") : "";

  /* 1 — warm intro: what it is / the problem it solves, from mirrored
   *     tagline + features only (never invented capability). */
  let intro: string;
  if (entityName) {
    const tag = entityCard ? cardTagline(entityCard, script) : "";
    const feats = entityCard ? cardFeatures(entityCard, script, 3) : [];
    const featText = feats.length
      ? txt3(script,
          `It brings together ${feats.join(", ")} in one place, so the day-to-day work stays organised instead of scattered.`,
          `এতে ${feats.join(", ")} এক জায়গায় পাওয়া যায়, ফলে প্রতিদিনের কাজ ছড়িয়ে না থেকে গোছানো থাকে।`,
          `Ete ${feats.join(", ")} ek jaygay pawa jay, tai protidiner kaj chhoriye na theke gochano thake.`)
      : "";
    intro = txt3(script,
      `${greet}Glad you asked about ${entityName}. ${tag ? `${sentence(tag)} ` : ""}${featText}`.trim(),
      `${greet}${entityName} সম্পর্কে জানতে চাওয়ার জন্য ধন্যবাদ। ${tag ? `${tag}। ` : ""}${featText}`.trim(),
      `${greet}${entityName} somporke jante chawar jonno dhonnobad. ${tag ? `${sentence(tag)} ` : ""}${featText}`.trim());
  } else if (topic === "offers") {
    intro = txt3(script,
      `${greet}Happy to share the current package offers and prices with you.`,
      `${greet}বর্তমান প্যাকেজ অফার ও মূল্য জানাতে পেরে খুশি হচ্ছি।`,
      `${greet}Bortoman package offer o dam janate pere khushi hochhi.`);
  } else if (topic === "discount") {
    intro = txt3(script,
      `${greet}I understand — the prices I can offer are the current published ones below; I can't add an extra waiver/discount beyond them.`,
      `${greet}বুঝতে পেরেছি — আমি বর্তমান প্রকাশিত মূল্যই দিতে পারি; এর বাইরে অতিরিক্ত ছাড়/ওয়েভার দেওয়ার সুযোগ আমার নেই।`,
      `${greet}Bujhte perechi — ami bortoman prokashito dam-i dite pari; er baire otirikto chhar/waiver dewar sujog amar nei.`);
  } else if (topic === "pricing") {
    intro = txt3(script,
      opts.oneTime
        ? `${greet}Of course — let me walk you through the one-time packages and what each one costs.`
        : opts.monthly
          ? `${greet}Of course — let me walk you through the monthly packages and what each one costs.`
          : `${greet}Of course — let me walk you through the packages we offer and what each one costs.`,
      opts.oneTime
        ? `${greet}অবশ্যই — এককালীন প্যাকেজগুলো ও সেগুলোর মূল্য জানিয়ে দিচ্ছি।`
        : opts.monthly
          ? `${greet}অবশ্যই — মাসিক প্যাকেজগুলো ও সেগুলোর মূল্য জানিয়ে দিচ্ছি।`
          : `${greet}অবশ্যই — আমাদের প্যাকেজগুলো ও সেগুলোর মূল্য জানিয়ে দিচ্ছি।`,
      opts.oneTime
        ? `${greet}Obosshoi — ekkalin package gulo o segulor dam janiye dichhi.`
        : opts.monthly
          ? `${greet}Obosshoi — masik package gulo o segulor dam janiye dichhi.`
          : `${greet}Obosshoi — amader package gulo o segulor dam janiye dichhi.`);
  } else if (topic === "service") {
    intro = txt3(script,
      `${greet}We would be glad to help. These are the services we offer:`,
      `${greet}আমরা সাহায্য করতে পেরে খুশি হব। আমাদের সেবাসমূহ হলো:`,
      `${greet}Amra sahajjo korte pere khushi hobo. Amader sebasomuho holo:`);
  } else {
    intro = txt3(script,
      `${greet}Happy to introduce what we offer. Each of these is built for a specific kind of business, so you can pick the one that fits yours:`,
      `${greet}আমাদের পণ্য ও সেবার সঙ্গে পরিচয় করিয়ে দিতে পেরে খুশি হচ্ছি। প্রতিটিই নির্দিষ্ট ধরনের ব্যবসার জন্য তৈরি, তাই আপনার ব্যবসার সঙ্গে মেলে এমনটিই বেছে নিতে পারবেন:`,
      `${greet}Amader ponno o sebar sathe porichoy koriye dite pere khushi hochhi. Protiti-i nirdishto dhoroner bebshar jonno toiri, tai apnar bebshar sathe mele emontai bechhe nite parben:`);
  }

  /* 2 — packages SUMMARY in text only (owner addition): name + price,
   *     grouped monthly vs one-time, no package cards beside it and no
   *     feature dump (features only when features were asked). The
   *     packages-page link is stated once in the closing. */
  const parts: string[] = [intro];
  if (packages.length) {
    const monthlyPkgs = packages.filter((c) => isSubscription(c.planType));
    const oneTimePkgs = packages.filter((c) => !isSubscription(c.planType));
    const bothWays = monthlyPkgs.some((m) => oneTimePkgs.some((o) =>
      normKey(o.name) === normKey(m.name) || normKey(o.nameBn) === normKey(m.nameBn)));
    const line = (c: MirrorCard): string => {
      const price = cardPrice(c, script);
      const compare = c.comparePrice && c.price !== null && c.comparePrice > c.price
        ? txt3(script, ` (regular ${formatTaka(c.comparePrice)})`,
            ` (সাধারণ ${formatTaka(c.comparePrice, true)})`,
            ` (regular ${formatTaka(c.comparePrice)})`) : "";
      const feats = topic === "feature" ? cardFeatures(c, script, 2) : [];
      return `• ${qualifiedName(c)}${price ? ` — ${price}${compare}` : ""}`
        + (feats.length ? `\n  ${feats.join(", ")}` : "");
    };
    const group = (heading: string, list: MirrorCard[]): string =>
      list.length ? [heading, ...list.map(line)].join("\n") : "";
    if (monthlyPkgs.length && oneTimePkgs.length) {
      parts.push(group(txt3(script, "Monthly packages:", "মাসিক প্যাকেজ:", "Masik package:"), monthlyPkgs));
      parts.push(group(txt3(script, "One-time packages:", "এককালীন প্যাকেজ:", "Ekkalin package:"), oneTimePkgs));
      if (bothWays) parts.push(txt3(script,
        "Same package in both lists = two ways to pay for it — monthly or one-time, never both.",
        "একই প্যাকেজ দুই তালিকায় থাকলে তা একই প্যাকেজের দুটি পরিশোধের উপায় — মাসিক অথবা এককালীন, দুটোই নয়।",
        "Eki package dui talikay thakle ta eki package-er duti porishodher upay — masik othoba ekkalin, dutoi noy."));
    } else {
      parts.push(group(
        txt3(script, "Packages offered:", "প্যাকেজসমূহ:", "Package gulo:"),
        packages));
    }
    const terms = packageTermsNote(script, packages);
    if (terms) parts.push(terms);
  } else if (offerings.length) {
    parts.push(offerings.map((c) => {
      const tag = cardTagline(c, script);
      const price = cardPrice(c, script);
      return `• ${cardName(c, script)}${tag ? ` — ${tag}` : ""}`
        + (price && topic === "pricing" ? ` (${price})` : "")
        + (c.ctaUrl ? `\n  ${c.ctaUrl}` : "");
    }).join("\n"));
  }

  /* 3 — recommendation + one next question (demo link kept when the
   *     mirrored data carries one). */
  const demoUrl = entityCard?.demoUrl
    || (linkSlug ? packages.find((c) => (c.productSlug || c.slug) === linkSlug && c.demoUrl)?.demoUrl : null)
    || null;
  let closing: string;
  if (topic === "discount") {
    const see = pkgLinks.length ? txt3(script, ` See packages: ${pkgLinks.join(", ")}.`,
      ` প্যাকেজ দেখুন: ${pkgLinks.join(", ")}।`, ` Package dekhun: ${pkgLinks.join(", ")}.`) : "";
    closing = txt3(script,
      `For a custom quote${entityName ? ` on ${entityName}` : ""}, leave your name and phone number (or email) and the team will check what is possible.${see}`,
      `${entityName ? `${entityName}-এর জন্য ` : ""}কাস্টম কোট চাইলে আপনার নাম ও ফোন নম্বর (অথবা ইমেইল) দিন, টিম দেখে জানাবে কী সম্ভব।${see}`,
      `${entityName ? `${entityName}-er jonno ` : ""}Custom quote chaile apnar naam o phone number (othoba email) din, team dekhe janabe ki sombhob.${see}`);
  } else if (packages.length) {
    /* Recommendation (transcript round): `highlighted` is a website
     * display flag, NEVER a reason to push a package (it pushed the
     * one-time Professional ৳40,000). Default = lowest sensible monthly
     * (Starter); a bigger/one-time pick needs the customer's own
     * one-time or scale signal. Then ask needs + payment preference. */
    const sig = advisorSignals(opts.message, opts);
    const byPrice = (list: MirrorCard[]) => [...list]
      .sort((a, b) => (a.price ?? Number.MAX_SAFE_INTEGER) - (b.price ?? Number.MAX_SAFE_INTEGER)
        || a.sortOrder - b.sortOrder || compareCardsStable(a, b));
    const monthlyPkgs = byPrice(packages.filter((c) => isSubscription(c.planType) && !isSourceLicenceCard(c)));
    const oneTimePkgs = byPrice(packages.filter((c) => !isSubscription(c.planType) && !isSourceLicenceCard(c)));
    const scalePick = (list: MirrorCard[]): MirrorCard | undefined =>
      list.find((c) => /unlimited|সীমাহীন|আনলিমিটেড/i.test([...c.features, ...c.featuresBn].join(" ")))
      || [...list].sort((a, b) => b.features.length - a.features.length
        || (b.price ?? 0) - (a.price ?? 0) || compareCardsStable(a, b))[0];
    const pick = sig.oneTime
      ? (sig.scale ? scalePick(oneTimePkgs) : oneTimePkgs[0]) || monthlyPkgs[0] || packages[0]
      : sig.scale
        ? scalePick(monthlyPkgs) || monthlyPkgs[0] || oneTimePkgs[0] || packages[0]
        : monthlyPkgs[0] || oneTimePkgs[0] || packages[0];
    const pickPrice = cardPrice(pick, script);
    const why = sig.scale
      ? txt3(script, "it fits the larger scale you mentioned",
          "আপনার বলা বড় পরিসরের সঙ্গে এটি মেলে", "apnar bola boro porishorer sathe eti mele")
      : isSubscription(pick.planType)
        ? txt3(script, "it is the lowest monthly way to begin, and you can move up later as your needs grow",
            "মাসিকভাবে শুরু করার সবচেয়ে কম খরচের উপায় এটি, আর প্রয়োজন বাড়লে পরে বড় প্যাকেজে যেতে পারবেন",
            "masikbhabe shuru korar sobcheye kom khoroch-er upay eti, ar proyojon barle pore boro package-e jete parben")
        : txt3(script, "it is the lowest one-time way to begin",
            "এককালীনভাবে শুরু করার সবচেয়ে কম খরচের উপায় এটি",
            "ekkalinbhabe shuru korar sobcheye kom khoroch-er upay eti");
    const prefKnown = sig.oneTime || sig.monthly;
    const question = prefKnown
      ? txt3(script,
          "To find your best pick, tell me: what will you sell, and roughly how many products?",
          "আপনার জন্য সেরা প্যাকেজটি খুঁজে দিতে বলুন: কী বিক্রি করবেন, আর আনুমানিক কতগুলো পণ্য থাকবে?",
          "Apnar jonno sera package-ti khuje dite bolun: ki bikri korben, ar anumanik kotogulo ponno thakbe?")
      : txt3(script,
          "To find your best pick, tell me: what will you sell and roughly how many products — and would you prefer monthly, or one-time/installation?",
          "আপনার জন্য সেরা প্যাকেজটি খুঁজে দিতে বলুন: কী বিক্রি করবেন ও আনুমানিক কতগুলো পণ্য থাকবে — আর মাসিক, নাকি এককালীন/ইনস্টলেশন পছন্দ করবেন?",
          "Apnar jonno sera package-ti khuje dite bolun: ki bikri korben o anumanik kotogulo ponno thakbe — ar masik, naki ekkalin/installation pochondo korben?");
    // Conclude: see packages (link once) + find best pick (question).
    const seePackages = pkgLinks.length
      ? txt3(script, `See packages: ${pkgLinks.join(", ")}.`,
          `প্যাকেজ দেখুন: ${pkgLinks.join(", ")}।`,
          `Package dekhun: ${pkgLinks.join(", ")}.`) : "";
    closing = txt3(script,
      `My suggestion: start with ${qualifiedName(pick)}${pickPrice ? ` at ${pickPrice}` : ""} — ${why}.${demoUrl ? ` Demo: ${demoUrl}` : ""} ${seePackages} ${question}`.replace(/\s+/g, " ").trim(),
      `আমার পরামর্শ: ${qualifiedName(pick)} দিয়ে শুরু করুন${pickPrice ? ` (${pickPrice})` : ""} — ${why}।${demoUrl ? ` ডেমো: ${demoUrl}` : ""} ${seePackages} ${question}`.replace(/\s+/g, " ").trim(),
      `Amar poramorsho: ${qualifiedName(pick)} diye shuru korun${pickPrice ? ` (${pickPrice})` : ""} — ${why}.${demoUrl ? ` Demo: ${demoUrl}` : ""} ${seePackages} ${question}`.replace(/\s+/g, " ").trim());
  } else {
    closing = txt3(script,
      "Which of these would you like to know more about? Tell me a little about your business and I will point you to the right one.",
      "কোনটি সম্পর্কে আরও জানতে চান? আপনার ব্যবসা সম্পর্কে একটু বললে আমি সঠিকটিই সাজেস্ট করতে পারব।",
      "Konti somporke aro jante chan? Apnar bebsha somporke ektu bolle ami sothiktai suggest korte parbo.");
  }
  parts.push(closing);
  return parts.filter(Boolean).join("\n\n");
}
const normPhone = (s: string): string => {
  let d = String(s || "").replace(/\D/g, "");
  if (d.startsWith("880")) d = `0${d.slice(3)}`;
  return d;
};

export async function mirrorAnswerFor(
  clientKey: string, message: string, lang: "bn" | "en", ctx: MirrorContext = {},
): Promise<MirrorAnswer | null> {
  const script: ReplyScript = ctx.script || lang;
  const norm = normaliseFuzzyMessage(message);
  // Follow-ups resolve against session context: "tell me more about this",
  // "i was saying about elite store only" (entity named, topic carried).
  const followMore = /\b(tell|say|give) (me )?more\b|\bmore about (this|it|that)\b|আরো (বলুন|জানতে)/i.test(norm);
  const onlyNarrow = /\bonly\b|শুধু/i.test(norm) && /\b(saying|talking|mean|meant|about)\b/i.test(norm);
  let topic = detectMirrorTopic(message);
  if (followMore && ctx.contextEntity) topic = topic && topic !== "product" ? topic : "product";
  if (onlyNarrow && !topic) topic = ctx.lastTopic || "pricing";
  if (!topic && ctx.contextEntity
      && /\b(this|it|that|eta|seta)\b|এটা|এটি/i.test(norm)
      && /\b(price|pricing|cost|dam|koto|details?|feature|offer|discount|waiver)\b|দাম|মূল্য/i.test(norm))
    topic = /\b(offer|discount|waiver)\b/i.test(norm) ? "offers" : "pricing";
  if (!topic && ctx.quotedEntity?.name
      && /\b(price|pricing|cost|dam|koto|details?|feature|offer|discount|waiver|more)\b|দাম|মূল্য|বিস্তারিত/i.test(norm))
    topic = /\b(offer|discount|waiver)\b/i.test(norm) ? "offers" : "pricing";
  if (!topic) return null;

  const [settings, routing] = await Promise.all([
    getMirrorSettings(clientKey), getClientRouting(clientKey).catch(() => null),
  ]);
  // School/apartment bots NEVER serve the mirror (WebCraft products/
  // packages) — even if mirror was enabled or a snapshot exists for
  // them by misconfiguration. Their answers come from their own
  // memory / unified bot route only.
  if (routing && ["school", "apartment"].includes(routing.businessType)) return null;
  // An existing snapshot for a webcraft/informative client is served even
  // if the sync toggle was left off — answering must not fall to the shop.
  const serveSnapshot = settings.enabled
    || (routing && ["webcraft", "informative"].includes(routing.businessType));
  if (!serveSnapshot) return null;
  const [entries, status] = await Promise.all([mirrorEntries(clientKey), getMirrorStatus(clientKey)]);
  if (!entries.length) return null; // no snapshot yet -> master fallback
  const bn = script === "bn";
  const cardsAll = sanitiseCards(entries
    .filter((e) => e.status === "published" && e.metadata?.card)
    .map((e) => e.metadata.card as MirrorCard));
  const scored = cardsAll.map((c) => ({ c, score: cardScore(c, message) }))
    .sort((a, b) => b.score - a.score || a.c.sortOrder - b.c.sortOrder
      || compareCardsStable(a.c, b.c));
  // Matched product slugs, ranked deterministically (best card score,
  // then the product card's own score/sortOrder, then slug) — never
  // DB order, which flipped the entity/link between repeats.
  const slugRank = new Map<string, { best: number; product: number; sortOrder: number }>();
  for (const x of scored) {
    if (x.score < 6) continue;
    const slug = x.c.productSlug || x.c.slug;
    const cur = slugRank.get(slug) || { best: 0, product: 0, sortOrder: Number.MAX_SAFE_INTEGER };
    cur.best = Math.max(cur.best, x.score);
    if (x.c.type === "product") {
      cur.product = Math.max(cur.product, x.score);
      cur.sortOrder = Math.min(cur.sortOrder, x.c.sortOrder || 0);
    }
    slugRank.set(slug, cur);
  }
  const rankedSlugs = [...slugRank.entries()]
    .sort((a, b) => b[1].best - a[1].best || b[1].product - a[1].product
      || a[1].sortOrder - b[1].sortOrder || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([slug]) => slug);
  const matchedProducts = new Set(rankedSlugs);
  // Context entity narrows follow-ups that name no entity themselves.
  const namedEntity = matchedProducts.size > 0;
  // Swiped card wins over text scoring: exactly that package line,
  // or that product's packages.
  if (ctx.quotedEntity?.slug || ctx.quotedEntity?.productSlug) {
    matchedProducts.clear();
    matchedProducts.add(ctx.quotedEntity.slug || ctx.quotedEntity.productSlug as string);
  }
  // A generic package/price follow-up ("packages?", "dam koto?")
  // after an entity was discussed stays on THAT entity — otherwise
  // the same sequence alternated between one product's full list
  // and a cross-product spread. An explicit all/list/compare ask
  // still widens.
  const genericFollowUp = ["pricing", "feature", "demo", "offers", "discount"].includes(topic)
    && !/\b(all|every|compare|comparison|list)\b|সব|তুলনা/i.test(norm);
  if (!namedEntity && ctx.contextEntity?.slug && (followMore || onlyNarrow
      || genericFollowUp || /\b(this|it|that)\b|এটা/i.test(norm)))
    matchedProducts.add(ctx.contextEntity.slug);
  const inEntity = (c: MirrorCard) => !matchedProducts.size
    || matchedProducts.has(c.productSlug || c.slug);
  const entitySlug = ctx.quotedEntity?.productSlug || ctx.quotedEntity?.slug
    || rankedSlugs[0]
    || (matchedProducts.size ? [...matchedProducts][0] : undefined);
  const entityCard = (entitySlug
      ? cardsAll.find((c) => c.type === "product" && c.slug === entitySlug)
      : undefined)
    || (ctx.contextEntity ? cardsAll.find((c) => c.slug === ctx.contextEntity?.slug) : undefined);
  const entity = entitySlug && matchedProducts.size
    ? { slug: entitySlug, name: entityCard?.name || ctx.contextEntity?.name || entitySlug }
    : undefined;
  const oneTime = /\bone[- ]time\b|এককালীন|ekkalin/i.test(norm);
  const monthly = /\bmonthly\b|মাসিক|masik/i.test(norm) && !oneTime;
  const planFilter = (c: MirrorCard) => oneTime ? !isSubscription(c.planType)
    : monthly ? isSubscription(c.planType) : true;
  const bySort = (a: MirrorCard, b: MirrorCard) => a.sortOrder - b.sortOrder || compareCardsStable(a, b);
  const packages = () => scored.filter((x) => x.c.type === "package" && inEntity(x.c) && planFilter(x.c)).map((x) => x.c);
  const offerPackages = () => {
    const pkgs = packages();
    const discounted = pkgs.filter((c) => c.comparePrice && c.price !== null && c.comparePrice > c.price);
    const rest = pkgs.filter((c) => !discounted.includes(c))
      .sort((a, b) => (a.price ?? 1e12) - (b.price ?? 1e12) || compareCardsStable(a, b));
    return [...discounted, ...rest];
  };

  let cards: MirrorCard[] = [];
  if (topic === "list") {
    const products = scored.filter((x) => x.c.type === "product" && inEntity(x.c)).map((x) => x.c).sort(bySort);
    // Service cards join the list only when services were actually asked
    // for ("products and services", সেবা, seba) — "show me products" is
    // the product list (existing card contract).
    const wantsServices = /\b(services?|seba|sebha)\b|সেবা|সার্ভিস/i.test(norm) || /সেবা|সার্ভিস/.test(message);
    const services = wantsServices
      ? scored.filter((x) => x.c.type === "service").map((x) => x.c).sort(bySort) : [];
    // Products AND services, reserving room for services when both exist.
    const reserve = services.length && settings.maxCards >= 4 ? Math.min(2, services.length) : 0;
    cards = [...products.slice(0, Math.max(1, settings.maxCards - reserve)),
      ...services.slice(0, reserve || Math.max(0, settings.maxCards - products.length))];
    if (matchedProducts.size) cards = products; // narrowed list = that entity
  } else if (topic === "offers" || topic === "discount") {
    cards = offerPackages();
  } else if (topic === "pricing" || topic === "feature" || topic === "demo") {
    cards = packages();
    if (!matchedProducts.size && topic === "pricing") {
      if (oneTime || monthly) cards = [...cards].sort((a, b) => (a.price ?? 1e12) - (b.price ?? 1e12) || compareCardsStable(a, b));
      else {
        const seen = new Set<string>(); const spread: MirrorCard[] = [];
        for (const c of [...cards].sort((a, b) => (a.price ?? 1e12) - (b.price ?? 1e12) || compareCardsStable(a, b))) {
          const key = `${c.productSlug}|${c.planType}`;
          if (seen.has(key)) continue;
          seen.add(key); spread.push(c);
        }
        cards = spread;
      }
    }
  } else if (topic === "service") {
    cards = scored.filter((x) => x.c.type === "service").map((x) => x.c).sort(bySort);
    if (!cards.length) cards = scored.filter((x) => x.c.type === "product").map((x) => x.c).sort(bySort);
  } else if (topic === "product" || topic === "about") {
    const products = scored.filter((x) => x.c.type === "product" && inEntity(x.c)).map((x) => x.c).sort(bySort);
    if (topic === "product" && matchedProducts.size)
      cards = [...products, ...packages().sort(bySort)]; // entity + its packages
    else cards = products;
  }
  // Dedupe + order (product once → monthly → one-time). Package answers
  // summarise packages in TEXT only (no package cards in the payload),
  // so the summary set keeps every package (sanity cap 12); card-list
  // topics keep the maxCards limit.
  const packageAnswer = ["pricing", "feature", "demo", "offers", "discount"].includes(topic)
    || (topic === "product" && matchedProducts.size > 0);
  cards = orderAdvisorCards(cards)
    .slice(0, packageAnswer ? 12 : settings.maxCards);
  // Sources reference exactly the cards/entity the answer shows —
  // never a package title from another product riding on its link.
  const cardSources = (list: MirrorCard[] = cards) => dedupeSources(list.map((c) => ({
    title: bn ? c.nameBn : c.name, url: c.ctaUrl,
    snippet: cardPrice(c, script) || undefined })), 4);
  const base = { topic, entity, snapshotServed: status.snapshotServed, lastSuccessAt: status.lastSuccessAt };
  const siteEntry = (kind: string) => entries.find((e) => e.metadata?.structured?.kind === kind);
  const guard = "This is a software/agency client, NOT a shop: never mention a shop catalogue, flash sale, coupon, cart, stock, delivery or checkout. Quote prices exactly from the data."
    + " ADVISOR FORMAT (formal, warm, like a good consultant): (1) open warmly — if the customer greeted you, greet back briefly — and introduce the product/service and the problem it solves, using ONLY the tagline/features in the data; (2) then a packages SUMMARY in text only (NO package cards are shown with your message, at most one product card): name + exact price per package, grouped under Monthly packages / One-time packages when both exist, no feature dump — where the same package appears in both, say plainly these are two ways to pay for the same package and the customer never pays both; never repeat feature group prefixes (\"Storefront & Shopping:\", \"Catalog:\", \"Chatbot:\"); (3) conclude with \"See packages: <packages-page link>\" stated once, a short recommendation, and ONE question to find their best pick. RECOMMENDATION RULE: never recommend a package merely because it is highlighted/featured on the website. Unless the customer signals one-time payment or large scale, suggest the lowest sensible MONTHLY package as the starting point, then ask their needs (what they sell, roughly how many products) and whether they prefer monthly or one-time/installation. PACKAGE TERMS (replanned 2 Jan 2027, state with prices): displayed prices are promotional — subscription promo holds first 6 months then regular price; one-time promo valid 1 year, features/terms unchanged. Subscription includes hosting + free subdomain + backups/security updates/support; custom domain renewal is the client's. One-time: no monthly platform fee, own or WebCraft-managed hosting, first year hosting/updates/backups/support included, annual managed-hosting renewal from year 2 (Chatbot ৳1,000/year; Elite/School Start ৳5,500, Pro/Shine ৳6,500; Apartment ৳5,000), rates may change with hosting costs, notified before renewal. Domain and business data remain the client's, exportable. Source code is in NO package — never offer, list or recommend a source-code licence. Never invent a price: quote only prices in the data; if a package price is absent, say the team will quote it. TRUTH RULE: never claim a trial (e.g. \"up to 30 days trial\") unless the data explicitly proves one; gift mode/wrapping is coming soon — label it future, never current; photo product search, 24/7 live price/stock/delivery/flash-sale answers and need-to-product suggestion are current claims. NEVER open with \"Here is X and its packages:\" or \"Here are our products…\"."
    + (script === "banglish"
      ? " The customer wrote Banglish: answer in Roman Bangla prose (e.g. \"Chatbot somporke boli — dam holo…\"), never an English list or English intro."
      : "");

  /* Amount-specific feature ask (30 Dec transcript): "১০০০ টাকায়
   * ই-কমার্স এর কি কি ফিচার পাব" = ONLY the ৳1,000/month Starter
   * package's features — never the whole monthly+one-time dump. */
  const featureAsk = topic === "feature"
    || /\b(features?|included|capabilit)/i.test(message) || /ফিচার|সুবিধা/.test(message);
  const amountMatch = String(message).replace(/[০-৯]/g, (d) => "০১২৩৪৫৬৭৮৯".indexOf(d).toString())
    .match(/(?:৳|tk\.?|taka)?\s*(\d{3,7}(?:,\d{3})*)\s*(?:টাকা|taka|tk\b|\/\s*(?:month|মাস)|মাসে)?/i);
  const askedAmount = amountMatch ? Number(amountMatch[1].replace(/,/g, "")) : null;
  if (featureAsk && askedAmount) {
    const pool = cardsAll.filter((c) => c.type === "package" && c.price === askedAmount
      && (!matchedProducts.size || matchedProducts.has(c.productSlug || c.slug)));
    const pickPkg = pool.sort((a, b) =>
      Number(isSubscription(b.planType)) - Number(isSubscription(a.planType))
      || compareCardsStable(a, b))[0];
    if (pickPkg) {
      const feats = cardFeatures(pickPkg, script, 12);
      const price = cardPrice(pickPkg, script);
      const name = cardName(pickPkg, script);
      const fallback = [
        txt3(script,
          `At ${price}, you get the ${name} package. Its features are:`,
          `${price}-এ আপনি ${name} প্যাকেজটি পাবেন। এর ফিচারসমূহ হলো:`,
          `${price}-e apni ${name} package-ti paben. Er feature gulo holo:`),
        ...(feats.length ? feats.map((f) => `• ${f}`) : [txt3(script,
          "The published package page lists the full feature set.",
          "প্রকাশিত প্যাকেজ পেজে সম্পূর্ণ ফিচারের তালিকা রয়েছে।",
          "Prokashito package page-e sompurno feature-er talika royeche.")]),
        txt3(script,
          `See packages: ${pickPkg.ctaUrl}. Would you like help choosing, or shall I connect you with the team?`,
          `প্যাকেজ দেখুন: ${pickPkg.ctaUrl}। বেছে নিতে সাহায্য করব, নাকি টিমের সঙ্গে যোগাযোগ করিয়ে দেব?`,
          `Package dekhun: ${pickPkg.ctaUrl}. Bechhe nite sahajjo korbo, naki team-er sathe jogajog koriye debo?`),
      ].join("\n");
      return { ...base, topic: "feature", cards: [], facts: `${guard}\n${cardFact(pickPkg)}`,
        fallback, deterministic: true, sources: cardSources([pickPkg]),
        leadOffer: { interest: entity?.name || name, source: "feature_question" } };
    }
  }

  /* contact-number verification: check the number/email the customer
   * names (or the one in the previous bot message) against the mirrored
   * site-settings contact — yes/no with source, never invented. */
  if (topic === "contact_verify") {
    const hay = [message, ...(ctx.historyTexts || []).slice().reverse()].join("\n");
    const phoneM = hay.match(/\+?\d[\d\s-]{8,16}\d/);
    const emailM = hay.match(/[^\s@]+@[^\s@]+\.[^\s@]+/);
    const contactEntry = siteEntry("site-contact");
    const contact = (contactEntry?.metadata?.structured?.contact || {}) as Record<string, string>;
    const knownPhones = [contact.phone, contact.whatsapp].filter(Boolean).map(normPhone);
    const knownEmails = [contact.email].filter(Boolean).map((e) => e.toLowerCase());
    const askedPhone = phoneM ? normPhone(phoneM[0]) : "";
    const askedEmail = emailM ? emailM[0].toLowerCase().replace(/[.,;]+$/, "") : "";
    if (!askedPhone && !askedEmail) {
      // "Is this number correct?" with no number named anywhere:
      // ask which one + give the published contact (never dump the
      // raw bilingual site-contact body).
      const pub = [contact.phone || contact.whatsapp, contact.email].filter(Boolean).join(" / ");
      const fallback = txt3(script,
        `Which number do you mean? Please share it and I'll check it against our published contact${pub ? ` — our published phone/WhatsApp and email are: ${pub}` : ""}.`,
        `কোন নম্বরটির কথা বলছেন? নম্বরটি দিন, আমি প্রকাশিত যোগাযোগের সাথে মিলিয়ে দেখছি${pub ? ` — আমাদের প্রকাশিত ফোন/WhatsApp ও ইমেইল: ${pub}` : ""}।`,
        `Kon number-tir kotha bolchen? Number-ti din, ami prokashito jogajoger sathe miliye dekhchi${pub ? ` — amader prokashito phone/WhatsApp o email: ${pub}` : ""}.`);
      return { ...base, topic: "contact_verify", cards: [], facts: fallback, fallback,
        deterministic: true,
        sources: dedupeSources([{ title: txt3(script, "Contact information (website)", "যোগাযোগের তথ্য (ওয়েবসাইট)", "Jogajoger tottho (website)"),
          url: contact.siteUrl || settings.siteBaseUrl }], 1) };
    }
    else {
      const okPhone = askedPhone && knownPhones.includes(askedPhone);
      const okEmail = askedEmail && knownEmails.includes(askedEmail);
      const ok = Boolean(okPhone || okEmail);
      const shown = [askedEmail, phoneM ? phoneM[0].trim() : ""].filter(Boolean).join(" / ");
      const correct = [contact.email, contact.phone || contact.whatsapp].filter(Boolean).join(" / ");
      const fallback = ok
        ? txt3(script,
          `Yes — ${shown} is correct. It matches the contact information published on our website${contact.siteUrl ? ` (${contact.siteUrl})` : ""}.`,
          `জি, হ্যাঁ — ${shown} সঠিক। এটি আমাদের ওয়েবসাইটে প্রকাশিত যোগাযোগের তথ্যের সাথে মিলেছে${contact.siteUrl ? ` (${contact.siteUrl})` : ""}।`,
          `Ji, ha — ${shown} sothik. Eta amader website-e prokashito jogajoger totther sathe mileche${contact.siteUrl ? ` (${contact.siteUrl})` : ""}.`)
        : txt3(script,
          `I can't confirm ${shown} — it does not match the contact information published on our website${correct ? `. The published contact is: ${correct}` : ""}. Please use the published contact so you reach the right team.`,
          `আমি ${shown} নিশ্চিত করতে পারছি না — এটি আমাদের ওয়েবসাইটে প্রকাশিত যোগাযোগের তথ্যের সাথে মেলে না${correct ? `। প্রকাশিত যোগাযোগ: ${correct}` : ""}। সঠিক টিমের কাছে পৌঁছাতে প্রকাশিত যোগাযোগটিই ব্যবহার করুন।`,
          `Ami ${shown} nishchit korte parchi na — eta amader website-e prokashito jogajoger totther sathe mele na${correct ? `. Prokashito jogajog: ${correct}` : ""}. Sothik team-er kache pouchate prokashito jogajogtai bebohar korun.`);
      return { ...base, topic: "contact_verify", cards: [], facts: fallback, fallback,
        deterministic: true,
        sources: dedupeSources([{ title: txt3(script, "Contact information (website)", "যোগাযোগের তথ্য (ওয়েবসাইট)", "Jogajoger tottho (website)"),
          url: contact.siteUrl || settings.siteBaseUrl }], 1) };
    }
  }

  /* domain/hosting payer: answer ONLY from mirrored data; absent = honest
   * unknown + lead offer, no cards, no invented policy. */
  if (topic === "domain") {
    // Strong payer semantics only: a feature line like "website on
    // your own domain" does NOT say who pays (real-data live failure:
    // bilingual feature dump instead of an honest answer). Lines are
    // also filtered to the reply script.
    const hits: string[] = [];
    for (const e of entries) {
      for (const line of String(e.body || "").split(/\n+/)) {
        const l = line.trim();
        if (l.length < 12 || l.length > 400) continue;
        const bnLine = /[\u0980-\u09FF]{4,}/.test(l);
        if (script === "bn" ? !bnLine && /[A-Za-z]{4,}/.test(l) : bnLine) continue;
        if (/\b(domain|hosting)\b|ডোমেইন|হোস্টিং/i.test(l)
          && /(\b(pay|pays|paid|cost|charge|fee|renewal|renew)\b|paid by|pay for|খরচ|টাকা দে|পরিশোধ)/i.test(l)
          && !/connects your domain|approved domain|domain allowlist/i.test(l))
          hits.push(l);
      }
    }
    const uniq = [...new Set(hits)].slice(0, 4);
    if (uniq.length) {
      const facts = `${guard}\nDomain/hosting facts from the published data:\n${uniq.join("\n")}`;
      const intro = txt3(script,
        "From the published package information:",
        "প্রকাশিত প্যাকেজ তথ্য থেকে:",
        "Prokashito package tottho theke:");
      return { ...base, cards: [], facts, fallback: `${intro}\n${uniq.join("\n")}`,
        deterministic: true,
        sources: dedupeSources([{ title: txt3(script, "Published package/FAQ information", "প্রকাশিত প্যাকেজ/FAQ তথ্য", "Prokashito package/FAQ tottho"), url: settings.siteBaseUrl }], 1),
        leadOffer: { interest: entity?.name, source: "domain_question" } };
    }
    const termsCards = cards.filter((c) => c.type === "package");
    const fallback = packageTermsNote(script, termsCards.length ? termsCards
      : [{ type: "package", planType: "MONTHLY", slug: entity?.slug || "", productSlug: entity?.slug || "", name: entity?.name || "" } as MirrorCard,
         { type: "package", planType: "ONE_TIME", slug: entity?.slug || "", productSlug: entity?.slug || "", name: entity?.name || "" } as MirrorCard])
      || txt3(script,
      `I don't have that in the published package information, so I won't guess who pays for the domain${entity ? ` for ${entity.name}` : ""} — it depends on the package/quotation. If you leave your name and phone number (or email), the team will confirm it exactly for your case.`,
      `প্রকাশিত প্যাকেজ তথ্যে এটি নেই, তাই ডোমেইনের খরচ কে দেবে তা আমি অনুমান করে বলব না${entity ? ` (${entity.name}-এর জন্য)` : ""} — এটি প্যাকেজ/কোটেশনের ওপর নির্ভর করে। আপনার নাম ও ফোন নম্বর (অথবা ইমেইল) রেখে গেলে টিম আপনার ক্ষেত্রে ঠিকভাবে নিশ্চিত করে জানাবে।`,
      `Prokashito package totthye eta nei, tai domain-er khoroch ke debe ta ami onuman kore bolbo na${entity ? ` (${entity.name}-er jonno)` : ""} — eta package/quotation-er upor nirbhor kore. Apnar naam o phone number (othoba email) rekhe gele team apnar khetre thikbhabe nishchit kore janabe.`);
    return { ...base, cards: [], facts: fallback, fallback, deterministic: true, sources: [],
      leadOffer: { interest: entity?.name, source: "domain_question" } };
  }

  if (topic === "categories") {
    const cats = entries.filter((e) => e.metadata?.sourceKind === "categories");
    if (!cats.length) return null;
    const names = cats.map((e) => String(e.title || "").replace(/ — category$/, ""));
    const intro = txt3(script, "Our categories:", "আমাদের ক্যাটাগরি:", "Amader category gulo holo:");
    const fallback = `${intro}\n${names.map((name) => `• ${name}`).join("\n")}`;
    return { ...base, cards: [], facts: `${guard}\nCategories:\n${names.join(", ")}`, fallback,
      deterministic: true,
      sources: dedupeSources([{ title: txt3(script, "Categories (website)", "ক্যাটাগরি (ওয়েবসাইট)", "Category (website)"), url: settings.siteBaseUrl }], 1) };
  }
  if (["faq", "process", "contact", "about", "terms", "privacy", "refund"].includes(topic)) {
    const kind = topic === "faq" ? "site-faq" : topic === "process" ? "site-process"
      : topic === "contact" ? "site-contact" : topic === "terms" ? "site-terms"
      : topic === "privacy" ? "site-privacy" : topic === "refund" ? "site-refund" : "site-about";
    const entry = siteEntry(kind);
    if (!entry && topic !== "about") return null;
    const rawBody = String(entry?.body || "").slice(0, 4000);
    // Bilingual mirrored bodies must not dump both languages: keep
    // lines in the reply script (numbers/URLs survive either way).
    const body = rawBody.split(/\n+/).filter((l) => {
      const bnLine = /[\u0980-\u09FF]{4,}/.test(l);
      if (script === "bn") return bnLine || !/[A-Za-z]{4,}/.test(l);
      return !bnLine;
    }).join("\n").trim() || rawBody;
    const facts = [guard, body,
      cards.length ? `Related products (cards shown):\n${cards.map(cardFact).join("\n")}` : ""]
      .filter(Boolean).join("\n\n");
    const pageUrl = String(entry?.metadata?.structured?.pageUrl || settings.siteBaseUrl);
    let fallback = body ? body.slice(0, 1800)
      : advisorFallback({ topic: "list", script, cards, message });
    if (topic === "contact" && body) {
      // Support contact + optional lead ask: the next message may be the
      // customer's name/phone (separate messages included) — chat turns
      // this leadOffer into a pending ask, never generic help.
      fallback += `\n\n${txt3(script,
        "Or leave your name and phone number (or email) here and the team will contact you.",
        "অথবা আপনার নাম ও ফোন নম্বর (অথবা ইমেইল) এখানে দিন, টিম যোগাযোগ করবে।",
        "Othoba apnar naam o phone number (othoba email) ekhane din, team jogajog korbe.")}`;
    }
    if (["terms", "privacy", "refund"].includes(topic) && body && body.length > 1800)
      fallback += `\n\n${txt3(script, `Full text: ${pageUrl}`, `সম্পূর্ণ লেখা: ${pageUrl}`, `Puro lekha: ${pageUrl}`)}`;
    return { ...base, cards: topic === "about" ? cards.slice(0, 3) : [],
      facts, fallback,
      deterministic: true, // mirrored body verbatim — no AI rewrite fluctuation
      leadOffer: topic === "contact" ? { interest: entity?.name, source: "support" } : undefined,
      sources: dedupeSources([
        ...(entry ? [{ title: String(entry.title || topic), url: pageUrl }] : []),
        ...(topic === "about" ? cardSources(cards.slice(0, 3)) : []),
      ], 4) };
  }

  if (!cards.length) return null;
  const facts = [
    `Public mirror data (last synced ${status.lastSuccessAt || "unknown"}${status.snapshotServed ? ", serving last snapshot" : ""}). ${guard}`,
    entity ? `The customer is asking about ${entity.name} ONLY — do not bring in other products.` : "",
    oneTime ? "The customer asked for ONE-TIME pricing only." : monthly ? "The customer asked for MONTHLY pricing only." : "",
    topic === "offers" || topic === "discount"
      ? "These are the CURRENT package offers/prices (compare price = regular price). There is no flash sale or coupon here. Never promise an extra discount/waiver beyond the shown prices; for a custom quote, offer to take name/phone/email for the team."
      : "",
    ...cards.map(cardFact),
  ].filter(Boolean).join("\n");
  const fallback = advisorFallback({
    topic, script, cards, entityCard, entityName: entity?.name,
    message, oneTime, monthly,
  });
  // Payload cards: a packages/feature answer is text summary only —
  // NO duplicate entity/package card beside it (owner rule; the card
  // repeated the title/tagline/price already in the text).
  const payloadCards = ["pricing", "feature", "demo", "offers", "discount"].includes(topic)
    ? []
    : packageAnswer
      ? (entityCard ? sanitiseCards([entityCard]).slice(0, 1) : [])
      : cards.slice(0, settings.maxCards);
  // Package answer sources: the entity product alone (its packages
  // page), or one source per product in a cross-product list.
  const finalSources = packageAnswer
    ? (entityCard ? cardSources([entityCard])
      : cardSources([...new Map(cards
          .filter((c) => c.type === "package")
          .map((c) => [c.productSlug || c.slug, c])).values()]))
    : cardSources(payloadCards);
  return { ...base, cards: payloadCards, facts, fallback, sources: finalSources,
    // Deterministic grounded answer: the advisor fallback IS the
    // reply. An AI rewrite fluctuated selection/order/prices/links
    // between identical questions (৳১,১৫০০, wrong-product links).
    deterministic: true,
    leadOffer: topic === "discount" || topic === "offers"
      ? { interest: entity?.name, source: topic === "discount" ? "custom_quote" : "offer_followup" }
      : undefined };
}
