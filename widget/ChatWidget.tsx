"use client";
/**
 * ChatWidget — self-contained embed for the chatbot-api service.
 * - Talks ONLY to NEXT_PUBLIC_CHATBOT_API_URL (never to shop logic directly).
 * - On mount it asks the chatbot service for /api/license/public-config and
 *   renders NOTHING if the chatbot license/client key is disabled.
 * - No external dependencies beyond React. Styles are inline so it can be
 *   dropped into any Next.js site (Tailwind not required).
 *
 * V4.4 redesign (props, endpoints and behaviour contracts unchanged):
 * - modern chat UI: gradient header with presence line, softer bubbles and
 *   product cards, typing indicator;
 * - suggestion chips and action buttons each live in ONE horizontal row
 *   (scrollable, never stacked): actions show the first few + a "More"
 *   button that expands to all;
 * - the panel opens/closes with a slide + fade animation;
 * - the in-progress draft is kept in localStorage (per clientKey) while
 *   typing, restored on reopen/reload, and cleared on send.
 *
 * V4.5: built-in suggestion chips and tap-to-shop menu items send a
 * structured route action (CHIP_ACTION_BY_LABEL / MENU_ACTION_BY_ID) with
 * their label, so the server routes by identifier instead of guessing from
 * the label text. Props, endpoints and all V4.4 behaviour are unchanged.
 *
 * V4.6: tapping a product card (image or name) sends a structured
 * "product_details" action with the product's id — the server answers
 * that product's details and remembers it as the session's last-viewed
 * product for follow-up questions ("what is it good for?").
 *
 * V5.2 (owner-requested fixes):
 * - TALLER panel: 660px on desktop (was 560), still capped by the
 *   viewport (max-height calc(100dvh - 108px) — the panel sits 88px
 *   above the bottom edge, so it never touches the top either).
 * - NO hamburger "Menu" button anymore: the tap-to-shop options live in the
 *   single inline actions row (first few + "⋯ More" expands inline).
 * - "See more" button under a product listing while the server says
 *   hasMore — sends the structured "see_more" action for the NEXT page
 *   of the same list. The server no longer attaches "You may also like"
 *   recommendations by default, so that block simply stops appearing.
 * - WhatsApp-style REPLY-TO (quote): swipe right (mouse/touch/pen) or
 *   long-press a message to reply to that
 *   exact message; the quote shows above the input (✕ cancels), rides
 *   with the send as `replyTo`, and renders inside the sent bubble — the
 *   server injects it into the AI's context for that turn.
 */
import { useEffect, useRef, useState } from "react";

/* V5.3: inline SVG icons. The V5.2 buttons used emoji (📎 🎤 ➤) on a transparent background: a faint grey glyph whose
 * look (or very existence) depends on the phone's emoji font — on several small devices the attach button was
 * effectively invisible. SVG with an explicit stroke renders the same everywhere. */
const IconClip = () => (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48" /></svg>);
const IconMic = () => (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0014 0M12 18v4M8 22h8" /></svg>);
const IconSend = () => (<svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4l17.45-7.48a1 1 0 000-1.84L3.4 3.6a.993.993 0 00-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z" /></svg>);

export interface ChatProduct {
  id: string; slug?: string; name: string; image?: string;
  price?: number; comparePrice?: number; stock?: number; sku?: string;
  variants?: { id?: number; label: string; price?: number; stock?: number }[];
}
interface ChatSource { title: string; url: string; snippet?: string }
/** Phase 2 mirror card (rich contract): product/package/service card with
 *  image, BN/EN name+tagline, price/compare, plan type, features BN/EN,
 *  CTA + demo links. Rendered as React text only — never raw HTML — and
 *  only http(s)/same-site URLs may render (safeCardUrl). */
export interface MirrorCard {
  id?: string; type?: string; slug?: string; productSlug?: string; image?: string | null;
  name?: string; nameBn?: string; tagline?: string; taglineBn?: string;
  price?: number | null; comparePrice?: number | null;
  priceLabel?: string; priceLabelBn?: string; planType?: string | null;
  features?: string[]; featuresBn?: string[];
  ctaUrl?: string; ctaLabel?: string; ctaLabelBn?: string;
  demoUrl?: string | null; highlighted?: boolean;
  /** Explicit trial in the card data — sole licence to show a trial claim. */
  trial?: boolean;
}
const safeCardUrl = (v: unknown): string => {
  const t = typeof v === "string" ? v.trim() : "";
  if (/^https?:\/\/[^\s]+$/i.test(t)) return t;
  if (/^\/(?!\/)[^\s]*$/.test(t)) return t;
  return "";
};
/* Correction round — display guards mirrored from the frontend chat
   (lib/mirror-logic.ts + lib/own-widget-logic.ts) so the embed widget
   never shows what the own-site chat already hides: a subtitle/tagline
   repeating the card title, duplicate cards/feature bullets, noisy
   duplicate Sources, or a single obvious source. */
const BN_DIGIT_CHARS = "০১২৩৪৫৬৭৮৯";
export const normalizeDisplayText = (v: unknown): string => String(v ?? "")
  .normalize("NFKC").toLowerCase()
  .replace(/[০-৯]/g, (d) => String(BN_DIGIT_CHARS.indexOf(d)))
  .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
const GENERIC_CARD_WORDS = new Set(["package", "product", "plan", "service",
  "প্যাকেজ", "প্রোডাক্ট", "প্ল্যান", "সার্ভিস"]);
export const sameDisplayText = (a: unknown, b: unknown): boolean => {
  const x = normalizeDisplayText(a), y = normalizeDisplayText(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const strip = (t: string) => t.split(" ").filter((w) => !GENERIC_CARD_WORDS.has(w)).join(" ");
  const sx = strip(x), sy = strip(y);
  return !!sx && sx === sy;
};
/* 27 Dec display guards, mirrored from frontend lib/mirror-logic.ts:
   title never repeats itself, feature prefixes cleaned, trial claims
   only with an explicit trial field, card order/limit follows the
   reply text, greeting concise + single-language. */
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const cleanCardTitle = (v: unknown): string => {
  let s = String(v ?? "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const paren = s.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
  if (paren && sameDisplayText(paren[1], paren[2])) s = paren[1].trim();
  const segments = s.split(/\s*(?:—|–|\||•|·)\s*|\s+-\s+|\s*:\s+/).filter(Boolean);
  if (segments.length > 1) {
    const kept: string[] = [];
    for (const seg of segments)
      if (!kept.some((k) => sameDisplayText(k, seg))) kept.push(seg.trim());
    if (kept.length < segments.length) s = kept.join(" — ");
  }
  const words = s.split(" ");
  const norm = normalizeDisplayText(s).split(" ").filter(Boolean);
  if (norm.length >= 2 && words.length === norm.length) {
    for (let k = Math.floor(norm.length / 2); k >= 1; k--) {
      const head = norm.slice(0, k).join(" ");
      const rest = norm.slice(k);
      if (rest.slice(0, k).join(" ") === head
        && (rest.length === k || rest.slice(k).every((w) => GENERIC_CARD_WORDS.has(w))))
        return words.slice(0, k).join(" ");
    }
  }
  return s;
};
export const stripTitlePrefix = (text: unknown, titles: unknown[]): string => {
  let s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  for (const t of titles) {
    const title = cleanCardTitle(t);
    if (!title) continue;
    if (sameDisplayText(s, title)) return "";
    const re = new RegExp(
      `^${escapeRe(title)}(?:\\s+(?:package|product|plan|service|প্যাকেজ|প্রোডাক্ট|প্ল্যান|সার্ভিস))?\\s*(?:—|–|-|\\||•|·|:)\\s*`, "i");
    if (re.test(s)) { s = s.replace(re, "").trim(); break; }
  }
  return s;
};
const FEATURE_LABEL_RE =
  /^(?:features?|included|includes?|package includes|what'?s included|what you get|benefits?|highlights?|সুবিধা(?:সমূহ)?|ফিচার(?:সমূহ)?|অন্তর্ভুক্ত|যা যা থাকছে|থাকছে|এই প্যাকেজে আছে)\s*[:：\-–—]\s*/i;
export const cleanFeatureText = (v: unknown): string => {
  let s = String(v ?? "").replace(/\s+/g, " ").trim();
  for (let i = 0; i < 4 && s; i++) {
    const before = s;
    s = s.replace(/^(?:\*\*|__)\s*/, "")
      .replace(/^(?:[•·●○▪▸►✓✔✅☑★☆➤➡→»›*+–—-]\s*)+/u, "")
      .replace(/^\p{Extended_Pictographic}️?\s*/u, "")
      .replace(/^(?:\(\s*[\d০-৯]+\s*\)|[\d০-৯]+\s*[.)])\s*/, "")
      .replace(FEATURE_LABEL_RE, "").trim();
    if (s === before) break;
  }
  if (/^\*\*.*\*\*$/.test(s)) s = s.slice(2, -2).trim();
  return s.replace(/\*\*/g, "").trim();
};
const TRIAL_CLAIM_RE =
  /(?:\bfree\s+trial\b|\btrial\s+(?:period|offer|version)\b|\b\d+\s*[- ]?\s*days?\s+(?:free\s+)?trial\b|\b(?:seven|fourteen|thirty)\s*[- ]?\s*days?\s+(?:free\s+)?trial\b|\btry\s+(?:it\s+)?free\b|ফ্রি\s*ট্রায়াল|ট্রায়াল|পরীক্ষামূলক\s*(?:ব্যবহার|সুযোগ))/i;
const TRIAL_NEGATED_RE =
  /(?:\bno\b|\bnot\b|\bnever\b|\bwithout\b|নেই|নয়|ছাড়া|দেওয়া হয় না)[^.!?।,;]{0,30}(?:trial|ট্রায়াল)|(?:trial|ট্রায়াল)[^.!?।,;]{0,20}(?:নেই|নয়|দেওয়া হয় না)/i;
export const hasTrialClaim = (v: unknown): boolean => TRIAL_CLAIM_RE.test(String(v ?? ""));
export const cardTrialOf = (o: any): boolean => {
  if (!o || typeof o !== "object") return false;
  const days = Number(o.trialDays ?? o.trial_days ?? o.freeTrialDays);
  return (Number.isFinite(days) && days > 0) || o.trial === true
    || o.freeTrial === true || o.hasTrial === true || o.trialAvailable === true
    || (o.trial !== null && typeof o.trial === "object");
};
export const stripTrialClaim = (v: unknown, allowed: boolean): string => {
  const s = String(v ?? "").trim();
  if (!s || allowed || !hasTrialClaim(s)) return s;
  const kept: string[] = [];
  for (const sentence of s.split(/(?<=[.!?।])\s+/).filter(Boolean)) {
    if (!hasTrialClaim(sentence) || TRIAL_NEGATED_RE.test(sentence)) { kept.push(sentence); continue; }
    const clauses = sentence.split(/\s*(?:,|;|—|–)\s*/).filter(Boolean)
      .filter((c) => !hasTrialClaim(c) || TRIAL_NEGATED_RE.test(c));
    if (clauses.length) kept.push(clauses.join(", "));
  }
  return kept.join(" ").replace(/\s+/g, " ").trim();
};
export const conciseGreeting = (raw: unknown, lang: "bn" | "en" = "bn"): string => {
  let s = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const halves = s.split(/\s+\/\s+/).filter(Boolean);
  if (halves.length > 1) {
    const bnHalf = halves.find((h) => /[ঀ-৿]/.test(h));
    const enHalf = halves.find((h) => !/[ঀ-৿]/.test(h));
    if (bnHalf && enHalf) s = lang === "bn" ? bnHalf : enHalf;
  }
  const sentences = s.split(/(?<=[.!?।])\s+/).filter(Boolean);
  if (sentences.length > 2) s = sentences.slice(0, 2).join(" ");
  if (s.length > 180) {
    const first = sentences[0] || s;
    s = first.length <= 180 ? first : `${s.slice(0, 177).replace(/\s+\S*$/, "")}…`;
  }
  return s.trim();
};
const COUNT_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  "এক": 1, "দুই": 2, "তিন": 3, "চার": 4, "পাঁচ": 5, "ছয়": 6,
  "সাত": 7, "আট": 8, "নয়": 9, "দশ": 10,
};
export const statedCardCount = (replyText: unknown): number | null => {
  const raw = String(replyText ?? "")
    .replace(/[০-৯]/g, (d) => String(BN_DIGIT_CHARS.indexOf(d)));
  const noun = "(?:packages?|products?|plans?|options?|services?|প্যাকেজ|প্রোডাক্ট|প্ল্যান|অপশন|সেবা)";
  const digit = raw.match(new RegExp(`\\b(\\d{1,2})\\s*(?:টি\\s*)?(?:monthly\\s+|one[- ]time\\s+)?${noun}(?:\\b|(?=[\\s।.!?]|$))`, "i"))
    || raw.match(/\b(?:top|first)\s+(\d{1,2})\b/i);
  if (digit) { const n = Number(digit[1]); if (n >= 1 && n <= 12) return n; }
  const word = raw.toLowerCase().match(new RegExp(
    `\\b(${Object.keys(COUNT_WORDS).filter((w) => /^[a-z]+$/.test(w)).join("|")})\\s+(?:monthly\\s+|one[- ]time\\s+)?${noun}\\b`, "i"));
  if (word) return COUNT_WORDS[word[1].toLowerCase()] ?? null;
  const bnWord = raw.match(new RegExp(
    `(${Object.keys(COUNT_WORDS).filter((w) => !/^[a-z]+$/.test(w)).join("|")})টি\\s*${noun}`));
  if (bnWord) return COUNT_WORDS[bnWord[1]] ?? null;
  return null;
};
export interface ReplyMatchedCards {
  cards: MirrorCard[]; limited: boolean; mentioned: number;
  statedCount: number | null;
}
export const cardsForReply = (cards: MirrorCard[], replyText: unknown): ReplyMatchedCards => {
  const unique = dedupeMirrorCards(cards || []);
  const reply = String(replyText ?? "");
  const statedCount = statedCardCount(reply);
  if (unique.length <= 1 || !reply.trim())
    return { cards: unique, limited: false, mentioned: 0, statedCount };
  const haystack = ` ${normalizeDisplayText(reply)} `;
  const mentionPos = (c: MirrorCard): number => {
    const candidates = [c.name, c.nameBn, c.slug].map((x) =>
      normalizeDisplayText(cleanCardTitle(x))).filter((x) => x.length >= 3);
    let best = -1;
    for (const cand of candidates) {
      for (const v of [cand, cand.split(" ").filter((w) => !GENERIC_CARD_WORDS.has(w)).join(" ")]) {
        if (v.length < 3) continue;
        const at = haystack.indexOf(` ${v} `);
        if (at >= 0 && (best < 0 || at < best)) best = at;
      }
    }
    return best;
  };
  const ranked = unique.map((c, i) => ({ c, i, pos: mentionPos(c) }));
  const mentioned = ranked.filter((r) => r.pos >= 0)
    .sort((a, b) => a.pos - b.pos || a.i - b.i);
  const rest = ranked.filter((r) => r.pos < 0).map((r) => r.c);
  if (mentioned.length >= 2) {
    let out = mentioned.map((r) => r.c);
    if (statedCount !== null && statedCount > out.length)
      out = [...out, ...rest].slice(0, statedCount);
    else if (statedCount !== null && statedCount < out.length)
      out = out.slice(0, statedCount);
    return { cards: out, limited: true, mentioned: mentioned.length, statedCount };
  }
  if (statedCount !== null && statedCount < unique.length)
    return { cards: [...mentioned.map((r) => r.c), ...rest].slice(0, statedCount),
      limited: true, mentioned: mentioned.length, statedCount };
  if (mentioned.length === 1)
    return { cards: [...mentioned.map((r) => r.c), ...rest],
      limited: statedCount !== null && statedCount >= unique.length,
      mentioned: 1, statedCount };
  return { cards: unique,
    limited: statedCount !== null && statedCount >= unique.length,
    mentioned: 0, statedCount };
};
export const NEAR_BOTTOM_PX = 96;
export const isNearBottom = (m: {
  scrollTop: number; clientHeight: number; scrollHeight: number;
}, threshold = NEAR_BOTTOM_PX): boolean => {
  if (!m || !Number.isFinite(m.scrollHeight)) return true;
  return m.scrollHeight - m.scrollTop - m.clientHeight <= threshold;
};
/* Package text summary vs cards (owner): reply already summarising
   >=2 packages (per-package lines/bullets/prices) suppresses the
   duplicate cards; display concludes See packages / Find best pick. */
export const isPackageTextSummary = (cards: MirrorCard[],
  replyText: unknown): boolean => {
  const reply = String(replyText ?? "");
  if (!reply.trim() || (cards || []).length < 2) return false;
  const matched = cardsForReply(cards, reply);
  if (matched.mentioned < 2) return false;
  if (matched.cards.filter((c) => c.type === "package" || !!c.planType).length < 2)
    return false;
  const lines = reply.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const bulletLines = lines.filter((l) => /^(?:[•·*-]|\d+[.)])\s+/.test(l)).length;
  const hayLines = lines.map((l) => ` ${normalizeDisplayText(l)} `);
  const namedLines = hayLines.filter((l) => matched.cards.some((c) =>
    [c.name, c.nameBn].some((n) => {
      const key = normalizeDisplayText(cleanCardTitle(n));
      return key.length >= 3 && l.includes(` ${key} `);
    }))).length;
  const priceMentions = (reply.match(
    /৳\s*[\d০-৯]|[\d০-৯][\d০-৯,]*\s*(?:টাকা|taka|tk\b|\/\s*(?:month|মাস))/gi) || []).length;
  return namedLines >= 2 || bulletLines >= 2 || priceMentions >= 2
    || reply.length >= 320;
};
export const packagesUrlOf = (cards: MirrorCard[]): string => {
  const urls = [...new Set((cards || []).map((c) => c.ctaUrl || "").filter(Boolean))];
  if (!urls.length) return "";
  if (urls.length === 1) return urls[0];
  try {
    const parsed = urls.map((u) => new URL(u, "https://placeholder.invalid"));
    if (new Set(parsed.map((u) => u.origin)).size > 1) return "";
    const segLists = parsed.map((u) => u.pathname.split("/").filter(Boolean));
    const shared: string[] = [];
    for (let i = 0; ; i++) {
      const seg = segLists[0][i];
      if (!seg || !segLists.every((l) => l[i] === seg)) break;
      shared.push(seg);
    }
    const at = shared.indexOf("packages");
    if (at < 0) return "";
    const keep = shared.slice(0, Math.min(shared.length, at + 2));
    const origin = parsed[0].hostname === "placeholder.invalid"
      ? "" : parsed[0].origin;
    return `${origin}/${keep.join("/")}`;
  } catch { return ""; }
};
const cleanCard = (c: any): MirrorCard => {
  const name = cleanCardTitle(c.name || c.title || "");
  const nameBn = cleanCardTitle(c.nameBn || c.titleBn || "");
  const trial = cardTrialOf(c);
  const rawTag = String(c.tagline || c.subtitle || c.description || "");
  const rawTagBn = String(c.taglineBn || c.subtitleBn || c.descriptionBn || "");
  const tagline = stripTrialClaim(stripTitlePrefix(rawTag, [name, nameBn]), trial);
  const taglineBn = stripTrialClaim(stripTitlePrefix(rawTagBn, [nameBn, name]), trial);
  const dedupeFeats = (feats: unknown, against: string): string[] => {
    const seen = new Set<string>(); const out: string[] = [];
    for (const f of Array.isArray(feats) ? feats : []) {
      const t = stripTrialClaim(
        stripTitlePrefix(cleanFeatureText(f), [name, nameBn]), trial);
      if (!t) continue;
      if (sameDisplayText(t, against) || sameDisplayText(t, name) || sameDisplayText(t, nameBn)) continue;
      const k = normalizeDisplayText(t); if (seen.has(k)) continue;
      seen.add(k); out.push(t);
    }
    return out;
  };
  return { ...c, name: name || nameBn, nameBn: nameBn || name, tagline, taglineBn,
    trial,
    features: dedupeFeats(c.features, name), featuresBn: dedupeFeats(c.featuresBn, nameBn),
    priceLabel: stripTrialClaim(c.priceLabel || "", trial),
    priceLabelBn: stripTrialClaim(c.priceLabelBn || "", trial),
    ctaLabel: stripTrialClaim(c.ctaLabel || "", trial),
    ctaLabelBn: stripTrialClaim(c.ctaLabelBn || "", trial),
    image: safeCardUrl(c.image) || null,
    ctaUrl: safeCardUrl(c.ctaUrl), demoUrl: safeCardUrl(c.demoUrl) || null };
};
export const dedupeMirrorCards = (cards: MirrorCard[]): MirrorCard[] => {
  const seen = new Set<string>(); const out: MirrorCard[] = [];
  for (const c of cards || []) {
    const key = [normalizeDisplayText(c.name), normalizeDisplayText(c.nameBn),
      c.price ?? "", String(c.planType || "").toLowerCase(),
      normalizeDisplayText(c.slug)].join("|");
    if (seen.has(key)) continue;
    seen.add(key); out.push(c);
  }
  return out;
};
const safeCards = (v: unknown, replyText?: unknown): MirrorCard[] =>
  cardsForReply(
    (Array.isArray(v) ? v : [])
      .filter((c: any) => c && typeof c === "object" && (c.name || c.nameBn || c.title || c.ctaUrl))
      .map(cleanCard),
    replyText || "").cards.slice(0, 12);
/** Many cards go compact: smaller thumb/type, fewer bullets, first
 *  four until expanded (same layout rule as the frontend chat). */
export const cardLayout = (count: number) => {
  const compact = count > 2;
  return { compact, initialVisible: compact ? 4 : count, featureCap: compact ? 3 : 6 };
};
const sourceUrlKey = (url: string): string => {
  if (!url) return "";
  try {
    const u = new URL(url, "https://placeholder.invalid");
    for (const k of [...u.searchParams.keys()])
      if (/^utm_|^fbclid$|^gclid$/i.test(k)) u.searchParams.delete(k);
    const host = u.hostname === "placeholder.invalid" ? "" : u.hostname.toLowerCase();
    return `${host}${u.pathname.replace(/\/+$/, "") || "/"}${u.search}`.toLowerCase();
  } catch { return url.trim().toLowerCase().replace(/\/+$/, ""); }
};
export const dedupeSources = (sources: ChatSource[]): ChatSource[] => {
  const seenUrls = new Set<string>(); const seenTitles = new Set<string>();
  const out: ChatSource[] = [];
  for (const src of sources || []) {
    if (!src || (!src.title && !src.url)) continue;
    const url = safeCardUrl(src.url);
    const title = String(src.title || "").trim();
    if (!title && !url) continue;
    const urlKey = sourceUrlKey(url), titleKey = normalizeDisplayText(title);
    if ((urlKey && seenUrls.has(urlKey)) || (titleKey && seenTitles.has(titleKey))) continue;
    if (urlKey) seenUrls.add(urlKey);
    if (titleKey) seenTitles.add(titleKey);
    out.push({ title, url });
  }
  return out;
};
export const SOURCES_SHOWN_MAX = 4;
/** Sources repeating a shown card drop out; one remaining source is
 *  obvious and hides; the rest cap at four with a +N remainder. */
export const displaySources = (sources: ChatSource[], cards: MirrorCard[] = []):
  { shown: ChatSource[]; extra: number; hidden: boolean } => {
  const cardUrls = new Set<string>(); const cardNames = new Set<string>();
  for (const c of cards || []) {
    for (const u of [c.ctaUrl, c.demoUrl]) if (u) cardUrls.add(sourceUrlKey(u));
    for (const n of [c.name, c.nameBn]) if (n) cardNames.add(normalizeDisplayText(n));
  }
  const kept = dedupeSources(sources).filter((src) =>
    !(src.url && cardUrls.has(sourceUrlKey(src.url)))
    && !cardNames.has(normalizeDisplayText(src.title)));
  if (kept.length <= 1) return { shown: [], extra: 0, hidden: true };
  return { shown: kept.slice(0, SOURCES_SHOWN_MAX),
    extra: Math.max(0, kept.length - SOURCES_SHOWN_MAX), hidden: false };
};
/** No Sources wall: occasionally one useful reference link, only when
 *  it adds a detail page beyond the cards already shown. */
export const referenceSource = (sources: ChatSource[], cards: MirrorCard[] = []): ChatSource | null => {
  const cardUrls = new Set<string>(); const cardNames = new Set<string>();
  for (const c of cards || []) {
    for (const u of [c.ctaUrl, c.demoUrl]) if (u) cardUrls.add(sourceUrlKey(u));
    for (const n of [c.name, c.nameBn]) if (n) cardNames.add(normalizeDisplayText(n));
  }
  const kept = dedupeSources(sources).filter((src) => src.url
    && !cardUrls.has(sourceUrlKey(src.url))
    && !cardNames.has(normalizeDisplayText(src.title)));
  if (!kept.length) return null;
  if ((cards?.length || 0) > 0 && kept.length < 2) return null;
  return kept[0];
};
export interface RichPart { text: string; bold?: boolean; italic?: boolean; href?: string }
export interface RichLine { bullet: boolean; parts: RichPart[] }
const safeRichHref = (v: string): string =>
  /^(https?:\/\/[^\s)]+|mailto:[^\s)]+|tel:[+\d][\d\s-]*|\/(?!\/)[^\s)]*)$/i.test(v.trim()) ? v.trim() : "";
/** Safe markdown subset for replies: **bold**, *italic*, bullets,
 *  [label](url) and bare URLs. Parsed to React text nodes only —
 *  raw HTML in a reply can never execute or inject markup. */
export const parseRichText = (text: string): RichLine[] =>
  String(text || "").split(/\r?\n/).map((raw) => {
    const bullet = /^\s*(?:[•·*-]|\d+[.)])\s+/.test(raw);
    const line = bullet ? raw.replace(/^\s*(?:[•·*-]|\d+[.)])\s+/, "") : raw;
    const parts: RichPart[] = [];
    const re = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|\*([^*\n]+)\*|(https?:\/\/[^\s<]+)/g;
    let last = 0, m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      if (m.index > last) parts.push({ text: line.slice(last, m.index) });
      if (m[1] !== undefined) {
        const href = safeRichHref(m[2]);
        parts.push(href ? { text: m[1], href } : { text: m[1] });
      } else if (m[3] !== undefined) parts.push({ text: m[3], bold: true });
      else if (m[4] !== undefined) parts.push({ text: m[4], italic: true });
      else if (m[5]) {
        const href = m[5].replace(/[.,;!?]+$/, "");
        parts.push({ text: href, href });
        if (href.length < m[5].length) parts.push({ text: m[5].slice(href.length) });
      }
      last = m.index + m[0].length;
    }
    if (last < line.length) parts.push({ text: line.slice(last) });
    return { bullet, parts: parts.length ? parts : [{ text: "" }] };
  });
export function RichText({ text, linkColor }: { text: string; linkColor?: string }) {
  const lines = parseRichText(text);
  return <span className="cb-rich">{lines.map((line, i) => {
    const inner = line.parts.map((p, j) => {
      const node = p.bold ? <strong key={j}>{p.text}</strong>
        : p.italic ? <em key={j}>{p.text}</em> : <span key={j}>{p.text}</span>;
      return p.href
        ? <a key={j} href={p.href} target="_blank" rel="noopener noreferrer"
            style={{ color: linkColor || "var(--cb-accent,#475569)", textDecoration: "underline", textUnderlineOffset: 2, overflowWrap: "anywhere" }}>{node}</a>
        : node;
    });
    return line.bullet
      ? <span key={i} className="cb-rich-bullet"><span aria-hidden="true">•</span><span>{inner}</span></span>
      : <span key={i} className="cb-rich-line">{inner}{i < lines.length - 1 ? "\n" : ""}</span>;
  })}</span>;
}
const safeSources = (v: unknown): ChatSource[] => dedupeSources(
  (Array.isArray(v) ? v : []).map((raw: any) => typeof raw === "string"
    ? { title: safeCardUrl(raw) ? "" : raw.trim(), url: safeCardUrl(raw) }
    : { title: String(raw?.title || raw?.name || raw?.label || "").trim(),
        url: safeCardUrl(raw?.url || raw?.href || raw?.link) }));
/** Reply script/language from a chat payload (backend replyScript:
 *  en | bn | banglish; language spellings tolerated). Null = keep the
 *  current chrome language instead of guessing. */
export type ReplyScript = "en" | "bn" | "banglish";
export const replyScriptOf = (data: any): ReplyScript | null => {
  const d = data?.data ?? data ?? {};
  const raw = String(d.replyScript ?? d.reply_script ?? d.script ?? "")
    .trim().toLowerCase();
  if (raw === "banglish" || raw === "roman" || raw === "bangla-roman") return "banglish";
  if (raw === "bn" || raw.startsWith("bn-") || raw.includes("bangla")) return "bn";
  if (raw === "en" || raw.startsWith("en-") || raw.includes("english")) return "en";
  const lang = String(d.language ?? d.replyLanguage ?? d.lang ?? d.locale
    ?? d.answering?.language ?? d.answering?.lang ?? "").trim().toLowerCase();
  if (lang === "bn" || lang.startsWith("bn-") || lang.includes("bangla")) return "bn";
  if (lang === "en" || lang.startsWith("en-") || lang.includes("english")) return "en";
  return null;
};
/** Backend reply actions (lead/link/message) — menu items (id/label/
 *  message, no type) are NOT parsed here; they keep their own row.
 *  A lead_capture intent synthesises the same optional prompt. */
export interface ReplyAction { kind: "lead" | "link" | "message"; label: string;
  labelBn: string; prompt: string; promptBn: string; url: string;
  message: string; interest: string }
const LEAD_ACTION_WORDS = new Set(["lead", "lead-capture", "leadcapture",
  "collect-lead", "request-contact", "contact", "lead-form", "capture-lead",
  "ask-contact", "contact-form"]);
export const replyActionsOf = (data: any): ReplyAction[] => {
  const d = data?.data ?? data ?? {};
  const str = (...vals: unknown[]) => {
    for (const v of vals) if (typeof v === "string" && v.trim()) return v.trim();
    return "";
  };
  const out: ReplyAction[] = [];
  const push = (a: ReplyAction) => {
    const key = [a.kind, normalizeDisplayText(a.label || a.labelBn), a.url,
      normalizeDisplayText(a.message)].join("|");
    if (!out.some((x) => [x.kind, normalizeDisplayText(x.label || x.labelBn),
      x.url, normalizeDisplayText(x.message)].join("|") === key)) out.push(a);
  };
  for (const raw of Array.isArray(d.actions) ? d.actions : []) {
    if (!raw || typeof raw !== "object") continue;
    const word = str(raw.type, raw.kind, raw.action, raw.intent)
      .toLowerCase().replace(/[\s_]+/g, "-");
    if (!word) continue; // tap-to-shop menu item — separate row
    const label = str(raw.label, raw.labelEn, raw.title, raw.buttonLabel);
    const labelBn = str(raw.labelBn, raw.label_bn, raw.titleBn);
    const prompt = str(raw.prompt, raw.promptEn, raw.description);
    const promptBn = str(raw.promptBn, raw.prompt_bn, raw.descriptionBn);
    const interest = str(raw.interest, raw.topic, raw.subject);
    if (LEAD_ACTION_WORDS.has(word))
      push({ kind: "lead", label, labelBn, prompt: prompt || str(raw.message),
        promptBn, url: "", message: "", interest });
    else if (["open-url", "link", "url", "open-link"].includes(word)) {
      const url = safeCardUrl(raw.url ?? raw.href ?? raw.link);
      if (url && (label || labelBn))
        push({ kind: "link", label, labelBn, prompt, promptBn, url, message: "", interest });
    } else if (["quick-reply", "message", "query", "send-message", "send-query"].includes(word)) {
      const message = str(raw.message, raw.query, raw.text, raw.value);
      if (message) push({ kind: "message", label: label || message, labelBn,
        prompt, promptBn, url: "", message, interest });
    }
  }
  const flag = d.leadCapture ?? d.lead_capture ?? d.showLeadForm;
  if (flag === true || (flag && typeof flag === "object")) {
    const o = flag && typeof flag === "object" ? flag : {};
    push({ kind: "lead", label: str(o.label, o.title), labelBn: str(o.labelBn, o.titleBn),
      prompt: str(o.prompt, o.message, o.description),
      promptBn: str(o.promptBn, o.messageBn), url: "", message: "",
      interest: str(o.interest, o.topic) });
  }
  if (d.intent === "lead_capture")
    push({ kind: "lead", label: "", labelBn: "", prompt: "", promptBn: "",
      url: "", message: "", interest: "" });
  return out.slice(0, 4);
};
interface MenuItem { id: string; label: string; message: string }
/** Orbit/preset round: per-client preset line from public-config. */
interface PresetLine { id: string; label: string; labelEn: string; labelBn: string;
  query: string; queryEn: string; queryBn: string; icon: string;
  action: "send-query" | "open-link" | "lead"; url: string | null; enabled: boolean; order: number;
  urlTemplate?: string | null; urlResolved?: boolean }
/* Phase 3: open-link tap safety + placeholder resolution. public-config
   sends presetLines[].url already resolved AND clientUrls + urlTemplate;
   the widget re-resolves the template against clientUrls so the tap
   always opens the dashboard's current address, and only
   https/http/tel/mailto/site-relative may ever open (never
   javascript:/data:/protocol-relative, even from a stale config). */
const safePresetUrl = (l: PresetLine, clientUrls: any): string => {
  const tpl = typeof l.urlTemplate === "string" && l.urlTemplate.startsWith("{") ? l.urlTemplate : "";
  let url = typeof l.url === "string" ? l.url.trim() : "";
  if (tpl && clientUrls && typeof clientUrls === "object") {
    const m = tpl.match(/^\{(websiteUrl|siteUrl|siteBaseUrl|backendBaseUrl|publicApiBase|apiBase)\}(\/[^\s\\]*)?$/);
    if (m) {
      const field = m[1] === "siteUrl" ? "websiteUrl" : m[1] === "apiBase" ? "publicApiBase" : m[1];
      const base = String(clientUrls[field] || clientUrls[m[1]] || "").trim().replace(/\/+$/, "");
      if (/^https?:\/\/[^\s]+$/i.test(base)) url = `${base}${m[2] || "/"}`;
    }
  }
  if (/^https?:\/\/[^\s]+$/i.test(url) || /^\/(?!\/)[^\s]*$/.test(url)
    || /^tel:\+?[0-9][0-9-]{5,19}$/i.test(url)
    || /^mailto:[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(url)) return url;
  return "";
};
const PRESET_ICON_PATHS: Record<string, string> = {
  chat: "M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8v.5z",
  box: "M21 8l-9-5-9 5v8l9 5 9-5V8zM3 8l9 5 9-5M12 13v8",
  truck: "M1 8h13v8H1zM14 11h4l3 3v2h-7zM5.5 19a1.8 1.8 0 100-3.6 1.8 1.8 0 000 3.6zM17.5 19a1.8 1.8 0 100-3.6 1.8 1.8 0 000 3.6z",
  tag: "M20.59 13.41L11 3H4v7l9.59 9.59a2 2 0 002.82 0l4.18-4.18a2 2 0 000-2.83zM7 7h.01",
  phone: "M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07 19.5 19.5 0 01-6-6A19.79 19.79 0 012.08 4.18 2 2 0 014.06 2h3a2 2 0 012 1.72c.13.96.36 1.9.7 2.81a2 2 0 01-.45 2.11L8.09 9.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0122 16.92z",
  calendar: "M5 5h14a1 1 0 011 1v14a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1zM4 10h16M8 3v4M16 3v4",
  home: "M3 10.5L12 3l9 7.5M5 9.5V21h14V9.5M9 21v-6h6v6",
  book: "M4 19.5A2.5 2.5 0 016.5 17H20V2H6.5A2.5 2.5 0 004 4.5v15zM4 19.5A2.5 2.5 0 006.5 22H20v-5",
  wallet: "M21 7H5a2 2 0 010-4h14v4M3 5v14a2 2 0 002 2h16a1 1 0 001-1V8a1 1 0 00-1-1M16 14h.01",
  bell: "M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0",
  link: "M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71",
  user: "M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z",
  star: "M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z",
  clock: "M12 22a10 10 0 100-20 10 10 0 000 20zM12 6v6l4 2",
  pin: "M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0118 0zM12 13a3 3 0 100-6 3 3 0 000 6z",
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z",
  gift: "M20 12v10H4V12M2 7h20v5H2zM12 22V7M12 7H7.5a2.5 2.5 0 010-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 000-5C13 2 12 7 12 7z",
  search: "M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.35-4.35",
  help: "M12 22a10 10 0 100-20 10 10 0 000 20zM9.09 9a3 3 0 015.83 1c0 2-3 3-3 3M12 17h.01",
  check: "M20 6L9 17l-5-5",
};
const PresetIcon = ({ name }: { name: string }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
    <path d={PRESET_ICON_PATHS[name] || PRESET_ICON_PATHS.chat} />
  </svg>
);
const IconChat = () => (<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PRESET_ICON_PATHS.chat} /><path d="M8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01" strokeWidth="3" /></svg>);
/** V5.2: a quoted earlier message (WhatsApp-style reply-to). */
interface QuoteEntity { type?: string; id?: string; slug?: string;
  productSlug?: string; name?: string; nameBn?: string;
  price?: number | null; planType?: string | null; url?: string }
interface Quote { role: "user" | "assistant"; content: string; entity?: QuoteEntity }
interface Msg { role: "user" | "assistant"; text: string;
  /** Stable ordering identity: server row id + timestamp for restored
   *  history, local seq/ts for messages sent in this mount. A question
   *  always sorts above its answer, even at equal timestamps. */
  id?: string; ts?: number; seq?: number; products?: ChatProduct[]; recommendations?: ChatProduct[]; sources?: ChatSource[]; checkoutUrl?: string; actions?: MenuItem[]; cards?: MirrorCard[];
  /** Correction round: lead/link/message actions + reply script for
   *  per-message chrome (sources/lead labels follow the reply). */
  replyActions?: ReplyAction[]; script?: ReplyScript;
  /** V5.2: the listing behind this message has another page ("See more"). */
  hasMore?: boolean;
  /** V5.2: the quote this user message was sent as a reply to. */
  quote?: Quote }

/* Reopen-history ordering (question above answer, no reversal/dupes):
   sort by timestamp, then server id, then local sequence; question-
   before-answer is only the last tiebreak for legacy rows that share a
   timestamp and carry neither id nor seq. Rows without a timestamp
   keep their construction order (greeting/local stream placeholder). */
export function sortWidgetMsgs<T extends { role: string; id?: string; ts?: number; seq?: number }>(msgs: T[]): T[] {
  return msgs.map((m, i) => ({ m, i })).sort((a, b) => {
    const ta = typeof a.m.ts === "number" && Number.isFinite(a.m.ts) ? a.m.ts : null;
    const tb = typeof b.m.ts === "number" && Number.isFinite(b.m.ts) ? b.m.ts : null;
    if (ta !== null && tb !== null && ta !== tb) return ta - tb;
    if (ta !== null && tb !== null) {
      if (a.m.id && b.m.id && a.m.id !== b.m.id) return a.m.id < b.m.id ? -1 : 1;
      if (typeof a.m.seq === "number" && typeof b.m.seq === "number" && a.m.seq !== b.m.seq)
        return a.m.seq - b.m.seq;
      if (!a.m.id && !b.m.id && a.m.role !== b.m.role)
        return a.m.role === "user" ? -1 : 1;
    }
    return a.i - b.i;
  }).map(({ m }) => m);
}
/** Merge server history into whatever is already on screen (greeting,
   or a turn sent before history arrived): dedupe by server id, and a
   local copy of a restored message (same role+text, consumed one-to-
   one so legit repeats survive) never shows twice. The greeting
   placeholder (assistant, no id/ts) is dropped once real history
   exists. Result is stably sorted; a streaming placeholder stays last. */
export function mergeWidgetHistory<T extends { role: string; text: string; id?: string; ts?: number; seq?: number }>(
  prev: T[], restored: T[]): T[] {
  if (!restored.length) return prev;
  const seen = new Set<string>();
  const history = sortWidgetMsgs(restored).filter((m) => {
    if (!m.id) return true;
    if (seen.has(m.id)) return false;
    seen.add(m.id); return true;
  }).map((m, i) => (typeof m.seq === "number" ? m : { ...m, seq: i }));
  const unmatched = [...history];
  const local: T[] = [];
  /* A kept local message after a deduped one (the streaming answer
     placeholder) must sort after the server copy of its question, not
     by its earlier local stamp — floor its ts past the matched row. */
  let floorTs = -Infinity;
  prev.forEach((m, i) => {
    if (i === 0 && m.role === "assistant" && !m.id && typeof m.ts !== "number"
      && history.length) return; // greeting placeholder
    if (m.id && seen.has(m.id)) return;
    if (m.text) {
      /* Same message only if the server row is not older than the local
         send — an identical question asked again later is a new turn. */
      const hit = unmatched.findIndex((h) => h.role === m.role && h.text === m.text
        && (typeof m.ts !== "number" || typeof h.ts !== "number" || h.ts >= m.ts - 1000));
      if (hit >= 0) {
        const matched = unmatched.splice(hit, 1)[0];
        if (typeof matched.ts === "number") floorTs = Math.max(floorTs, matched.ts);
        return;
      }
    }
    if (typeof m.ts === "number" && m.ts <= floorTs) {
      floorTs += 1; local.push({ ...m, ts: floorTs });
    } else local.push(m);
  });
  return sortWidgetMsgs([...history, ...local]);
}
/** Append locally-sent messages with monotonic ts/seq stamps (a pair
   appended together gets question ts/seq, answer ts+1/seq+1), so a
   later history merge can never interleave or reverse the turn. */
export function appendWidgetMsgs<T extends { role: string; text: string; id?: string; ts?: number; seq?: number }>(
  prev: T[], additions: T[], now = Date.now()): T[] {
  let ts = now, seq = 0;
  for (const m of prev) {
    if (typeof m.ts === "number" && m.ts >= ts) ts = m.ts + 1;
    if (typeof m.seq === "number" && m.seq >= seq) seq = m.seq + 1;
  }
  return [...prev, ...additions.map((m) => ({ ...m, ts: ts++, seq: seq++ }))];
}

/** Keep equal to CURRENT_WIDGET_VERSION in src/app/modules/Developer/widget.version.ts (a test asserts it). The widget reports
 *  this to the chatbot so the developer console can show which build every shop is really running. */
/** Messenger-style swipe-to-reply motion: free travel to the arm
 *  point, then rubber-band resistance; release past threshold arms. */
export const SWIPE_REPLY_THRESHOLD = 52;
export const swipeReplyOffset = (dx: number): number => {
  if (!Number.isFinite(dx) || dx <= 0) return 0;
  if (dx <= SWIPE_REPLY_THRESHOLD) return dx;
  return SWIPE_REPLY_THRESHOLD + Math.min(24, (dx - SWIPE_REPLY_THRESHOLD) * 0.32);
};
export const swipeReplyArmed = (dx: number): boolean => dx >= SWIPE_REPLY_THRESHOLD;
export const WIDGET_VERSION = "6.6.3";
const API = process.env.NEXT_PUBLIC_CHATBOT_API_URL || "http://localhost:5200/api";
const CLIENT_KEY = process.env.NEXT_PUBLIC_CHATBOT_KEY || "";
const ACTIONS_PREVIEW = 3; // actions shown before the "More" button
/** Phase 7: one language normaliser for props/script attrs/server config —
 *  "bn", "bn-BD", "bangla" -> bn; "en", "en-US" -> en; anything else = auto. */
export const normaliseWidgetLanguage = (v: unknown): "" | "en" | "bn" => {
  const t = String(v || "").trim().toLowerCase();
  if (t.startsWith("bn") || t === "bangla" || t === "বাংলা") return "bn";
  if (t.startsWith("en") || t === "english") return "en";
  return "";
};


/** Widget theme (26 Dec 2026): icon/header/footer adopt the project theme
 *  colour automatically. Priority per colour: explicit prop/data attribute
 *  > per-client/settings colour from public-config > host page theme
 *  (meta theme-color / CSS variables, only when the server fell back to the
 *  business-type default) > business-type default (school green/blue,
 *  WebCraft plum/pink — resolved server-side, see Settings/theme.ts).
 *  Before config loads the CSS-variable fallbacks are neutral slate, so a
 *  school site never flashes the old fixed plum/pink launcher. */
export const normaliseThemeColor = (raw: unknown): string | null => {
  const s = String(raw ?? "").trim().toLowerCase();
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (!m) return null;
  const h = m[1];
  return "#" + (h.length === 3 ? h.split("").map((c) => c + c).join("") : h);
};
const rgbOf = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (rgb: number[]): string =>
  "#" + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
export const mixThemeColor = (hex: string, other: string, amount: number): string => {
  const a = rgbOf(normaliseThemeColor(hex) || "#111827");
  const b = rgbOf(normaliseThemeColor(other) || "#ffffff");
  return hexOf(a.map((v, i) => v + (b[i] - v) * amount));
};
export const deriveAccentColor = (primary: string): string => mixThemeColor(primary, "#ffffff", 0.32);
const alphaHex = (hex: string, alpha: number): string =>
  (normaliseThemeColor(hex) || "#111827") + Math.round(Math.max(0, Math.min(1, alpha)) * 255).toString(16).padStart(2, "0");
/** Host colour values may be hex, rgb()/hsl(), or a shadcn-style HSL triplet
 *  ("222 47% 11%") in a CSS variable. Anything else is ignored. */
export const parseHostThemeColor = (raw: unknown): string | null => {
  const s = String(raw ?? "").trim().toLowerCase();
  const hex = normaliseThemeColor(s);
  if (hex) return hex;
  const rgb = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/.exec(s);
  if (rgb) return hexOf([Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]);
  const hsl = /^(?:hsla?\()?\s*(\d{1,3}(?:\.\d+)?)(?:deg)?[\s,]+(\d{1,3}(?:\.\d+)?)%[\s,]+(\d{1,3}(?:\.\d+)?)%/.exec(s);
  if (hsl) {
    const h = (Number(hsl[1]) % 360) / 360, sat = Number(hsl[2]) / 100, lig = Number(hsl[3]) / 100;
    const f = (n: number) => {
      const k = (n + h * 12) % 12;
      return lig - sat * Math.min(lig, 1 - lig) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return hexOf([f(0) * 255, f(8) * 255, f(4) * 255]);
  }
  return null;
};
const HOST_PRIMARY_VARS = ["--chatbot-primary", "--primary", "--primary-color", "--color-primary",
  "--brand", "--brand-color", "--theme-primary", "--bs-primary"];
const HOST_ACCENT_VARS = ["--chatbot-accent", "--accent", "--accent-color", "--color-accent",
  "--secondary", "--theme-accent"];
/** Detect the host page's own theme (best-effort, never throws). */
export const detectHostTheme = (): { primary: string | null; accent: string | null } => {
  try {
    if (typeof document === "undefined") return { primary: null, accent: null };
    const cs = getComputedStyle(document.documentElement);
    const fromVars = (vars: string[]): string | null => {
      for (const v of vars) {
        const c = parseHostThemeColor(cs.getPropertyValue(v));
        if (c) return c;
      }
      return null;
    };
    const meta = document.querySelector('meta[name="theme-color"]')?.getAttribute("content");
    return {
      primary: fromVars(HOST_PRIMARY_VARS) || parseHostThemeColor(meta),
      accent: fromVars(HOST_ACCENT_VARS),
    };
  } catch { return { primary: null, accent: null }; }
};
export interface WidgetThemeLike {
  primary?: string; accent?: string; primarySource?: string; accentSource?: string;
}

/**
 * V4.5: built-in suggestion chips and menu items send a structured ROUTE
 * action alongside their label text, so the server routes by identifier —
 * before V4.5 the label alone was sent and "Track my shipment" was routed
 * as a product search. Free-typed (or spoken) text sends NO action; the
 * server phrase-matches it instead, so both paths land in the same flow.
 */
type ChipAction = "track_shipment" | "track_order" | "offers" | "shipping" | "gift" | "support" | "browse" | "menu" | "about" | "lead";
const CHIP_ACTION_BY_LABEL: Record<string, ChipAction> = {
  "Show me products": "browse", "পণ্য দেখান": "browse",
  "Shipping cost?": "shipping", "শিপিং খরচ কত?": "shipping",
  "Track my shipment": "track_shipment", "Track my parcel": "track_shipment", "আমার পার্সেল ট্র্যাক করুন": "track_shipment",
  "What offers are running?": "offers", "কোন অফার চলছে?": "offers",
  "Track my order": "track_order", "অর্ডার ট্র্যাক করুন": "track_order",
  "Talk to support": "support", "সাপোর্টে কথা বলুন": "support",
  "I want to send a gift": "gift",
  // V4.8 starter / contextual suggestions that have a structured route
  "Delivery charges": "shipping", "ডেলিভারি চার্জ কত?": "shipping", "Any offers running?": "offers",
};
const MENU_ACTION_BY_ID: Record<string, ChipAction> = {
  shop_categories: "browse", offers: "offers", track_order: "track_order",
  track_parcel: "track_shipment", shipping: "shipping", gift: "gift", support: "support",
};

const WIDGET_CSS = `
@keyframes cbPanelIn { from { opacity: 0; transform: translateY(16px) scale(.97); } to { opacity: 1; transform: translateY(0) scale(1); } }
@keyframes cbPanelOut { from { opacity: 1; transform: translateY(0) scale(1); } to { opacity: 0; transform: translateY(16px) scale(.97); } }
@keyframes cbFabIn { from { opacity: 0; transform: scale(.6); } to { opacity: 1; transform: scale(1); } }
@keyframes cbDot { 0%, 60%, 100% { transform: translateY(0); opacity: .35; } 30% { transform: translateY(-4px); opacity: 1; } }
.cb-scrollrow { scrollbar-width: none; -ms-overflow-style: none; }
.cb-scrollrow::-webkit-scrollbar { display: none; }
.cb-body::-webkit-scrollbar { width: 5px; }
.cb-body::-webkit-scrollbar-thumb { background: #d1d5db; border-radius: 99px; }
/* WhatsApp-style reply affordance — swipe-right / long-press only.
   No visible reply button/icon sits on any answer (owner, 26 Dec);
   the reply disc below reveals only while swiping. */
.cb-msgwrap { position: relative; touch-action: pan-y; }
.cb-swipebubble { position: relative; z-index: 1; will-change: transform; }
.cb-swipebubble.dragging { transition: none !important; user-select: none; -webkit-user-select: none; }
.cb-swipebubble.springing { transition: transform .42s cubic-bezier(.2,1.45,.32,1); }
.cb-swipeicon { position: absolute; left: 2px; top: 50%; z-index: 0; width: 30px; height: 30px;
  border-radius: 50%; display: flex; align-items: center; justify-content: center;
  background: var(--cb-primary-soft,#f1f5f9); color: var(--cb-primary,#111827); opacity: 0; pointer-events: none;
  transform: translateY(-50%) scale(.55) rotate(-28deg);
  transition: background .16s ease, color .16s ease, box-shadow .16s ease; }
.cb-swipeicon.armed { background: var(--cb-accent,#475569); color: #fff; box-shadow: 0 6px 16px var(--cb-accent-a38); }
@keyframes cbQuoteIn { from { opacity: 0; transform: translateY(8px) scale(.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
.cb-quotebar { animation: cbQuoteIn .24s cubic-bezier(.2,1.25,.32,1); }
/* Orbit/preset round — classy orbit launcher (WebCraft mobile orbit style):
   theme-coloured core disc (primary/accent CSS variables), tilted orbit ring, scatter discs.
   Fixed inside the viewport with safe-area insets so it never clips on
   notched phones; hover/tap scale; typing/unread pulse; reduced-motion. */
.cb-orbit { position: fixed; z-index: 9999; width: 62px; height: 62px; padding: 0;
  right: max(18px, env(safe-area-inset-right, 0px));
  bottom: max(18px, env(safe-area-inset-bottom, 0px));
  border: none; background: transparent; cursor: pointer; color: #fff;
  animation: cbFabIn .3s cubic-bezier(.21,1.02,.55,1.01);
  transition: transform .18s ease; -webkit-tap-highlight-color: transparent; }
.cb-orbit:hover { transform: scale(1.08); }
.cb-orbit:active { transform: scale(.94); }
.cb-orbit:focus-visible { outline: 3px solid var(--cb-accent,#475569); outline-offset: 4px; border-radius: 50%; }
.cb-orbit-core { position: absolute; inset: 5px; border-radius: 50%;
  background: radial-gradient(circle at 32% 28%, var(--cb-accent,#475569) 0%, var(--cb-primary,#111827) 52%, var(--cb-primary-dark,#030712) 100%);
  border: 1px solid rgba(255,255,255,.28);
  box-shadow: 0 12px 30px var(--cb-primary-a45), 0 3px 10px var(--cb-primary-dark-a35), inset 0 1px 0 rgba(255,255,255,.35);
  display: flex; align-items: center; justify-content: center; }
.cb-orbit-ring { position: absolute; inset: 0; border-radius: 50%;
  border: 1.5px solid var(--cb-accent-a55); border-top-color: var(--cb-accent-a8);
  transform: rotate(-18deg) scaleY(.92); pointer-events: none;
  animation: cbOrbitSpin 14s linear infinite; }
.cb-orbit-disc { position: absolute; border-radius: 50%; pointer-events: none;
  box-shadow: 0 2px 6px var(--cb-primary-dark-a35), inset 0 1px 0 rgba(255,255,255,.5); }
.cb-orbit-disc--a { width: 10px; height: 10px; top: -2px; right: 8px; background: var(--cb-accent,#475569); }
.cb-orbit-disc--b { width: 7px; height: 7px; bottom: 4px; left: -2px; background: var(--cb-accent-light,#94a3b8); }
.cb-orbit-disc--c { width: 5px; height: 5px; top: 14px; left: -4px; background: #fff; border: 1px solid var(--cb-primary-a35); }
.cb-orbit-badge { position: absolute; top: -3px; right: -3px; min-width: 20px; height: 20px;
  padding: 0 5px; border-radius: 999px; background: var(--cb-accent,#475569); color: #fff;
  border: 2px solid #fff; font-size: 11px; font-weight: 700; line-height: 16px;
  text-align: center; box-shadow: 0 3px 8px var(--cb-primary-dark-a35); }
.cb-orbit--typing .cb-orbit-core { animation: cbOrbitPulse 1.1s ease-in-out infinite; }
.cb-orbit--unread .cb-orbit-ring { animation: cbOrbitSpin 3.5s linear infinite; border-color: var(--cb-accent-a85); border-top-color: var(--cb-accent-a15); }
@keyframes cbOrbitSpin { from { transform: rotate(-18deg) scaleY(.92); } to { transform: rotate(342deg) scaleY(.92); } }
@keyframes cbOrbitPulse { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.07); } }
.cb-preset-row { padding: 8px 12px 10px; background: #fff; } .cb-preset { flex: none; }
.cb-preset { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--cb-accent-border,#e2e8f0);
  background: linear-gradient(180deg,#fff,var(--cb-accent-soft,#f8fafc)); color: var(--cb-primary,#111827); border-radius: 999px;
  padding: 6px 12px; font-size: 12.5px; font-weight: 600; cursor: pointer; white-space: nowrap;
  transition: transform .15s ease, box-shadow .15s ease; }
.cb-preset:hover { transform: translateY(-1px); box-shadow: 0 4px 12px var(--cb-accent-a18); }
.cb-preset:active { transform: scale(.96); }
.cb-preset:focus-visible { outline: 2px solid var(--cb-accent,#475569); outline-offset: 2px; }
.cb-quick { display:inline-flex; align-items:center; gap:6px; flex:none; border:1px solid var(--cb-accent-border,#e2e8f0);
  background:linear-gradient(180deg,#fff,var(--cb-accent-soft,#f8fafc)); color:var(--cb-primary,#111827);
  border-radius:999px; padding:7px 13px; font-size:12.5px; font-weight:600; cursor:pointer; white-space:nowrap;
  box-shadow:0 2px 8px rgba(15,23,42,.06); transition:transform .15s ease, box-shadow .15s ease; }
.cb-quick:hover { transform:translateY(-1px); box-shadow:0 4px 12px var(--cb-accent-a18); }
.cb-quick:active { transform:scale(.96); }
.cb-quick:focus-visible { outline:2px solid var(--cb-accent,#475569); outline-offset:2px; }
.cb-quick--primary { background:var(--cb-accent,#475569); border-color:transparent; color:#fff;
  box-shadow:0 4px 14px var(--cb-accent-a35); }
/* Quick-message / preset / action rows: one scrollable line; on large
   devices overflow gets prev/next buttons (small devices swipe). */
.cb-scrollwrap { display: flex; align-items: center; gap: 4px; }
.cb-scrollwrap > .cb-scrollrow { flex: 1; min-width: 0; }
.cb-scrollnav { display: none; }
@media (min-width: 768px) {
  .cb-scrollnav { display: flex; flex: none; width: 28px; height: 28px; border-radius: 50%;
    border: 1px solid #d8dee7; background: #fff; color: #374151; cursor: pointer;
    align-items: center; justify-content: center; font-size: 15px; line-height: 1; padding: 0;
    box-shadow: 0 2px 6px rgba(0,0,0,.08); }
  .cb-scrollnav:hover:not(:disabled) { border-color: var(--cb-accent,#475569); color: var(--cb-accent,#475569); }
  .cb-scrollnav:disabled { opacity: .35; cursor: default; box-shadow: none; }
}
/* WhatsApp-style voice recording bar: pulsing red dot, timer,
   animated waveform, cancel / stop-and-send. */
.cb-recbar { display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0;
  background: #fff1f2; border: 1px solid #fecdd3; border-radius: 999px; padding: 7px 12px; }
.cb-recdot { flex: none; width: 11px; height: 11px; border-radius: 50%; background: #e11d48;
  animation: cbRecPulse 1.1s ease-in-out infinite; }
@keyframes cbRecPulse { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: .45; transform: scale(.8); } }
.cb-rectime { flex: none; font-size: 13px; font-weight: 700; color: #9f1239; font-variant-numeric: tabular-nums; }
.cb-recwave { display: flex; align-items: center; gap: 2.5px; flex: 1; min-width: 0; overflow: hidden; height: 22px; }
.cb-recwave i { flex: none; width: 3px; border-radius: 99px; background: #f43f5e; display: block;
  animation: cbRecWave .9s ease-in-out infinite; }
@keyframes cbRecWave { 0%,100% { transform: scaleY(.35); } 50% { transform: scaleY(1); } }
.cb-recbtn { flex: none; width: 36px; height: 36px; border-radius: 50%; border: 1px solid #d8dee7;
  background: #fff; color: #374151; cursor: pointer; display: flex; align-items: center;
  justify-content: center; font-size: 15px; padding: 0; }
.cb-recbtn.send { border: none; color: #fff; box-shadow: 0 4px 12px rgba(0,0,0,.2); }
/* Very small language switch in the chat footer (not on the voice
   button): one tiny pill showing the language it switches TO. */
.cb-langswitch { flex: none; border: 1px solid #e5e7eb; background: #fff; color: #6b7280;
  border-radius: 999px; padding: 1px 8px; font-size: 10px; font-weight: 700; line-height: 1.7;
  cursor: pointer; }
.cb-langswitch:hover { border-color: var(--cb-accent,#475569); color: var(--cb-accent,#475569); }
/* Host fonts must not leak into the body/controls: Nunito (Latin) +
   Noto Sans Bengali (Bengali). Header/footer use .cb-chrome Galada. */
[data-chatbot-widget], [data-chatbot-widget] button, [data-chatbot-widget] input,
[data-chatbot-widget] textarea, [data-chatbot-widget] select {
  font-family: 'Nunito', 'Noto Sans Bengali', system-ui, -apple-system, 'Segoe UI', sans-serif; }
/* Host sites may set white text (dark theme) — never inherit it into
   the composer: white field, black typed text, readable grey hint. */
.cb-input { font-family: inherit; background: #fff !important; color: #111 !important;
  -webkit-text-fill-color: #111; caret-color: #111; color-scheme: light; }
.cb-input::placeholder { color: #6b7280 !important; opacity: 1;
  -webkit-text-fill-color: #6b7280; }
.cb-input:focus { border-color: var(--cb-accent,#475569) !important;
  box-shadow: 0 0 0 3px var(--cb-accent-a16); }
/* Composer scrollbar: NO bar while the textarea grows through its
   first 5 lines. Only when content passes 5 lines and the box itself
   starts scrolling (.composer-scrollable, set by the auto-height
   effect) does a very thin 4px bar appear. overflow-y stays auto, so
   wheel/touch scrolling works either way — only the bar is gated. */
.cb-input { scrollbar-width: none; -ms-overflow-style: none; }
.cb-input::-webkit-scrollbar { width: 0; height: 0; }
.cb-input.composer-scrollable { scrollbar-width: thin;
  scrollbar-color: var(--cb-accent-a45) transparent; }
.cb-input.composer-scrollable::-webkit-scrollbar { width: 4px; }
.cb-input.composer-scrollable::-webkit-scrollbar-thumb {
  background: var(--cb-accent-a45); border-radius: 99px; }
.cb-input.composer-scrollable::-webkit-scrollbar-track { background: transparent; }
.cb-newbelow { position: absolute; left: 50%; transform: translateX(-50%); bottom: 104px; z-index: 6;
  display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 7px 14px;
  border-radius: 999px; border: 1px solid rgba(0,0,0,.08); cursor: pointer; font: inherit;
  font-size: 12.5px; font-weight: 700; color: #fff; box-shadow: 0 8px 22px rgba(0,0,0,.22); }
.cb-pkgconclude { margin: 8px 0 0 38px; display: grid; gap: 8px; }
.cb-pkgconclude p { margin: 0; font-size: 13px; line-height: 1.55; color: #374151; }
.cb-reference { font-size: 11.5px; color: #6b7280; margin: 6px 0 0 38px; line-height: 1.5; }
.cb-reference a { color: var(--cb-accent,#475569); font-weight: 700; text-decoration: underline; text-underline-offset: 2px; overflow-wrap: anywhere; }
.cb-rich { white-space: pre-wrap; overflow-wrap: anywhere; }
.cb-rich-bullet { display: flex; gap: 7px; align-items: flex-start; margin-top: 3px; }
.cb-rich-bullet > span:first-child { color: var(--cb-accent,#475569); font-weight: 900; }
.cb-msgrow { display: flex; align-items: flex-start; gap: 8px; max-width: 94%; }
.cb-msgrow.user { flex-direction: row-reverse; align-self: flex-end; }
.cb-msgrow.assistant { align-self: flex-start; }
.cb-turnavatar { flex: none; width: 30px; height: 30px; margin-top: 2px; border-radius: 50%; display: flex;
  align-items: center; justify-content: center; font-size: 12px; font-weight: 900; color: #fff;
  background: linear-gradient(140deg,var(--cb-primary,#111827),var(--cb-accent,#475569)); box-shadow: 0 4px 12px var(--cb-primary-a28); }
.cb-turnavatar.user { background: linear-gradient(140deg,#374151,#111827); }
button.cb-turnavatar { border: none; padding: 0; cursor: pointer; font-family: inherit; }
button.cb-headavatar { border: none; padding: 0; cursor: pointer; }
/* Avatar profile modal (bot summary / your name+bio, modal only). */
.cb-profileoverlay { position: absolute; inset: 0; z-index: 20; display: flex;
  align-items: center; justify-content: center; padding: 18px;
  background: var(--cb-primary-dark-a45); backdrop-filter: blur(3px); }
.cb-profilecard { position: relative; width: 100%; max-width: 300px; background: #fff;
  border-radius: 18px; padding: 22px 18px 18px; text-align: center; color: #1f2937;
  box-shadow: 0 24px 60px rgba(0,0,0,.35); animation: cbPanelIn .22s ease-out; }
.cb-profileavatar { width: 64px; height: 64px; margin: 0 auto 10px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center; font-size: 26px;
  font-weight: 900; color: #fff; background: linear-gradient(140deg,var(--cb-primary,#111827),var(--cb-accent,#475569));
  box-shadow: 0 10px 24px var(--cb-primary-a35); }
.cb-profileavatar.user { background: linear-gradient(140deg,#374151,#111827); }
.cb-profilename { font-size: 17px; font-weight: 800; color: #111827; line-height: 1.3;
  overflow-wrap: anywhere; }
.cb-profilebio { font-size: 13px; line-height: 1.55; color: #4b5563; margin-top: 6px;
  white-space: pre-wrap; overflow-wrap: anywhere; }
.cb-profileclose { position: absolute; top: 8px; right: 8px; width: 28px; height: 28px;
  border-radius: 50%; border: 1px solid #e5e7eb; background: #fff; color: #374151;
  cursor: pointer; font-size: 14px; line-height: 1; padding: 0; }
.cb-profilepen { position: absolute; top: 8px; left: 8px; width: 28px; height: 28px;
  border-radius: 50%; border: 1px solid var(--cb-accent-border,#e2e8f0); background: var(--cb-accent-soft,#f8fafc); color: var(--cb-accent,#475569);
  cursor: pointer; display: flex; align-items: center; justify-content: center; padding: 0; }
.cb-profilefield { display: block; text-align: left; font-size: 11.5px; font-weight: 700;
  color: #6b7280; margin-top: 10px; }
.cb-profilefield input, .cb-profilefield textarea { width: 100%; box-sizing: border-box;
  margin-top: 4px; border: 1px solid #d8dee7; border-radius: 10px; padding: 8px 10px;
  font-size: 14px; background: #fff; color: #111; outline: none; resize: none; }
.cb-profilefield input:focus, .cb-profilefield textarea:focus { border-color: var(--cb-accent,#475569);
  box-shadow: 0 0 0 3px var(--cb-accent-a16); }
.cb-profilemeta { font-size: 11px; color: #9ca3af; margin-top: 6px; text-align: right; }
.cb-profileerr { font-size: 12px; color: #b91c1c; margin-top: 6px; }
.cb-profilebtns { display: flex; gap: 8px; justify-content: center; margin-top: 14px; }
.cb-profilebtns button { border-radius: 999px; padding: 7px 18px; font-size: 13px;
  font-weight: 700; cursor: pointer; border: 1px solid #d8dee7; background: #fff; color: #374151; }
.cb-profilebtns button.primary { border: none; color: #fff; background: var(--cb-accent,#475569); }
/* Header/footer keep the earlier Galada heading style; only the
   conversation body uses Nunito + Noto Sans Bengali. */
.cb-chrome, .cb-chrome button, .cb-chrome a {
  font-family: 'Galada', 'Noto Sans Bengali', 'Nunito', sans-serif !important; }
.cb-footer { background: linear-gradient(180deg,#fff,var(--cb-accent-soft,#f8fafc));
  border-top: 1px solid var(--cb-accent-border,#e2e8f0); }
.cb-cardswipe { position: relative; touch-action: pan-y; max-width: 92%; }
.cb-cardswipe > article, .cb-cardswipe > .cb-productcard { position: relative; z-index: 1; will-change: transform; }
.cb-cardswipe .dragging { transition: none !important; user-select: none; -webkit-user-select: none; }
.cb-cardswipe .springing { transition: transform .42s cubic-bezier(.2,1.45,.32,1); }
.cb-leadprompt { margin-top: 8px; border: 1px solid var(--cb-accent-border,#e2e8f0); background: var(--cb-accent-soft,#f8fafc);
  border-radius: 14px; padding: 10px 12px; max-width: 92%; }
@media (prefers-reduced-motion: reduce) {
  .cb-recdot, .cb-recwave i { animation: none !important; }
  .cb-orbit, .cb-orbit-ring, .cb-orbit-core, .cb-preset { animation: none !important; transition: none !important; }
  .cb-orbit:hover, .cb-orbit:active, .cb-preset:hover, .cb-preset:active { transform: none; }
  .cb-swipebubble.springing, .cb-cardswipe .springing, .cb-quotebar { transition: none !important; animation: none !important; }
}
`;

const s: Record<string, React.CSSProperties> = {
  fab: { position: "fixed", right: 20, bottom: 20, zIndex: 9999, width: 58, height: 58, borderRadius: "50%", border: "none", color: "#fff", fontSize: 25, cursor: "pointer", boxShadow: "0 10px 28px rgba(0,0,0,.30)", display: "flex", alignItems: "center", justifyContent: "center", animation: "cbFabIn .25s ease-out", transition: "transform .15s ease" },
  // V5.2: taller window (660px desktop, was 560) — capped by the viewport
  // so small screens keep the full-screen-ish behaviour (panel bottom is
  // 88px, so 100dvh - 108px also leaves a 20px top margin).
  panel: { position: "fixed", right: 20, bottom: 88, zIndex: 9999, width: 380, maxWidth: "calc(100vw - 32px)", height: 660, maxHeight: "calc(100dvh - 108px)", display: "flex", flexDirection: "column", background: "#fff", borderRadius: 20, boxShadow: "0 24px 60px rgba(0,0,0,.30), 0 4px 16px rgba(0,0,0,.12)", overflow: "hidden", overscrollBehavior: "contain", fontFamily: "'Nunito', 'Noto Sans Bengali', system-ui, -apple-system, 'Segoe UI', sans-serif", lineHeight: 1.6, transformOrigin: "bottom right" },
  header: { color: "#fff", padding: "14px 16px", display: "flex", alignItems: "center", gap: 10, fontFamily: "'Galada', 'Noto Sans Bengali', 'Nunito', sans-serif" },
  avatar: { width: 38, height: 38, borderRadius: "50%", background: "rgba(255,255,255,.18)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 19, flexShrink: 0 },
  headerTitle: { fontFamily: "'Galada', 'Noto Sans Bengali', 'Nunito', sans-serif", fontWeight: 400, fontSize: 19, lineHeight: 1.2 },
  headerSub: { fontFamily: "'Galada', 'Noto Sans Bengali', 'Nunito', sans-serif", fontSize: 13, opacity: 0.92, display: "flex", alignItems: "center", gap: 5, marginTop: 1 },
  dot: { width: 7, height: 7, borderRadius: "50%", background: "#4ade80", display: "inline-block" },
  closeBtn: { marginLeft: "auto", background: "rgba(255,255,255,.15)", border: "none", color: "#fff", width: 28, height: 28, borderRadius: "50%", cursor: "pointer", fontSize: 15, lineHeight: 1, flexShrink: 0 },
  body: { flex: 1, overflowY: "auto", overscrollBehavior: "contain", padding: "14px 12px", display: "flex", flexDirection: "column", gap: 10, background: "linear-gradient(180deg,#f8fafc,#f1f5f9)" },
  user: { alignSelf: "flex-end", color: "#fff", padding: "10px 14px", borderRadius: "18px 18px 4px 18px", maxWidth: "85%", whiteSpace: "pre-wrap", fontSize: 13.5, lineHeight: 1.45, boxShadow: "0 2px 8px rgba(0,0,0,.12)" },
  bot: { alignSelf: "flex-start", background: "#fff", border: "1px solid #e8edf2", padding: "10px 14px", borderRadius: "18px 18px 18px 4px", maxWidth: "88%", whiteSpace: "pre-wrap", fontSize: 13.5, lineHeight: 1.5, color: "#1f2937", boxShadow: "0 2px 8px rgba(0,0,0,.05)" },
  card: { display: "flex", gap: 10, background: "#fff", border: "1px solid #e8edf2", borderRadius: 14, padding: 10, marginTop: 6, alignItems: "center", boxShadow: "0 2px 8px rgba(0,0,0,.05)" },
  price: { fontWeight: 700, color: "#111827" },
  compare: { textDecoration: "line-through", color: "#9ca3af", fontWeight: 400, fontSize: 12, marginLeft: 6 },
  badgeIn: { fontSize: 10.5, fontWeight: 600, color: "#15803d", background: "#dcfce7", borderRadius: 999, padding: "1px 7px", marginLeft: 6 },
  badgeOut: { fontSize: 10.5, fontWeight: 600, color: "#b91c1c", background: "#fee2e2", borderRadius: 999, padding: "1px 7px", marginLeft: 6 },
  // V5.2: the quoted snippet rendered inside a sent user bubble.
  quoteInBubble: { borderLeft: "3px solid rgba(255,255,255,.75)", background: "rgba(0,0,0,.14)", borderRadius: 6, padding: "5px 8px", marginBottom: 6, fontSize: 12, lineHeight: 1.35, opacity: 0.95, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" },
  quoteInBubbleBot: { borderLeft: "3px solid #c3ccd8", background: "#f1f5f9", borderRadius: 6, padding: "5px 8px", marginBottom: 6, fontSize: 12, lineHeight: 1.35, color: "#4b5563", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" },
  // V5.2: the pending-quote bar above the input (snippet + ✕ cancel).
  quoteBar: { display: "flex", alignItems: "center", gap: 8, margin: "8px 12px 0", padding: "7px 10px", background: "#f1f5f9", border: "1px solid #e2e8f0", borderLeft: "3px solid #94a3b8", borderRadius: 8, fontSize: 12.5, color: "#374151" },
  quoteBarText: { flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  quoteCancel: { border: "none", background: "transparent", color: "#6b7280", fontSize: 14, cursor: "pointer", lineHeight: 1, padding: 2, flexShrink: 0 },
  // V5.2: "See more" — the next page of the listing above it.
  seeMore: { alignSelf: "center", marginTop: 8, border: "1px solid #d8dee7", background: "#fff", color: "#111827", borderRadius: 999, padding: "6px 16px", fontSize: 12.5, fontWeight: 600, cursor: "pointer", boxShadow: "0 2px 6px rgba(0,0,0,.06)" },
  actionRow: { display: "flex", flexWrap: "nowrap", gap: 6, padding: "8px 12px 0", background: "#fff", overflowX: "auto", alignItems: "center" },
  action: { border: "1px solid #d8dee7", background: "#fff", color: "#111827", borderRadius: 999, padding: "6px 12px", fontSize: 12.5, cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0, textAlign: "left" },
  moreBtn: { border: "1px dashed #c3ccd8", background: "#f8fafc", color: "#374151", borderRadius: 999, padding: "6px 12px", fontSize: 12.5, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0 },
  quickRow: { display: "flex", flexWrap: "nowrap", gap: 6, padding: "8px 12px 10px", background: "#fff", overflowX: "auto" },
  quick: { border: "1px solid #d8dee7", background: "#fff", color: "#374151", borderRadius: 999, padding: "5px 11px", fontSize: 12, cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0 },
  addCart: { marginTop: 6, border: "none", color: "#fff", borderRadius: 999, padding: "5px 12px", fontSize: 11.5, fontWeight: 600, cursor: "pointer" },
  notify: { marginTop: 6, marginLeft: 6, border: "1px solid #d8dee7", background: "#fff", color: "#374151", borderRadius: 999, padding: "5px 12px", fontSize: 11.5, cursor: "pointer" },
  mirrorCard: { background: "#fff", border: "1px solid #e8edf2", borderRadius: 14, overflow: "hidden", marginTop: 6, boxShadow: "0 2px 8px rgba(0,0,0,.05)", maxWidth: "92%" },
  mirrorImg: { width: "100%", height: 120, objectFit: "cover", display: "block" },
  mirrorBody: { padding: "10px 12px", fontSize: 13, color: "#1f2937" },
  mirrorName: { fontWeight: 700, fontSize: 13.5, color: "#111827", lineHeight: 1.35 },
  mirrorTag: { color: "#6b7280", fontSize: 12, lineHeight: 1.45, marginTop: 2 },
  mirrorFeat: { margin: "6px 0 0", paddingLeft: 16, fontSize: 12, lineHeight: 1.5, color: "#374151" },
  mirrorCta: { display: "inline-block", marginTop: 8, marginRight: 6, color: "#fff", borderRadius: 999, padding: "5px 12px", fontSize: 11.5, fontWeight: 600, textDecoration: "none" },
  mirrorDemo: { display: "inline-block", marginTop: 8, border: "1px solid #d8dee7", background: "#fff", color: "#374151", borderRadius: 999, padding: "5px 12px", fontSize: 11.5, fontWeight: 600, textDecoration: "none" },
  checkout: { alignSelf: "flex-start", marginTop: 8, color: "#fff", borderRadius: 999, padding: "8px 16px", fontSize: 13, fontWeight: 600, textDecoration: "none", boxShadow: "0 4px 12px rgba(0,0,0,.18)" },
  inputRow: { display: "flex", gap: 6, padding: "8px 10px 10px", borderTop: "1px solid #edf0f4", background: "#fff", alignItems: "flex-end", flexShrink: 0 },
  // Enter = send, Shift+Enter = line break. Auto-height to 5 lines,
  // then the textarea scrolls. 16px: iOS Safari zooms below that.
  input: { flex: "1 1 90px", border: "1px solid #d8dee7", borderRadius: 20, padding: "9px 14px", fontSize: 16, lineHeight: 1.4, outline: "none", minWidth: 0, background: "#fff", color: "#111", caretColor: "#111", colorScheme: "light", resize: "none", boxSizing: "border-box", maxHeight: 132, overflowY: "auto", fontFamily: "inherit" },
  iconBtn: { background: "#eef2f7", border: "1px solid #cfd6df", color: "#1f2937", width: 38, height: 38, borderRadius: "50%", cursor: "pointer", fontSize: 16, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: 0 },
  send: { color: "#fff", border: "none", borderRadius: "50%", width: 40, height: 40, cursor: "pointer", fontSize: 16, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 4px 12px rgba(0,0,0,.20)" },
};

/** One-line scrollable row (quick messages / presets / actions) with
 *  prev/next overflow buttons on large devices; swipe on small. */
function ScrollRow({ children, style, label }: {
  children: React.ReactNode; style?: React.CSSProperties; label?: string;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);
  const sync = () => {
    const el = rowRef.current; if (!el) return;
    setCanPrev(el.scrollLeft > 4);
    setCanNext(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  };
  useEffect(() => {
    sync();
    const el = rowRef.current; if (!el) return;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    ro?.observe(el);
    window.addEventListener("resize", sync);
    return () => { ro?.disconnect(); window.removeEventListener("resize", sync); };
  }, [children]);
  const page = (dir: -1 | 1) => {
    const el = rowRef.current; if (!el) return;
    el.scrollBy({ left: dir * Math.max(140, el.clientWidth * 0.7), behavior: "smooth" });
  };
  const overflow = canPrev || canNext;
  return (
    <div className="cb-scrollwrap" style={style}>
      {overflow ? <button type="button" className="cb-scrollnav" disabled={!canPrev}
        aria-label={label ? `Previous ${label}` : "Previous"} onClick={() => page(-1)}>‹</button> : null}
      <div ref={rowRef} className="cb-scrollrow" onScroll={sync}
        style={{ display: "flex", flexWrap: "nowrap", overflowX: "auto", gap: 6, alignItems: "center" }}>
        {children}
      </div>
      {overflow ? <button type="button" className="cb-scrollnav" disabled={!canNext}
        aria-label={label ? `Next ${label}` : "Next"} onClick={() => page(1)}>›</button> : null}
    </div>
  );
}

export default function ChatWidget({ clientKey = CLIENT_KEY, apiUrl = API, shopJwt: shopJwtProp, show, title, greeting, primaryColor, accentColor, defaultLanguage }: {
  clientKey?: string; apiUrl?: string;
  /** V3.1 (§2): the shop user's JWT, passed by the shop's server layout (its access token lives in an httpOnly cookie that client JS cannot read). Preferred over the localStorage fallback below. */ shopJwt?: string;
  /** V3.2: resolved shop SiteSettings, passed by the shop's server layout from getPublicSettings(). Every prop is optional — when a prop is absent the widget uses the chatbot service's own resolved config (GET /api/license/public-config, which now carries the same public settings), then built-in defaults. `show={false}` renders nothing. */
  show?: boolean; title?: string; greeting?: string; primaryColor?: string; accentColor?: string; defaultLanguage?: string;
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [licenceState, setLicenceState] = useState<any>(null);
  const [open, setOpen] = useState(false);
  // V4.4 animation: the panel stays mounted while the close animation runs.
  const [renderPanel, setRenderPanel] = useState(false);
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [serverCfg, setServerCfg] = useState<{ title?: string; greeting?: string; primaryColor?: string; accentColor?: string; theme?: WidgetThemeLike; defaultLanguage?: string }>({});
  const effTitle = title || serverCfg.title || "Chat with us";
  // Theme: prop > settings/host-site theme from public-config > host PAGE
  // theme (only over a business-type default) > business-type default.
  const [hostTheme] = useState(detectHostTheme);
  const serverTheme = serverCfg.theme;
  const themePrimary = normaliseThemeColor(serverTheme?.primary);
  const themeAccent = normaliseThemeColor(serverTheme?.accent);
  const effColor = normaliseThemeColor(primaryColor)
    || (themePrimary && serverTheme?.primarySource !== "business-default" ? themePrimary : null)
    || (!serverTheme ? normaliseThemeColor(serverCfg.primaryColor) : null)
    || hostTheme.primary
    || themePrimary
    || "#111827";
  const effAccent = normaliseThemeColor(accentColor)
    || (themeAccent && serverTheme?.accentSource !== "business-default" && serverTheme?.accentSource !== "derived" ? themeAccent : null)
    || (!serverTheme ? normaliseThemeColor(serverCfg.accentColor) : null)
    || hostTheme.accent
    || (effColor === themePrimary ? themeAccent : null)
    || deriveAccentColor(effColor);
  const themeVars = {
    "--cb-primary": effColor,
    "--cb-accent": effAccent,
    "--cb-primary-dark": mixThemeColor(effColor, "#000000", 0.55),
    "--cb-accent-light": mixThemeColor(effAccent, "#ffffff", 0.35),
    "--cb-accent-border": mixThemeColor(effAccent, "#ffffff", 0.72),
    "--cb-accent-soft": mixThemeColor(effAccent, "#ffffff", 0.93),
    "--cb-primary-soft": mixThemeColor(effColor, "#ffffff", 0.92),
    "--cb-accent-a8": alphaHex(effAccent, 0.08), "--cb-accent-a15": alphaHex(effAccent, 0.15),
    "--cb-accent-a16": alphaHex(effAccent, 0.16), "--cb-accent-a18": alphaHex(effAccent, 0.18),
    "--cb-accent-a38": alphaHex(effAccent, 0.38), "--cb-accent-a45": alphaHex(effAccent, 0.45),
    "--cb-accent-a55": alphaHex(effAccent, 0.55), "--cb-accent-a85": alphaHex(effAccent, 0.85),
    "--cb-primary-a28": alphaHex(effColor, 0.28), "--cb-primary-a35": alphaHex(effColor, 0.35),
    "--cb-primary-a45": alphaHex(effColor, 0.45),
    "--cb-primary-dark-a35": alphaHex(mixThemeColor(effColor, "#000000", 0.55), 0.35),
    "--cb-primary-dark-a45": alphaHex(mixThemeColor(effColor, "#000000", 0.55), 0.45),
  } as React.CSSProperties;
  const propLang = normaliseWidgetLanguage(defaultLanguage);
  /* Footer language switch (visitor's own choice) wins for sending;
     reply script drives the chrome labels per answer. */
  const [manualLang, setManualLang] = useState<"" | "en" | "bn">("");
  const effLang = manualLang || propLang || normaliseWidgetLanguage(serverCfg.defaultLanguage);
  const [chatScript, setChatScript] = useState<ReplyScript | null>(null);
  const chromeScript: ReplyScript = chatScript || (effLang === "bn" ? "bn" : "en");
  const bnChrome = chromeScript === "bn";
  const t3 = (en: string, bn: string, roman: string) =>
    chromeScript === "bn" ? bn : chromeScript === "banglish" ? roman : en;
  const effGreeting = conciseGreeting(
    greeting || serverCfg.greeting
      || (effLang === "bn" ? "হ্যালো! পণ্য, প্যাকেজ বা দাম সম্পর্কে জিজ্ঞেস করুন।"
        : "Hi! Ask about products, packages or pricing."),
    effLang === "bn" ? "bn" : "en");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [quick, setQuick] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // V4.7: the session id is persisted in localStorage (per clientKey), so
  // reopening the widget — or reloading the page — RESUMES the same
  // server-side session, including its conversation memory (products in
  // focus, flows in progress, history). Before V4.7 the id lived only in
  // component state and every reload started a brand-new session.
  const sessionKey = `chatbot_session:${clientKey}`;
  const [sessionId, setSessionId] = useState<string | undefined>(() => { try { return localStorage.getItem(sessionKey) || undefined; } catch { return undefined; } });
  useEffect(() => { try { if (sessionId) localStorage.setItem(sessionKey, sessionId); } catch { /* storage unavailable */ } }, [sessionId, sessionKey]);
  const [imageEnabled, setImageEnabled] = useState(false);
  const [stockAlertsEnabled, setStockAlertsEnabled] = useState(false);
  const [shoppingEnabled, setShoppingEnabled] = useState(false);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [presetLines, setPresetLines] = useState<PresetLine[]>([]);
  const [clientUrls, setClientUrls] = useState<any>(null);
  const [unread, setUnread] = useState(0);
  // V4.4: per-reply actions, single-row layout. V5.2: the hamburger "Menu" button
  // and its open/closed state are GONE — the standing menu items and the
  // latest reply's actions share the one inline row below the messages.
  const [actionsExpanded, setActionsExpanded] = useState(false);
  const [lastActions, setLastActions] = useState<MenuItem[]>([]);
  // V5.2: WhatsApp-style reply-to — the message the NEXT send quotes.
  const [replyTo, setReplyTo] = useState<Quote | null>(null);
  const [expandedCards, setExpandedCards] = useState<Record<number, boolean>>({});
  const [dismissedLead, setDismissedLead] = useState<Record<number, boolean>>({});
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const fabRef = useRef<HTMLButtonElement>(null);
  /* True only once the composer content passes 5 lines and the box
     scrolls — gates the very thin scrollbar (hidden before that). */
  const [inputScrollable, setInputScrollable] = useState(false);
  /* Avatar profile modal: bot avatar -> bot/WebCraft summary (this
     client's title/greeting); user avatar -> your name+bio, edited
     with the pen, kept in localStorage, shown ONLY in this modal. */
  const [profileModal, setProfileModal] = useState<null | "bot" | "user">(null);
  const [profile, setProfile] = useState<{ name: string; bio: string }>({ name: "", bio: "" });
  const [profileEditing, setProfileEditing] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftBio, setDraftBio] = useState("");
  const [profileErr, setProfileErr] = useState("");
  const profileKey = `chatbot_user_profile:${clientKey}`;
  useEffect(() => {
    try {
      const raw = localStorage.getItem(profileKey);
      if (raw) { const j = JSON.parse(raw);
        setProfile({ name: String(j?.name || ""), bio: String(j?.bio || "") }); }
    } catch { /* storage unavailable: modal still works in memory */ }
  }, [profileKey]);
  const wordCount = (v: string) => (v.trim() ? v.trim().split(/\s+/).length : 0);
  const openProfile = (who: "bot" | "user") => {
    setProfileEditing(false); setProfileErr("");
    setDraftName(profile.name); setDraftBio(profile.bio);
    setProfileModal(who);
  };
  const saveProfile = () => {
    const name = draftName.trim().slice(0, 60), bio = draftBio.trim();
    if (wordCount(name) + wordCount(bio) > 20) {
      setProfileErr(t3("Name + bio together can be at most 20 words.",
        "নাম ও বায়ো মিলিয়ে সর্বোচ্চ ২০ শব্দ।",
        "Naam o bio miliye sorbochcho 20 shobdo."));
      return;
    }
    setProfile({ name, bio }); setProfileEditing(false); setProfileErr("");
    try { localStorage.setItem(profileKey, JSON.stringify({ name, bio })); } catch { /* noop */ }
  };
  useEffect(() => {
    if (!profileModal) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setProfileModal(null); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [profileModal]);
  // V5.3: the VISUAL viewport (shrinks when the on-screen keyboard opens). On phones the panel fills it, so the input
  // row — and the attach button in it — is always pinned above the keyboard instead of being squeezed out.
  const [vp, setVp] = useState({ w: 1024, h: 800, top: 0 });
  useEffect(() => {
    const upd = () => { const v = window.visualViewport; setVp({ w: window.innerWidth, h: Math.round(v?.height ?? window.innerHeight), top: Math.round(v?.offsetTop ?? 0) }); };
    upd(); window.addEventListener("resize", upd); window.visualViewport?.addEventListener("resize", upd); window.visualViewport?.addEventListener("scroll", upd);
    return () => { window.removeEventListener("resize", upd); window.visualViewport?.removeEventListener("resize", upd); window.visualViewport?.removeEventListener("scroll", upd); };
  }, []);
  const isPhone = vp.w <= 480;
  // Messenger-style swipe-to-reply: one pointer (touch/mouse/pen)
  // drags the bubble right, the reply disc is revealed behind it,
  // past the threshold it arms (pink + haptic tick), release springs
  // the bubble back and opens the quoted composer. Vertical movement
  // still scrolls (touch-action: pan-y); links/buttons never drag.
  const [swipe, setSwipe] = useState<{ key: string; dx: number; phase: "drag" | "spring" } | null>(null);
  const swipeRef = useRef<{ key: string; pointerId: number; x: number; y: number;
    dx: number; active: boolean; armed: boolean; timer?: ReturnType<typeof setTimeout> } | null>(null);
  const reducedMotion = () => { try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
  // V3 voice input: browser Web Speech API only — audio is processed by the
  // browser, never uploaded or stored by the chatbot service. The button is
  // hidden entirely when the browser does not support it.
  const [voiceLang, setVoiceLang] = useState<"bn-BD" | "en-US">(effLang === "bn" ? "bn-BD" : "en-US");
  const voiceLangTouched = useRef(false);
  // Phase 7: server-config language arrives after first render — follow it
  // for voice input until the visitor toggles the badge themselves.
  useEffect(() => { if (!voiceLangTouched.current && effLang) setVoiceLang(effLang === "bn" ? "bn-BD" : "en-US"); }, [effLang]);
  const [listening, setListening] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [interim, setInterim] = useState("");
  const [voiceNote, setVoiceNote] = useState("");
  const recRef = useRef<any>(null);
  const recCancelled = useRef(false);
  const recTranscript = useRef("");
  useEffect(() => {
    if (!listening) return;
    setRecSeconds(0);
    const t = setInterval(() => setRecSeconds((v) => v + 1), 1000);
    return () => clearInterval(t);
  }, [listening]);
  const voiceSupported = typeof window !== "undefined" && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  const fileRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // V4.4: the draft being typed survives closing the panel / reloading the
  // page. Scoped per clientKey; cleared the moment a message is sent.
  const draftKey = `chatbot_draft:${clientKey}`;
  // V2 verified order tracking: forward the shop user's token so the chatbot
  // can verify orders. Never order-number-only.
  // V3.1 (§2): prefer the shopJwt PROP (passed by the shop's server layout,
  // e.g. from getAccessToken()) - the reference shop keeps its token in an
  // httpOnly cookie, unreadable from client JS. Keep the localStorage lookup
  // as a fallback for other shops that do store a token there.
  const shopJwt = () => { if (shopJwtProp) return shopJwtProp; try { return localStorage.getItem("shop_token") || localStorage.getItem("accessToken") || undefined; } catch { return undefined; } };

  useEffect(() => {
    let cancelled = false;
    fetch(`${apiUrl}/license/public-config?clientKey=${encodeURIComponent(clientKey)}${propLang ? `&lang=${propLang}` : ""}&wv=${WIDGET_VERSION}`)
      .then((r) => r.json())
      .then((j) => { if (!cancelled) { setEnabled(!!j?.data?.enabled); setLicenceState(j?.data?.licenceState || null); setImageEnabled(!!j?.data?.imageSearchEnabled); setStockAlertsEnabled(!!j?.data?.stockAlertsEnabled); setShoppingEnabled(!!j?.data?.shoppingEnabled); setMenuItems(Array.isArray(j?.data?.menu) ? j.data.menu : []); setQuick(j?.data?.quickReplies || []);
        setPresetLines(Array.isArray(j?.data?.presetLines) ? j.data.presetLines.filter((l: any) => l && l.enabled !== false) : []);
        setClientUrls(j?.data?.clientUrls || null);
        setServerCfg({ title: j?.data?.title, greeting: j?.data?.greeting, primaryColor: j?.data?.primaryColor, accentColor: j?.data?.accentColor, theme: j?.data?.theme, defaultLanguage: j?.data?.defaultLanguage }); } })
      .catch(() => { if (!cancelled) setEnabled(false); }); // fail closed, like the shop's license gates
    return () => { cancelled = true; };
  }, [apiUrl, clientKey, propLang]);

  // Owner fonts, script-aware: Nunito first (Latin/English headings+body),
  // Galada second (Bengali title only; its Latin is cursive), Noto Bengali body, loaded
  // once into the host page head; failure is progressive enhancement.
  useEffect(() => { try { if (!document.querySelector('link[data-chatbot-fonts]')) { const pre1 = document.createElement('link'); pre1.rel = 'preconnect'; pre1.href = 'https://fonts.googleapis.com'; const pre2 = document.createElement('link'); pre2.rel = 'preconnect'; pre2.href = 'https://fonts.gstatic.com'; pre2.crossOrigin = 'anonymous'; const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=Galada&family=Noto+Sans+Bengali:wght@100..900&family=Nunito:ital,wght@0,200..1000;1,200..1000&display=swap'; l.setAttribute('data-chatbot-fonts','1'); document.head.append(pre1, pre2, l); } } catch { /* font is progressive enhancement */ } }, []);
  // V3.2: the greeting is the first message — set it once config is known
  // (prop, or the service's resolved settings) and the chat is still empty.
  const greetingOnlyRef = useRef(false);
  useEffect(() => { setMsgs((prev) => {
    if (!prev.length) { greetingOnlyRef.current = true;
      return [{ role: "assistant", text: effGreeting }]; }
    if (greetingOnlyRef.current && prev.length === 1
      && prev[0].role === "assistant" && prev[0].text !== effGreeting)
      return [{ role: "assistant", text: effGreeting }];
    return prev;
  }); }, [effGreeting]);

  // Phase 7 history parity: a returning visitor (same browser, stored
  // sessionId) sees their earlier conversation again — text, cards and
  // quotes — from GET /chat/history, instead of a bare greeting. It
  // merges with anything already on screen, so it can never overwrite
  // or duplicate a message the visitor just sent.
  const interactedRef = useRef(false);
  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    fetch(`${apiUrl}/chat/history?sessionId=${encodeURIComponent(sessionId)}`, { headers: { "x-chatbot-client-key": clientKey } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const rows = Array.isArray(j?.data?.messages) ? j.data.messages : [];
        if (cancelled || !rows.length) return;
        greetingOnlyRef.current = false;
        /* Merge (never blind-replace): a turn sent while history was
           loading stays, restored rows dedupe/sort stably, and the
           question always lands above its answer on reopen. */
        const restored: Msg[] = rows.map((m: any) => ({
          id: typeof m.id === "string" && m.id ? m.id : undefined,
          ts: m.createdAt && Number.isFinite(+new Date(m.createdAt))
            ? +new Date(m.createdAt) : undefined,
          role: m.role === "user" ? "user" : "assistant",
          text: String(m.content || m.text || ""),
          cards: safeCards(m.cards, m.content || m.text),
          sources: safeSources(m.sources),
          replyActions: replyActionsOf(m),
          script: replyScriptOf(m) || undefined,
          quote: m.quote && typeof m.quote.content === "string" ? m.quote : undefined,
        }));
        setMsgs((prev) => mergeWidgetHistory(prev, restored));
      })
      .catch(() => { /* history is progressive enhancement; greeting stays */ });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiUrl, clientKey]);

  /* No auto-scroll on response (owner): a reply accumulates below;
     smooth-scroll only when already near the bottom or on down-arrow
     tap. Opening lands at the bottom instantly. Streaming growth
     counts as accumulation too (signature = count + last text/cards). */
  const nearBottomRef = useRef(true);
  const autoScrollRef = useRef(false);
  const [newBelow, setNewBelow] = useState(false);
  const prevContentSigRef = useRef(0);
  const scrollBodyToBottom = (behavior: ScrollBehavior) => {
    const el = bodyRef.current; if (!el) return;
    autoScrollRef.current = behavior === "smooth";
    el.scrollTo({ top: el.scrollHeight, behavior });
    if (behavior !== "smooth") { nearBottomRef.current = true; setNewBelow(false); }
  };
  const contentSig = msgs.length * 100000
    + (msgs[msgs.length - 1]?.text?.length || 0)
    + (msgs[msgs.length - 1]?.cards?.length || 0) * 1000;
  useEffect(() => {
    if (!open) return;
    prevContentSigRef.current = contentSig;
    const id = requestAnimationFrame(() => scrollBodyToBottom("auto"));
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (!open) { prevContentSigRef.current = contentSig; return; }
    const grew = contentSig > prevContentSigRef.current;
    prevContentSigRef.current = contentSig;
    if (!grew) return;
    if (nearBottomRef.current) scrollBodyToBottom("smooth");
    else setNewBelow(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msgs, open]);
  useEffect(() => {
    /* Keyboard/viewport resize keeps a bottom-pinned reader pinned;
       a reader scrolled up is never yanked down. */
    if (open && nearBottomRef.current) scrollBodyToBottom("auto");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vp.h]);
  const onBodyScroll = () => {
    const el = bodyRef.current; if (!el) return;
    if (autoScrollRef.current) {
      if (isNearBottom(el, 8)) {
        autoScrollRef.current = false;
        nearBottomRef.current = true; setNewBelow(false);
      }
      return;
    }
    nearBottomRef.current = isNearBottom(el);
    if (nearBottomRef.current) setNewBelow(false);
  };
  const onBodyUserScrollIntent = () => {
    if (autoScrollRef.current) {
      autoScrollRef.current = false;
      const el = bodyRef.current;
      if (el) nearBottomRef.current = isNearBottom(el);
    }
  };

  // V4.4 draft persistence: restore once on mount, then save as they type.
  useEffect(() => { try { const d = localStorage.getItem(draftKey); if (d) setText((prev) => prev || d); } catch { /* storage unavailable */ } }, [draftKey]);
  useEffect(() => { try { if (text) localStorage.setItem(draftKey, text); else localStorage.removeItem(draftKey); } catch { /* storage unavailable */ } }, [text, draftKey]);
  const clearDraft = () => { try { localStorage.removeItem(draftKey); } catch { /* ignore */ } };
  // Composer auto-height: grows with lines to 5, then scrolls inside.
  // Height is border-box, so add the border back: scrollHeight alone
  // left the box 2px short and it "scrolled" (bar showing) even on
  // one line. The thin scrollbar appears only past the 5-line cap.
  useEffect(() => {
    const el = inputRef.current; if (!el) return;
    el.style.height = "auto";
    const needed = el.scrollHeight + (el.offsetHeight - el.clientHeight);
    el.style.height = `${Math.min(needed, 132)}px`;
    setInputScrollable(needed > 132.5);
  }, [text, renderPanel, listening, vp.w]);

  // Orbit launcher unread: a reply that finishes while the panel is
  // closed badges the disc; opening clears it. Typing pulses via busy.
  const prevBusy = useRef(false);
  useEffect(() => {
    if (prevBusy.current && !busy && !open) setUnread((n) => Math.min(9, n + 1));
    prevBusy.current = busy;
  }, [busy, open]);

  // V4.4 animated open/close.
  const togglePanel = () => {
    setUnread(0);
    if (open) {
      setOpen(false); setClosing(true);
      if (closeTimer.current) clearTimeout(closeTimer.current);
      closeTimer.current = setTimeout(() => { setRenderPanel(false); setClosing(false); }, 230);
    } else {
      if (closeTimer.current) clearTimeout(closeTimer.current);
      setRenderPanel(true); setClosing(false); setOpen(true);
    }
  };

  /* Open panel locks the HOST page: wheel/touch scroll the chat, never
     the site behind it; a click/tap outside panel+launcher closes.
     Previous html/body overflow (+ body padding compensating the
     vanished host scrollbar, so the page does not jump sideways) is
     restored exactly on close and on unmount. */
  useEffect(() => {
    if (!open) return;
    const html = document.documentElement, body = document.body;
    const prev = { htmlOverflow: html.style.overflow,
      bodyOverflow: body.style.overflow, bodyPaddingRight: body.style.paddingRight };
    const barWidth = window.innerWidth - html.clientWidth;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    if (barWidth > 0) {
      const cur = parseFloat(getComputedStyle(body).paddingRight) || 0;
      body.style.paddingRight = `${cur + barWidth}px`;
    }
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (!t || panelRef.current?.contains(t) || fabRef.current?.contains(t)) return;
      togglePanel();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      html.style.overflow = prev.htmlOverflow;
      body.style.overflow = prev.bodyOverflow;
      body.style.paddingRight = prev.bodyPaddingRight;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /* Correction round: every reply path (stream meta/done, fallback,
     shopping action, photo, history) runs the same display guards and
     chrome-language update — no path renders raw sources/cards. */
  const noteReplyScript = (data: any) => {
    const script = replyScriptOf(data);
    if (script) setChatScript(script);
    return script || undefined;
  };

  async function send(message: string, chipAction?: ChipAction, presetId?: string) {
    const m = message.trim(); if (!m || busy) return;
    interactedRef.current = true; greetingOnlyRef.current = false;
    // V5.2: a pending quote rides with THIS send (and is then cleared);
    // the sent bubble renders it, the server feeds it to the AI.
    const quote = replyTo ? { role: replyTo.role, content: replyTo.content.slice(0, 300),
      ...(replyTo.entity ? { entity: replyTo.entity } : {}) } : undefined;
    setReplyTo(null);
    setText(""); clearDraft(); setBusy(true); setActionsExpanded(false);
    setMsgs((prev) => appendWidgetMsgs(prev, [{ role: "user", text: m, quote }, { role: "assistant", text: "" }]));
    const patchLast = (fn: (msg: Msg) => Msg) => setMsgs((prev) => { const c = [...prev]; c[c.length - 1] = fn(c[c.length - 1]); return c; });
    // V4.5: chips/menu carry their route action; typed text carries none.
    const actionField = chipAction ? { action: { type: chipAction, ...(presetId ? { presetId } : {}) } } : {};
    const quoteField = quote ? { replyTo: quote } : {};
    let gotMeta = false;   // V4.8: once the server has answered the turn, never re-send it through the fallback (that double-processed the message)
    try {
      const res = await fetch(`${apiUrl}/chat/stream`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-chatbot-client-key": clientKey },
        body: JSON.stringify({ message: m, sessionId, shopJwt: shopJwt(), ...(effLang ? { language: effLang } : {}), ...actionField, ...quoteField }),
      });
      if (!res.ok || !res.body) throw new Error("stream failed");
      const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n"); buffer = parts.pop() || "";
        for (const part of parts) {
          const event = /event: (.*)/.exec(part)?.[1]; const dataLine = /data: (.*)/s.exec(part)?.[1]; if (!dataLine) continue;
          const data = JSON.parse(dataLine);
          if (event === "meta") { gotMeta = true; setSessionId(data.sessionId); if (data.quickReplies) setQuick(data.quickReplies);
            // V4.4: keep the reply's tap-to-shop actions (dropped before V4.4).
            if (Array.isArray(data.actions)) setLastActions(data.actions);
            const script = noteReplyScript(data);
            patchLast((msg) => ({ ...msg, products: data.products, recommendations: data.recommendations, sources: safeSources(data.sources), cards: safeCards(data.cards, data.reply), hasMore: !!data.hasMore, replyActions: replyActionsOf(data), script: script || msg.script, actions: Array.isArray(data.actions) ? data.actions.filter((a: any) => a && !a.type && !a.kind) : msg.actions })); }
          if (event === "token") patchLast((msg) => ({ ...msg, text: msg.text + data.text }));
          // V4.8: the final event carries the COMPLETE reply — reconcile so a streamed text can never end up truncated or garbled.
          if (event === "done" && typeof data.reply === "string") { noteReplyScript(data); patchLast((msg) => ({ ...msg, text: data.reply,
            cards: Array.isArray(data.cards) && data.cards.length ? safeCards(data.cards, data.reply) : msg.cards,
            products: Array.isArray(data.products) && data.products.length ? data.products : msg.products,
            recommendations: Array.isArray(data.recommendations) && data.recommendations.length ? data.recommendations : msg.recommendations,
            sources: Array.isArray(data.sources) && data.sources.length ? safeSources(data.sources) : msg.sources,
            replyActions: replyActionsOf(data).length ? replyActionsOf(data) : msg.replyActions,
            script: replyScriptOf(data) || msg.script,
            hasMore: typeof data.hasMore === "boolean" ? data.hasMore : msg.hasMore })); }
        }
      }
    } catch {
      if (gotMeta) { patchLast((msg) => msg.text ? msg : { ...msg, text: "Sorry, the connection dropped before the reply finished. Please try again." }); return; }
      // Fallback: non-streaming endpoint (only when the server never answered)
      try {
        const r = await fetch(`${apiUrl}/chat/message`, { method: "POST",
          headers: { "content-type": "application/json", "x-chatbot-client-key": clientKey },
          body: JSON.stringify({ message: m, sessionId, shopJwt: shopJwt(), ...(effLang ? { language: effLang } : {}), ...actionField, ...quoteField }) });
        const j = await r.json();
        setSessionId(j?.data?.sessionId);
        if (j?.data?.quickReplies) setQuick(j.data.quickReplies);
        if (Array.isArray(j?.data?.actions)) setLastActions(j.data.actions);
        // V4.2: on an error body (e.g. licence 403) show the server's own
        // message + fix instruction in the chat, not a generic failure.
        const errText = !r.ok && j?.message ? (j.fix ? `${j.message} ${j.fix}` : j.message) : null;
        patchLast((msg) => ({ ...msg, role: "assistant", text: errText || j?.data?.reply || "Sorry, something went wrong.", products: j?.data?.products, recommendations: j?.data?.recommendations, sources: safeSources(j?.data?.sources), cards: safeCards(j?.data?.cards, j?.data?.reply), hasMore: !!j?.data?.hasMore, replyActions: replyActionsOf(j?.data), script: noteReplyScript(j?.data), actions: Array.isArray(j?.data?.actions) ? j.data.actions.filter((a: any) => a && !a.type && !a.kind) : undefined }));
      } catch { patchLast((msg) => ({ ...msg, role: "assistant", text: "Sorry, I could not reach the chat service. Please try again." })); }
    } finally { setBusy(false); }
  }

  // V4 shopping actions: non-streaming POST to /chat/message carrying a
  // structured action (add_to_cart / apply_coupon) alongside the display text.
  // V4.6: also "product_details" — sent when a product card is tapped; the
  // server answers that product's details from the shop backend and
  // remembers it as the session's last-viewed product, so a following
  // "tell me about this product" / "what is it good for?" resolves to it.
  // V5.2: also "see_more" — the "See more" button under a listing; the
  // server answers with the NEXT page of the same list (hasMore rides
  // back on every reply so the button survives page after page).
  async function sendAction(action: { type: "add_to_cart" | "apply_coupon" | "product_details" | "see_more"; productId?: string; variantId?: number; quantity?: number; code?: string }, displayText: string) {
    const m = displayText.trim(); if (!m || busy) return;
    interactedRef.current = true; greetingOnlyRef.current = false;
    setBusy(true);
    setMsgs((prev) => appendWidgetMsgs(prev, [{ role: "user", text: m }, { role: "assistant", text: "" }]));
    const patchLast = (fn: (msg: Msg) => Msg) => setMsgs((prev) => { const c = [...prev]; c[c.length - 1] = fn(c[c.length - 1]); return c; });
    try {
      const r = await fetch(`${apiUrl}/chat/message`, { method: "POST",
        headers: { "content-type": "application/json", "x-chatbot-client-key": clientKey },
        body: JSON.stringify({ message: m, sessionId, shopJwt: shopJwt(), ...(effLang ? { language: effLang } : {}), action }) });
      const j = await r.json();
      setSessionId(j?.data?.sessionId);
      if (j?.data?.quickReplies) setQuick(j.data.quickReplies);
      if (Array.isArray(j?.data?.actions)) setLastActions(j.data.actions);
      // V4.2: surface server error message + fix (e.g. licence 403) in chat.
      const errText = !r.ok && j?.message ? (j.fix ? `${j.message} ${j.fix}` : j.message) : null;
      patchLast((msg) => ({ ...msg, role: "assistant", text: errText || j?.data?.reply || "Sorry, something went wrong.", products: j?.data?.products, recommendations: j?.data?.recommendations, sources: safeSources(j?.data?.sources), cards: safeCards(j?.data?.cards, j?.data?.reply), hasMore: !!j?.data?.hasMore, replyActions: replyActionsOf(j?.data), script: noteReplyScript(j?.data), checkoutUrl: j?.data?.cart?.checkoutUrl, actions: Array.isArray(j?.data?.actions) ? j.data.actions.filter((a: any) => a && !a.type && !a.kind) : undefined }));
    } catch { patchLast((msg) => ({ ...msg, role: "assistant", text: "Sorry, I could not reach the chat service. Please try again." })); }
    finally { setBusy(false); }
  }

  // V3 back-in-stock alerts: subscribe from an out-of-stock product card.
  async function notifyMe(p: ChatProduct) {
    const contact = window.prompt("Phone number or email for the stock alert:");
    if (!contact) return;
    try {
      const r = await fetch(`${apiUrl}/chat/stock-alerts`, { method: "POST",
        headers: { "content-type": "application/json", "x-chatbot-client-key": clientKey },
        body: JSON.stringify({ productId: p.id || undefined, productSlug: p.slug, productName: p.name, contact, sessionId }) });
      const j = await r.json();
      setMsgs((prev) => appendWidgetMsgs(prev, [{ role: "assistant", text: j?.data?.reply || j?.message || "Stock alert saved." }]));
    } catch { setMsgs((prev) => appendWidgetMsgs(prev, [{ role: "assistant", text: "Sorry, I could not save that stock alert." }])); }
  }

  // Voice input (WhatsApp-style recording bar): tap mic -> recording
  // bar with pulsing dot, timer and waveform; ✕ cancels and discards,
  // ✓ stops and sends. Interim words show live in the bar. Browser
  // Web Speech API only — audio is never uploaded or stored.
  function startVoice() {
    const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (listening) return;
    if (!Ctor) {
      setVoiceNote(t3("Voice input is not supported in this browser — please type your message.",
        "এই ব্রাউজারে ভয়েস ইনপুট চলবে না — অনুগ্রহ করে লিখে পাঠান।",
        "Ei browser e voice input cholbe na — likhe pathan."));
      return;
    }
    setVoiceNote("");
    const rec = new Ctor();
    recRef.current = rec;
    recCancelled.current = false;
    recTranscript.current = "";
    setInterim("");
    rec.lang = voiceLang; rec.interimResults = true; rec.continuous = true;
    rec.onresult = (e: any) => {
      let finalText = ""; let interimText = "";
      for (let i = 0; i < e.results.length; i++) {
        const t = e.results[i][0]?.transcript || "";
        if (e.results[i].isFinal) finalText += t; else interimText += t;
      }
      recTranscript.current = finalText.trim();
      setInterim((finalText + interimText).trim());
    };
    rec.onerror = (e: any) => { setListening(false); setInterim("");
      if (e?.error === "not-allowed" || e?.error === "service-not-allowed")
        setVoiceNote(t3("Microphone permission was denied — allow it in the browser, or type instead.",
          "মাইক্রোফোনের অনুমতি পাওয়া যায়নি — ব্রাউজারে অনুমতি দিন, অথবা লিখে পাঠান।",
          "Microphone er onumoti paowa jayni — browser e onumoti din, othoba likhe pathan."));
      else if (e?.error !== "aborted" && !recCancelled.current)
        setVoiceNote(t3("Voice could not be heard — try again, or type instead.",
          "ভয়েস শোনা যায়নি — আবার চেষ্টা করুন, অথবা লিখে পাঠান।",
          "Voice shona jayni — abar chesta korun, othoba likhe pathan.")); };
    rec.onend = () => {
      setListening(false); setInterim("");
      const t = recTranscript.current.trim();
      recTranscript.current = "";
      if (!recCancelled.current && t) send(t);
    };
    setListening(true);
    try { rec.start(); } catch { setListening(false); }
  }
  const cancelVoice = () => {
    recCancelled.current = true;
    recTranscript.current = "";
    try { recRef.current?.abort?.() ?? recRef.current?.stop?.(); } catch { /* already stopped */ }
    setListening(false); setInterim("");
  };
  const finishVoice = () => {
    recCancelled.current = false;
    if (!recTranscript.current && interim.trim()) recTranscript.current = interim.trim();
    try { recRef.current?.stop?.(); } catch { setListening(false); }
  };

  // V2 picture search: posts the file to /chat/image-search. The file is kept
  // only temporarily by the service (auto-delete, metadata-only in the DB).
  async function sendImage(file: File) {
    if (busy) return; interactedRef.current = true; greetingOnlyRef.current = false; setBusy(true);
    setMsgs((prev) => appendWidgetMsgs(prev, [{ role: "user", text: `📷 ${file.name}` }, { role: "assistant", text: "" }]));
    const patchLast = (fn: (msg: Msg) => Msg) => setMsgs((prev) => { const c = [...prev]; c[c.length - 1] = fn(c[c.length - 1]); return c; });
    try {
      const form = new FormData(); form.append("image", file);
      if (sessionId) form.append("sessionId", sessionId);
      if (text.trim()) form.append("caption", text.trim());
      if (effLang) form.append("language", effLang);
      const r = await fetch(`${apiUrl}/chat/image-search`, { method: "POST", headers: { "x-chatbot-client-key": clientKey }, body: form });
      const j = await r.json();
      // Phase 7 photo parity: a picture reply renders exactly like a text
      // reply — cards, sources, recommendations, actions, checkout, quick
      // replies and the session id are all kept, not dropped.
      if (j?.data?.sessionId) setSessionId(j.data.sessionId);
      if (j?.data?.quickReplies) setQuick(j.data.quickReplies);
      if (Array.isArray(j?.data?.actions)) setLastActions(j.data.actions);
      const errText = !r.ok && j?.message ? (j.fix ? `${j.message} ${j.fix}` : j.message) : null;
      patchLast((msg) => ({ ...msg, role: "assistant", text: errText || j?.data?.reply || j?.message || "Sorry, I could not read that picture.",
        products: j?.data?.products, recommendations: j?.data?.recommendations, sources: safeSources(j?.data?.sources),
        cards: safeCards(j?.data?.cards, j?.data?.reply), hasMore: !!j?.data?.hasMore,
        replyActions: replyActionsOf(j?.data), script: noteReplyScript(j?.data),
        checkoutUrl: j?.data?.cart?.checkoutUrl,
        actions: Array.isArray(j?.data?.actions) ? j.data.actions.filter((a: any) => a && !a.type && !a.kind) : undefined }));
    } catch { patchLast((msg) => ({ ...msg, role: "assistant", text: "Sorry, the picture upload failed. Please try again." })); }
    finally { setBusy(false); }
  }

  if (show === false) return null;
  const ls = licenceState;
  const notice = ls?.notice;
  const hardLocked = !!(ls && (ls.maintenance || (ls.locked && ls.lockBehaviour === "FULL_LOCK")));
  const readOnly = !!(ls && ls.locked && ls.lockBehaviour === "READ_ONLY");
  if (enabled === null) return null;
  if (enabled !== true && !hardLocked && !readOnly) return null;
  if (hardLocked) {
    // V5.5 whole-widget centred modal/message
    return (<>
      <style>{WIDGET_CSS}</style>
      <div role="dialog" aria-modal="true" style={{ ...themeVars, position: "fixed", inset: 0, zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(15,23,42,.45)", padding: 16, fontFamily: "'Nunito', 'Noto Sans Bengali', system-ui, -apple-system, 'Segoe UI', sans-serif" }}>
        <div style={{ background: "#fff", borderRadius: 18, maxWidth: 420, width: "100%", padding: "28px 24px", textAlign: "center", boxShadow: "0 24px 60px rgba(0,0,0,.3)", lineHeight: 1.6 }}>
          <div style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 8 }}>{notice?.title || "This service is temporarily unavailable"}</div>
          <div style={{ fontSize: 13.5, color: "#374151", marginBottom: 14 }}>{notice?.message || "Please contact website service provider WebCraft"}</div>
          {notice?.supportContact ? <div style={{ fontSize: 14, marginBottom: 8 }}>{notice.supportContact}</div> : null}
          <a href={notice?.renewalUrl || notice?.contactUrl || "https://webcraft.com.bd"} target="_blank" rel="noreferrer" style={{ display: "inline-block", background: effColor, color: "#fff", borderRadius: 999, padding: "9px 20px", textDecoration: "none", fontWeight: 600 }}>Please contact website service provider WebCraft</a>
          {ls?.showPoweredByBranding !== false ? <div style={{ marginTop: 16, fontSize: 12, color: "#6b7280" }}>Developed by: <a href="https://webcraft.com.bd" target="_blank" rel="noreferrer">webcraft.com.bd</a></div> : null}
        </div>
      </div>
    </>);
  }

  // V5.2 single-row actions (no menu button): the latest reply's actions
  // win; before any reply (or when a reply carries none) the standing
  // tap-to-shop menu items fill the row. Collapsed = first few + "More";
  // expanded = all, inline in the same row.
  const rowActions: MenuItem[] = lastActions.length ? lastActions : menuItems;
  const visibleActions = actionsExpanded ? rowActions : rowActions.slice(0, ACTIONS_PREVIEW);
  const hasMoreActions = rowActions.length > ACTIONS_PREVIEW;

  // V5.2: reply-to gestures — swipe RIGHT on a message (mostly
  // horizontal, so vertical scrolling never triggers it) or LONG-PRESS
  // it (550ms without moving) starts a quoted reply, WhatsApp-style.
  // No per-answer reply button — swipe/long-press is the only path.
  const startReply = (quote: Quote) => {
    if (!quote.content) return;
    setReplyTo(quote);
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  const msgQuote = (msg: Msg): Quote => ({ role: msg.role, content: msg.text });
  const endSwipe = (quote: Quote, commit: boolean) => {
    const st = swipeRef.current; swipeRef.current = null;
    if (st?.timer) clearTimeout(st.timer);
    if (!st) return;
    if (commit && st.active && swipeReplyArmed(st.dx)) startReply(quote);
    if (st.active) {
      if (reducedMotion()) setSwipe(null);
      else {
        setSwipe({ key: st.key, dx: 0, phase: "spring" });
        setTimeout(() => setSwipe((cur) => cur?.key === st.key && cur.phase === "spring" ? null : cur), 440);
      }
    } else setSwipe(null);
  };
  const onSwipePointerDown = (quote: Quote, key: string) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (!quote.content || (e.pointerType === "mouse" && e.button !== 0)) return;
    if ((e.target as HTMLElement).closest("a,button,input,textarea,select")) return;
    if (swipeRef.current?.timer) clearTimeout(swipeRef.current.timer);
    const timer = e.pointerType === "touch"
      ? setTimeout(() => { if (swipeRef.current && !swipeRef.current.active) { startReply(quote); swipeRef.current = null; } }, 550)
      : undefined;
    swipeRef.current = { key, pointerId: e.pointerId, x: e.clientX, y: e.clientY,
      dx: 0, active: false, armed: false, timer };
  };
  const onSwipePointerMove = (key: string) => (e: React.PointerEvent<HTMLDivElement>) => {
    const st = swipeRef.current;
    if (!st || st.key !== key || st.pointerId !== e.pointerId) return;
    const rawDx = e.clientX - st.x, dy = e.clientY - st.y;
    if (!st.active) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(rawDx)) {
        if (st.timer) clearTimeout(st.timer); swipeRef.current = null; return;
      }
      if (rawDx < 7 || rawDx < Math.abs(dy)) return;
      st.active = true;
      if (st.timer) clearTimeout(st.timer);
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* capture is enhancement */ }
    }
    e.preventDefault();
    st.dx = Math.max(0, rawDx);
    const armed = swipeReplyArmed(st.dx);
    if (armed && !st.armed) { try { navigator.vibrate?.(12); } catch { /* haptics optional */ } }
    st.armed = armed;
    setSwipe({ key, dx: swipeReplyOffset(st.dx), phase: "drag" });
  };
  const swipeIcon = (key: string) => swipe?.key === key && swipe.dx > 0 ? (
    <span aria-hidden="true" data-swipe-reply-icon
      className={`cb-swipeicon${swipeReplyArmed(swipe.dx) ? " armed" : ""}`}
      style={{ opacity: Math.min(1, swipe.dx / SWIPE_REPLY_THRESHOLD),
        transform: `translateY(-50%) scale(${0.55 + Math.min(1, swipe.dx / SWIPE_REPLY_THRESHOLD) * 0.45}) rotate(${-28 + Math.min(1, swipe.dx / SWIPE_REPLY_THRESHOLD) * 28}deg)` }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 14 4 9l5-5" /><path d="M4 9h9a7 7 0 0 1 7 7v1" /></svg>
    </span>) : null;
  const swipeClass = (key: string) => swipe?.key === key
    ? (swipe.phase === "drag" ? " dragging" : " springing") : "";
  const swipeTransform = (key: string) => swipe?.key === key
    ? `translateX(${swipe.dx}px)` : undefined;

  // Orbit/preset round: tap a preset chip at chat start.
  const tapPreset = (l: PresetLine) => {
    if (l.action === "open-link") { const u = safePresetUrl(l, clientUrls); if (u) window.open(u, "_blank", "noopener,noreferrer"); return; }
    if (l.action === "lead") { send(l.query || l.label, "lead", l.id); return; }
    send(l.query || l.label, CHIP_ACTION_BY_LABEL[l.query] || CHIP_ACTION_BY_LABEL[l.label], l.id);
  };
  const atChatStart = msgs.length <= 1;

  const renderCard = (p: ChatProduct, imgSize: number, keyPrefix = "prod") => {
    const key = `${keyPrefix}-${p.id || p.slug || p.name}`;
    const quote: Quote = { role: "assistant",
      content: `${p.name}${p.price !== undefined ? ` — ${p.price}` : ""}`,
      entity: { type: "product", id: p.id, slug: p.slug, name: p.name,
        price: p.price ?? null } };
    return (
    <div key={key} className="cb-cardswipe"
      onPointerDown={onSwipePointerDown(quote, key)} onPointerMove={onSwipePointerMove(key)}
      onPointerUp={() => endSwipe(quote, true)} onPointerCancel={() => endSwipe(quote, false)}>
      {swipeIcon(key)}
    <div className={`cb-productcard${swipeClass(key)}`}
      style={{ ...s.card, transform: swipeTransform(key) }}>
      {p.image ? <img src={p.image} alt={p.name} width={imgSize} height={imgSize} style={{ borderRadius: 10, objectFit: "cover", cursor: "pointer" }} title={bnChrome ? "বিবরণ দেখুন" : "See details"} onClick={() => sendAction({ type: "product_details", productId: p.id }, bnChrome ? `${p.name} সম্পর্কে বলুন` : `Tell me about ${p.name}`)} /> : null}
      <div style={{ fontSize: 13, minWidth: 0 }}>
        <div style={{ fontWeight: 600, color: "#111827", cursor: "pointer" }} title={bnChrome ? "বিবরণ দেখুন" : "See details"} onClick={() => sendAction({ type: "product_details", productId: p.id }, bnChrome ? `${p.name} সম্পর্কে বলুন` : `Tell me about ${p.name}`)}>{p.name}</div>
        {p.variants?.[0]?.label ? <div style={{ color: "#6b7280", fontSize: 12 }}>{p.variants[0].label}</div> : null}
        <div>
          {p.price !== undefined ? <span style={s.price}>{p.price}</span> : null}
          {p.comparePrice !== undefined && p.price !== undefined && p.comparePrice > p.price ? <span style={s.compare}>{p.comparePrice}</span> : null}
          {p.stock !== undefined ? <span style={p.stock > 0 ? s.badgeIn : s.badgeOut}>{p.stock > 0 ? "In stock" : "Out of stock"}</span> : null}
        </div>
        {shoppingEnabled ? (
          <button type="button" onClick={() => sendAction({ type: "add_to_cart", productId: p.id, variantId: p.variants?.[0]?.id, quantity: 1 }, `Add to cart: ${p.name}`)} style={{ ...s.addCart, background: effColor }}>Add to cart</button>
        ) : null}
        {stockAlertsEnabled && p.stock !== undefined && p.stock <= 0 ? (
          <button type="button" onClick={() => notifyMe(p)} style={s.notify}>Notify me when back in stock</button>
        ) : null}
      </div>
    </div>
    </div>
    );
  };

  const bn = bnChrome;
  const taka = (n: number) => `৳${Math.round(n).toLocaleString("en-IN")}`
    .replace(/[0-9]/g, (d) => (bn ? "০১২৩৪৫৬৭৮৯"[Number(d)] : d));
  const renderMirrorCard = (c: MirrorCard, i: number, compact = false, featureCap = 6) => {
    const name = cleanCardTitle(bn ? c.nameBn || c.name : c.name || c.nameBn);
    // Reply-language discipline: a Bengali card never shows English
    // tagline/features (service cards leaked EN copy into BN replies);
    // missing BN copy shows nothing rather than the wrong language.
    const rawTag = bn
      ? (/[\u0980-\u09FF]{4,}/.test(c.taglineBn || "") ? c.taglineBn : "")
      : c.tagline || "";
    const tag = stripTrialClaim(
      stripTitlePrefix(rawTag || "", [c.name, c.nameBn]), c.trial === true);
    const feats = (bn
      ? (c.featuresBn || []).filter((f) => /[\u0980-\u09FF]{2,}/.test(String(f)))
      : c.features || [])
      .map((f) => stripTrialClaim(
        stripTitlePrefix(cleanFeatureText(f), [c.name, c.nameBn]),
        c.trial === true))
      .filter(Boolean).slice(0, featureCap);
    const plan = /SUBSCRIPTION|MONTHLY/i.test(String(c.planType || ""))
      ? (bn ? "/মাস" : "/month")
      : /ONE.?TIME/i.test(String(c.planType || "")) ? (bn ? " এককালীন" : " one-time") : "";
    const priceText = c.price !== null && c.price !== undefined && Number.isFinite(Number(c.price))
      ? `${taka(Number(c.price))}${plan}`
      : stripTrialClaim(bn ? c.priceLabelBn : c.priceLabel, c.trial === true);
    const key = `card-${c.id || c.slug || name}-${i}`;
    const quote: Quote = { role: "assistant",
      content: `${name}${priceText ? ` — ${priceText}` : ""}`,
      entity: { type: c.type || "package", id: c.id, slug: c.slug,
        productSlug: c.productSlug, name: c.name || name, nameBn: c.nameBn,
        price: c.price ?? null, planType: c.planType ?? null, url: c.ctaUrl } };
    return (
      <div key={key} className="cb-cardswipe"
        onPointerDown={onSwipePointerDown(quote, key)} onPointerMove={onSwipePointerMove(key)}
        onPointerUp={() => endSwipe(quote, true)} onPointerCancel={() => endSwipe(quote, false)}>
        {swipeIcon(key)}
      <article className={swipeClass(key).trim()} style={{ ...(compact
          ? { ...s.mirrorCard, display: "flex", alignItems: "stretch" } : s.mirrorCard),
          maxWidth: "100%", transform: swipeTransform(key) }} aria-label={name}>
        {c.image ? <img src={c.image} alt={name} loading="lazy" style={compact
            ? { ...s.mirrorImg, width: 64, height: "auto", minHeight: 64, flexShrink: 0 } : s.mirrorImg}
          onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} /> : null}
        <div style={compact ? { ...s.mirrorBody, padding: "8px 10px", minWidth: 0 } : s.mirrorBody}>
          <div style={compact ? { ...s.mirrorName, fontSize: 12.5 } : s.mirrorName}>{name}
            {c.highlighted ? <span style={s.badgeIn}>{bn ? "জনপ্রিয়" : "Popular"}</span> : null}</div>
          {tag ? <div style={s.mirrorTag}>{tag}</div> : null}
          {priceText ? <div style={{ marginTop: 4 }}><span style={s.price}>{priceText}</span>
            {c.comparePrice !== null && c.comparePrice !== undefined && c.price !== null && c.price !== undefined
              && Number(c.comparePrice) > Number(c.price)
              ? <span style={s.compare}>{taka(Number(c.comparePrice))}</span> : null}</div> : null}
          {feats.length ? <ul style={s.mirrorFeat}>
            {feats.map((f, j) => <li key={j}>{String(f)}</li>)}</ul> : null}
          {c.ctaUrl ? <a href={c.ctaUrl} target="_blank" rel="noopener noreferrer"
            style={{ ...s.mirrorCta, background: effColor }}>
            {stripTrialClaim(bn ? c.ctaLabelBn || c.ctaLabel
                : c.ctaLabel || c.ctaLabelBn, c.trial === true)
              || (bn ? "প্যাকেজটি দেখুন" : "View package")}</a> : null}
          {c.demoUrl && c.demoUrl !== c.ctaUrl ? <a href={c.demoUrl} target="_blank"
            rel="noopener noreferrer" style={s.mirrorDemo}>{bn ? "ডেমো দেখুন" : "View demo"}</a> : null}
        </div>
      </article>
      </div>
    );
  };

  return (
    <>
      <style>{WIDGET_CSS}</style>
      <button ref={fabRef} type="button" aria-label={open ? "Close chat" : "Open chat"} aria-expanded={open}
        hidden={isPhone && renderPanel && !closing}
        className={`cb-orbit${busy && !open ? " cb-orbit--typing" : ""}${unread > 0 && !open ? " cb-orbit--unread" : ""}`}
        style={themeVars} data-chatbot-theme-primary={effColor} data-chatbot-theme-accent={effAccent}
        onClick={togglePanel}>
        <span className="cb-orbit-ring" aria-hidden="true" />
        <span className="cb-orbit-disc cb-orbit-disc--a" aria-hidden="true" />
        <span className="cb-orbit-disc cb-orbit-disc--b" aria-hidden="true" />
        <span className="cb-orbit-disc cb-orbit-disc--c" aria-hidden="true" />
        <span className="cb-orbit-core">{open
          ? <span aria-hidden="true" style={{ fontSize: 24, lineHeight: 1 }}>×</span>
          : <IconChat />}</span>
        {unread > 0 && !open ? <span className="cb-orbit-badge" aria-label={`${unread} unread`}>{unread}</span> : null}
      </button>
      {renderPanel && (
        <div ref={panelRef} data-chatbot-widget={WIDGET_VERSION}
          data-chatbot-theme-primary={effColor} data-chatbot-theme-accent={effAccent}
          style={{ ...themeVars, ...s.panel, ...(isPhone ? {
          // V5.5: as large as possible but NOT edge-to-edge — a 10px margin (more where the phone has a notch / home bar),
          // rounded corners and a soft shadow. Sized from the VISUAL viewport so the keyboard never covers the input.
          left: 10, right: 10, bottom: "auto", width: "auto", maxWidth: "none", maxHeight: "none", borderRadius: 18, boxShadow: "0 12px 40px rgba(15,23,42,.28)",
          top: `calc(${vp.top}px + max(10px, env(safe-area-inset-top, 0px)))`,
          height: `calc(${vp.h}px - max(10px, env(safe-area-inset-top, 0px)) - max(10px, env(safe-area-inset-bottom, 0px)))`,
        } : {}), animation: closing ? "cbPanelOut .23s ease-in forwards" : "cbPanelIn .28s cubic-bezier(.21,1.02,.55,1.01)" }}>
          <div className="cb-chrome" style={{ ...s.header, background: `linear-gradient(135deg, ${effColor}, ${effAccent})` }}>
            <button type="button" className="cb-headavatar" style={s.avatar}
              aria-label={effTitle} title={effTitle} onClick={() => openProfile("bot")}>💬</button>
            <div style={{ minWidth: 0 }}>
              <div style={s.headerTitle}>{effTitle}</div>
              <div style={s.headerSub}><span style={s.dot} />{bnChrome ? "অনলাইন · সাধারণত সঙ্গে সঙ্গে উত্তর দেয়" : "Online · typically replies instantly"}</div>
            </div>
            <button type="button" aria-label="Close chat" style={s.closeBtn} onClick={togglePanel}>×</button>
          </div>
          {notice ? <div style={{ background: "#fff7ed", color: "#9a3412", fontSize: 13, padding: "8px 14px", textAlign: "center", lineHeight: 1.6 }}>{notice.title} — {notice.message} <a href={notice.renewalUrl || notice.contactUrl || "https://webcraft.com.bd"} target="_blank" rel="noreferrer">webcraft.com.bd</a></div> : null}
          <div style={s.body} ref={bodyRef} className="cb-body" onScroll={onBodyScroll} onWheel={onBodyUserScrollIntent} onTouchMove={onBodyUserScrollIntent}>
            {msgs.map((msg, i) => (
              <div key={i} style={{ display: "flex", flexDirection: "column" }}>
                <div className={`cb-msgrow ${msg.role}`}>
                  <button type="button" className={`cb-turnavatar ${msg.role}`}
                    aria-label={msg.role === "user" ? (bnChrome ? "আপনি" : "You") : effTitle}
                    title={msg.role === "user" ? (bnChrome ? "আপনি" : "You") : effTitle}
                    onClick={() => openProfile(msg.role === "user" ? "user" : "bot")}>
                    {msg.role === "user" ? (bnChrome ? "আ" : "Y") : (effTitle.trim().slice(0, 1).toUpperCase() || "W")}
                  </button>
                <div className="cb-msgwrap" style={{ maxWidth: "calc(100% - 38px)", minWidth: 0 }}
                  onPointerDown={onSwipePointerDown(msgQuote(msg), `m-${i}`)} onPointerMove={onSwipePointerMove(`m-${i}`)}
                  onPointerUp={() => endSwipe(msgQuote(msg), true)} onPointerCancel={() => endSwipe(msgQuote(msg), false)}>
                  {swipeIcon(`m-${i}`)}
                  <div className={`cb-swipebubble${swipeClass(`m-${i}`)}`}
                    style={{ ...(msg.role === "user" ? { ...s.user, background: effColor } : s.bot), alignSelf: "auto", maxWidth: "100%",
                      transform: swipeTransform(`m-${i}`) }}>
                    {msg.quote ? (
                      <div style={msg.role === "user" ? s.quoteInBubble : s.quoteInBubbleBot} title={msg.quote.content}>↪ {msg.quote.role === "assistant" ? effTitle : (bnChrome ? "আপনি" : "You")}: {msg.quote.content}</div>
                    ) : null}
                    {msg.text ? (msg.role === "assistant" ? <RichText text={msg.text} linkColor={effAccent} /> : msg.text) : (busy && i === msgs.length - 1 ? (
                      <span aria-label="Typing" style={{ display: "inline-flex", gap: 4, padding: "2px 0" }}>
                        {[0, 1, 2].map((d) => <span key={d} style={{ width: 7, height: 7, borderRadius: "50%", background: "#9ca3af", display: "inline-block", animation: `cbDot 1.1s ${d * 0.18}s infinite` }} />)}
                      </span>
                    ) : "…")}
                  </div>
                </div>
                </div>
                {msg.cards?.length ? (() => {
                  const matched = cardsForReply(msg.cards, msg.text);
                  /* Package text summary = no cards both (owner):
                     conclude See packages / Find best pick instead. */
                  if (isPackageTextSummary(msg.cards, msg.text)) {
                    const seeUrl = packagesUrlOf(matched.cards);
                    const alreadyConcluded = /best (?:pick|package|option)|which (?:one|package)|কোনটি|সবচেয়ে ভালো|see (?:the )?packages|প্যাকেজগুলো দেখুন/i.test(msg.text || "");
                    return (
                      <div className="cb-pkgconclude">
                        {!alreadyConcluded ? <p>{t3(
                          "See all the packages, or shall I find your best pick?",
                          "সব প্যাকেজ দেখুন, অথবা আপনার জন্য সেরাটি খুঁজে দিই?",
                          "Sob package dekhun, othoba apnar jonno serati khuje dii?")}</p> : null}
                        <span style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                          {seeUrl ? <a href={seeUrl} target="_blank" rel="noopener noreferrer"
                            style={{ ...s.mirrorCta, background: effColor }}>
                            {t3("See packages", "প্যাকেজগুলো দেখুন", "Packagegulo dekhun")}</a> : null}
                          <button type="button" disabled={busy}
                            style={{ ...s.mirrorDemo, cursor: "pointer", font: "inherit" }}
                            onClick={() => send(t3(
                              "Which package is the best pick for me?",
                              "আমার জন্য কোন প্যাকেজটি সবচেয়ে ভালো হবে?",
                              "Amar jonno kon package-ti sobcheye bhalo hobe?"))}>
                            {t3("Find best pick", "সেরাটি খুঁজুন", "Serati khujun")}</button>
                        </span>
                      </div>);
                  }
                  const layout = cardLayout(matched.cards.length);
                  const initialVisible = matched.limited
                    ? matched.cards.length : layout.initialVisible;
                  const shown = expandedCards[i] ? matched.cards : matched.cards.slice(0, initialVisible);
                  const hiddenCount = matched.cards.length - shown.length;
                  return (<>
                    {shown.map((c, j) => renderMirrorCard(c, j, layout.compact, layout.featureCap))}
                    {(hiddenCount > 0 || expandedCards[i]) && matched.cards.length > initialVisible ? (
                      <button type="button" style={s.seeMore} aria-expanded={!!expandedCards[i]}
                        onClick={() => setExpandedCards((x) => ({ ...x, [i]: !x[i] }))}>
                        {expandedCards[i]
                          ? t3("Show fewer", "কম দেখুন", "Kom dekhun")
                          : t3(`Show ${hiddenCount} more`, `আরও ${hiddenCount}টি দেখুন`, `Aro ${hiddenCount}ti dekhun`)}
                      </button>) : null}
                  </>);
                })() : null}
                {msg.products?.map((p) => renderCard(p, 56, `prod-${i}`))}
                {msg.recommendations?.length ? (
                  <div style={{ fontSize: 12.5, marginTop: 8, fontWeight: 600, color: "#374151" }}>You may also like:
                    {msg.recommendations.map((p) => renderCard(p, 48, `rec-${i}`))}
                  </div>
                ) : null}
                {msg.role === "assistant" && msg.sources?.length ? (() => {
                  const ref = referenceSource(msg.sources, msg.cards || []);
                  if (!ref) return null;
                  return <p className="cb-reference">
                    {t3("To know in detail, please visit ", "বিস্তারিত জানতে অনুগ্রহ করে দেখুন ", "Bistarito jante onugroho kore dekhun ")}
                    <a href={ref.url} target="_blank" rel="noopener noreferrer">{ref.title || ref.url}</a>
                  </p>;
                })() : null}
                {msg.replyActions?.filter((a) => a.kind !== "lead").length ? (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                    {msg.replyActions.filter((a) => a.kind !== "lead").map((a, j) => a.kind === "link"
                      ? <a key={j} href={a.url} target="_blank" rel="noopener noreferrer" style={{ ...s.action, textDecoration: "none" }}>{bn ? a.labelBn || a.label : a.label || a.labelBn}</a>
                      : <button key={j} type="button" style={s.action} disabled={busy} onClick={() => send(a.message)}>{bn ? a.labelBn || a.label : a.label || a.labelBn}</button>)}
                  </div>) : null}
                {(() => {
                  const leadAct = msg.replyActions?.find((a) => a.kind === "lead");
                  if (!leadAct || dismissedLead[i] || i !== msgs.length - 1) return null;
                  const prompt = (bn ? leadAct.promptBn || leadAct.prompt : leadAct.prompt || leadAct.promptBn)
                    || t3("Leave your name and phone number and we will contact you.",
                          "নাম ও ফোন নম্বর রেখে যান — আমরা যোগাযোগ করব।।",
                          "Naam o phone number rekhe jan — amra jogajog korbo.");
                  return (
                    <div className="cb-leadprompt">
                      <div style={{ fontSize: 12.5, color: "#374151", lineHeight: 1.5 }}>{prompt}</div>
                      <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                        <button type="button" style={{ ...s.addCart, background: effColor, marginTop: 0 }}
                          onClick={() => { inputRef.current?.focus(); }}>
                          {(bn ? leadAct.labelBn || leadAct.label : leadAct.label || leadAct.labelBn)
                            || t3("Leave name & phone", "নাম ও ফোন দিন", "Naam o phone din")}</button>
                        <button type="button" style={{ ...s.notify, marginTop: 0, marginLeft: 0 }}
                          onClick={() => setDismissedLead((x) => ({ ...x, [i]: true }))}>
                          {t3("Not now", "এখন নয়", "Ekhon noy")}</button>
                      </div>
                    </div>);
                })()}
                {msg.checkoutUrl ? (
                  <a href={msg.checkoutUrl} style={{ ...s.checkout, background: effColor }}>Go to checkout →</a>
                ) : null}
                {msg.hasMore && i === msgs.length - 1 ? (
                  <button type="button" style={s.seeMore} disabled={busy} onClick={() => sendAction({ type: "see_more" }, bnChrome ? "আরো দেখুন" : "See more")}>{bnChrome ? "আরো দেখুন ↓" : "See more ↓"}</button>
                ) : null}
              </div>
            ))}
          </div>
          {newBelow ? (
            <button type="button" className="cb-newbelow"
              style={{ background: effColor }}
              aria-label={t3("New reply below — go to it", "নিচে নতুন উত্তর — সেখানে যান", "Niche notun uttor — sekhane jan")}
              onClick={() => { setNewBelow(false); scrollBodyToBottom("smooth"); }}>
              <span aria-hidden="true">↓</span>
              {t3("New below", "নিচে নতুন উত্তর", "Niche notun uttor")}
            </button>) : null}
          {!(atChatStart && presetLines.length > 0) && rowActions.length > 0 ? (
            <div style={{ ...s.actionRow, overflowX: "visible" }}>
              <ScrollRow label={t3("actions", "অ্যাকশন", "actions")} style={{ flex: 1, minWidth: 0 }}>
                {visibleActions.map((item) => <button key={item.id || item.label} style={s.action} onClick={() => send(item.message || item.label, MENU_ACTION_BY_ID[item.id] || CHIP_ACTION_BY_LABEL[item.message || item.label])}>{item.label}</button>)}
                {hasMoreActions ? (
                  <button type="button" style={s.moreBtn} onClick={() => setActionsExpanded((v) => !v)}>{actionsExpanded ? (bnChrome ? "কম দেখুন" : "Less") : `⋯ ${bnChrome ? "আরও" : "More"}`}</button>
                ) : null}
              </ScrollRow>
            </div>
          ) : null}
          {atChatStart && presetLines.length > 0 ? (
            <div className="cb-preset-row" aria-label={bnChrome ? "দ্রুত প্রশ্ন" : "Quick questions"}>
              <ScrollRow label={t3("quick messages", "দ্রুত প্রশ্ন", "quick messages")}>
                {presetLines.map((l) => (
                  <button key={l.id} type="button" className={presetLines.indexOf(l) === 0 ? "cb-preset cb-quick--primary" : "cb-preset"} disabled={busy} onClick={() => tapPreset(l)}>
                    <PresetIcon name={l.icon} />{bnChrome ? (l.labelBn || l.label) : (l.labelEn || l.label)}
                  </button>
                ))}
              </ScrollRow>
            </div>
          ) : quick.length > 0 && !busy ? (
            <div style={{ ...s.quickRow, overflowX: "visible" }}>
              <ScrollRow label={t3("quick messages", "দ্রুত প্রশ্ন", "quick messages")} style={{ flex: 1, minWidth: 0 }}>
                {quick.map((q, qi) => <button key={q} type="button"
                  className={qi === 0 ? "cb-quick cb-quick--primary" : "cb-quick"}
                  onClick={() => send(q, CHIP_ACTION_BY_LABEL[q])}>{q}</button>)}
              </ScrollRow>
            </div>
          ) : null}
          {replyTo ? (
            <div className="cb-quotebar" style={s.quoteBar}>
              <span aria-hidden="true">↪</span>
              <span style={s.quoteBarText} title={replyTo.content}>{bnChrome ? "উত্তরে" : "Replying to"} {replyTo.role === "assistant" ? effTitle : (bnChrome ? "আপনি" : "You")}: {replyTo.content}</span>
              <button type="button" style={s.quoteCancel} aria-label={bnChrome ? "উত্তর বাতিল করুন" : "Cancel reply"} onClick={() => setReplyTo(null)}>✕</button>
            </div>
          ) : null}
          {voiceNote && !listening ? (
            <div role="status" style={{ padding: "8px 14px 0", fontSize: 12, fontWeight: 600, color: "var(--cb-primary,#111827)", background: "#fff" }}>{voiceNote}</div>
          ) : null}
          <form style={s.inputRow} onSubmit={(e) => { e.preventDefault(); send(text); }}>
            {imageEnabled ? (<>
              <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) sendImage(f); e.target.value = ""; }} />
              <button style={s.iconBtn} type="button" aria-label="Search by picture" title={bnChrome ? "ছবি দিয়ে খুঁজুন" : "Search by picture"} onClick={() => fileRef.current?.click()} disabled={busy}><IconClip /></button>
            </>) : null}
            {listening ? (<>
              <button type="button" className="cb-recbtn" aria-label={t3("Cancel recording", "রেকর্ডিং বাতিল করুন", "Recording batil korun")}
                title={t3("Cancel", "বাতিল", "Batil")} onClick={cancelVoice}>✕</button>
              <div className="cb-recbar" role="status" aria-live="polite"
                aria-label={t3("Recording voice message", "ভয়েস মেসেজ রেকর্ড হচ্ছে", "Voice message record hochhe")}>
                <span className="cb-recdot" aria-hidden="true" />
                <span className="cb-rectime">{Math.floor(recSeconds / 60)}:{String(recSeconds % 60).padStart(2, "0")}</span>
                {interim
                  ? <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: "#374151", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{interim}</span>
                  : <span className="cb-recwave" aria-hidden="true">
                      {[14, 20, 10, 18, 22, 12, 16, 20, 9, 15, 21, 11, 17, 13, 19, 10].map((h, j) =>
                        <i key={j} style={{ height: h, animationDelay: `${j * 0.07}s` }} />)}
                    </span>}
              </div>
              <button type="button" className="cb-recbtn send" style={{ background: effColor }}
                aria-label={t3("Stop and send voice message", "থামিয়ে ভয়েস মেসেজ পাঠান", "Thamiye voice message pathan")}
                title={t3("Send", "পাঠান", "Pathan")} onClick={finishVoice}><IconSend /></button>
            </>) : (<>
              <textarea ref={inputRef} style={s.input} rows={1}
                className={`cb-input${inputScrollable ? " composer-scrollable" : ""}`}
                disabled={readOnly} value={text} onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  /* Enter sends (same path as the send button, via the
                     form); Shift+Enter breaks the line. IME composition
                     Enter (Bengali typing) never sends. */
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                title={t3("Enter to send · Shift+Enter for a new line",
                  "Enter চাপলে পাঠাবে · Shift+Enter নতুন লাইন",
                  "Enter chaple pathabe · Shift+Enter notun line")}
                aria-label={t3("Message", "বার্তা", "Message")}
                placeholder={readOnly ? (bnChrome ? "শুধু দেখা যাবে" : "Read only") : t3("Type your message…", "আপনার মেসেজ লিখুন…", "Apnar message likhun…")} />
              <button style={s.iconBtn} type="button"
                aria-label={t3("Voice input", "ভয়েস ইনপুট", "Voice input")}
                title={voiceSupported ? t3("Voice message", "ভয়েস মেসেজ", "Voice message")
                  : t3("Voice not supported in this browser", "এই ব্রাউজারে ভয়েস চলবে না", "Ei browser e voice cholbe na")}
                onClick={startVoice} disabled={busy || readOnly}><IconMic /></button>
              <button style={{ ...s.send, background: effColor }} type="submit" disabled={busy || readOnly} aria-label="Send"><IconSend /></button>
            </>)}
          </form>
          <div className="cb-chrome cb-footer" style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 12px 8px", fontFamily: "'Galada', 'Noto Sans Bengali', 'Nunito', sans-serif", fontSize: 13 }}>
            <span style={{ flex: 1, textAlign: "center", fontSize: 11, color: "#9ca3af" }}>
              {licenceState?.showPoweredByBranding !== false
                ? <>Developed by: <a href="https://webcraft.com.bd" target="_blank" rel="noreferrer" style={{ color: effColor, fontWeight: 700 }}>webcraft.com.bd</a></>
                : null}
            </span>
            <button type="button" className="cb-langswitch"
              aria-label={bnChrome ? "Switch language to English" : "ভাষা বাংলায় বদলান"}
              title={bnChrome ? "English" : "বাংলা"}
              onClick={() => {
                const next = bnChrome ? "en" : "bn";
                setManualLang(next);
                setChatScript(next);
                voiceLangTouched.current = true;
                setVoiceLang(next === "bn" ? "bn-BD" : "en-US");
              }}>{bnChrome ? "EN" : "বাং"}</button>
          </div>
          {profileModal && (
            <div className="cb-profileoverlay" role="presentation"
              onClick={(e) => { if (e.target === e.currentTarget) setProfileModal(null); }}>
              <div className="cb-profilecard" role="dialog" aria-modal="true"
                aria-label={profileModal === "bot" ? effTitle : (bnChrome ? "আপনি" : "You")}>
                <button type="button" className="cb-profileclose"
                  aria-label={t3("Close", "বন্ধ করুন", "Bondho korun")}
                  onClick={() => setProfileModal(null)}>×</button>
                {profileModal === "user" && !profileEditing && (
                  <button type="button" className="cb-profilepen"
                    aria-label={t3("Edit name and bio", "নাম ও বায়ো বদলান", "Naam o bio bodlan")}
                    title={t3("Edit name and bio", "নাম ও বায়ো বদলান", "Naam o bio bodlan")}
                    onClick={() => { setDraftName(profile.name); setDraftBio(profile.bio); setProfileErr(""); setProfileEditing(true); }}>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" /></svg>
                  </button>
                )}
                {profileModal === "bot" ? (<>
                  <div className="cb-profileavatar" style={{ background: `linear-gradient(140deg,${effColor},${effAccent})` }}>
                    {effTitle.trim().slice(0, 1).toUpperCase() || "W"}</div>
                  <div className="cb-profilename">{effTitle}</div>
                  <div className="cb-profilebio">{effGreeting}</div>
                  <div className="cb-profilebio">{t3(
                    `I am the ${effTitle} assistant. Ask me about products, services, packages and pricing — I answer from ${effTitle}'s own information, day and night.`,
                    `আমি ${effTitle}-এর সহকারী। পণ্য, সেবা, প্যাকেজ ও দাম সম্পর্কে জিজ্ঞেস করুন — ${effTitle}-এর নিজের তথ্য থেকে দিনরাত উত্তর দিই।`,
                    `Ami ${effTitle}-er sohokari. Ponno, seba, package o daam somporke jigges korun — ${effTitle}-er nijer tottho theke dinraat uttor dii.`)}</div>
                  <div className="cb-profilebio">{t3("Built by WebCraft", "WebCraft-এর তৈরি", "WebCraft-er toiri")} ·{" "}
                    <a href="https://webcraft.com.bd" target="_blank" rel="noreferrer" style={{ color: "var(--cb-accent,#475569)", fontWeight: 700 }}>webcraft.com.bd</a></div>
                </>) : profileEditing ? (<>
                  <div className="cb-profileavatar user">{bnChrome ? "আ" : "Y"}</div>
                  <label className="cb-profilefield">{t3("Your name", "আপনার নাম", "Apnar naam")}
                    <input value={draftName} maxLength={60} autoFocus
                      placeholder={bnChrome ? "আপনি" : "You"}
                      onChange={(e) => setDraftName(e.target.value)} /></label>
                  <label className="cb-profilefield">{t3("Bio", "বায়ো", "Bio")}
                    <textarea value={draftBio} rows={3}
                      placeholder={t3("A short line about you…", "নিজের সম্পর্কে ছোট্ট একটি লাইন…", "Nijer somporke chhotto ekti line…")}
                      onChange={(e) => setDraftBio(e.target.value)} /></label>
                  <div className="cb-profilemeta">{wordCount(draftName) + wordCount(draftBio)}/20 {t3("words (name + bio)", "শব্দ (নাম + বায়ো)", "shobdo (naam + bio)")}</div>
                  {profileErr ? <div className="cb-profileerr" role="alert">{profileErr}</div> : null}
                  <div className="cb-profilebtns">
                    <button type="button" onClick={() => { setProfileEditing(false); setProfileErr(""); }}>
                      {t3("Cancel", "বাতিল", "Batil")}</button>
                    <button type="button" className="primary" onClick={saveProfile}>
                      {t3("Save", "সংরক্ষণ করুন", "Songrokkhon korun")}</button>
                  </div>
                </>) : (<>
                  <div className="cb-profileavatar user">{bnChrome ? "আ" : "Y"}</div>
                  <div className="cb-profilename">{profile.name || (bnChrome ? "আপনি" : "You")}</div>
                  <div className="cb-profilebio">{profile.bio || t3(
                    "No bio yet — tap the pen to add your name and a short bio.",
                    "এখনো বায়ো নেই — কলমে চেপে নাম ও ছোট্ট বায়ো যোগ করুন।",
                    "Ekhono bio nei — kolome chepe naam o chhotto bio jog korun.")}</div>
                </>)}
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
