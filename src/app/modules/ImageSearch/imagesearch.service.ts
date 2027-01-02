import { prisma } from "../../../shared/prisma";
import { aiVisionDescribe, visionConfiguredAsync } from "../Ai/ai.client";
import { detectLanguage, Lang, txt } from "../Language/language";
import { ShopConnectorService } from "../ShopConnector/shopconnector.service";
import { ShopProduct } from "../ShopConnector/shopconnector.types";
import { LeadsService } from "../Leads/leads.service";
import { SettingsService } from "../Settings/settings.service";
import { LISTING_FETCH_LIMIT, startListing } from "../Chat/listing";
import { ImageStorage, isExpired, retentionExpiresAt } from "./storage";
export interface ImageSearchResult {
  reply: string; language: Lang; visionConfigured: boolean; visionTerms?: string;
  products: ShopProduct[]; storageProvider: string; expiresAt: string;
  /** V5.2: which rung of the matching ladder produced the products —
   *  "exact" | "brand" | "category" | "caption" | "none". The reply
   *  wording always matches the rung (alternatives are labelled as
   *  alternatives, never as the photographed item). */
  matchTier?: string;
  /** V5.2: more pages of this result list wait behind "See more". */
  hasMore?: boolean;
}
/** In-memory metadata fallback, mirroring V1's best-effort persistence pattern. */
export const imageSearchLogsMemory: { clientKey: string; sessionId?: string; storageKey: string; storageProvider: string; matchedProductIds: string[]; createdAt: Date; expiresAt: Date }[] = [];

/** Expiry cleanup (delete audit 2 Jan 2027): DB rows are the source of
 *  truth (the in-memory list dies on restart). Origin file first, metadata
 *  row only after the origin delete succeeds — a failed origin delete
 *  keeps its row so the next run retries, and is reported, never counted
 *  as removed. Also prunes the in-memory mirror. */
export async function cleanupExpiredImageLogs(now = new Date()):
  Promise<{ removed: number; failed: { storageKey: string; provider: string; message: string }[] }> {
  const failed: { storageKey: string; provider: string; message: string }[] = [];
  let removed = 0;
  const rows = await (prisma as any).imageSearchLog?.findMany?.({
    where: { expiresAt: { lte: now } }, take: 100, orderBy: { expiresAt: "asc" },
  }).catch(() => []) ?? [];
  const doneKeys = new Set<string>();
  for (const row of rows || []) {
    try {
      await ImageStorage.remove(row.storageKey, row.storageProvider || "local");
      await (prisma as any).imageSearchLog.delete({ where: { id: row.id } });
      removed++; doneKeys.add(row.storageKey);
    } catch (e: any) {
      if (e?.code === "P2025") { removed++; doneKeys.add(row.storageKey); continue; }
      failed.push({ storageKey: row.storageKey, provider: row.storageProvider || "local",
        message: String(e?.message || e).slice(0, 200) });
    }
  }
  // In-memory entries with no DB row (DB create failed at search time).
  const mem = await ImageStorage.cleanupExpiredDetailed(
    imageSearchLogsMemory.filter((m) => !doneKeys.has(m.storageKey))
      .map((m) => ({ storageKey: m.storageKey, provider: m.storageProvider, expiresAt: m.expiresAt })), now);
  removed += mem.removed;
  for (const k of mem.removedKeys) doneKeys.add(k);
  for (const f of mem.failed)
    if (!failed.some((x) => x.storageKey === f.storageKey)) failed.push(f);
  for (let i = imageSearchLogsMemory.length - 1; i >= 0; i--)
    if (doneKeys.has(imageSearchLogsMemory[i].storageKey)) imageSearchLogsMemory.splice(i, 1);
  if (failed.length)
    console.warn(`[image-storage] ${failed.length} expired image(s) could not be deleted and will be retried: ` +
      failed.map((f) => `${f.provider}:${f.storageKey} (${f.message})`).join("; ").slice(0, 500));
  return { removed, failed };
}

/**
 * V5.2 — parse the vision keyword list ("Tissot watch, silver, steel,
 * white dial, analog watch, luxury watch") into the facets the matching
 * ladder needs: a BRAND candidate and a product TYPE. The vision prompt
 * asks for "product type, colour, material, brand if visible", and in
 * practice the first keyword phrase is "<Brand> <type>" ("Tissot
 * watch", "Tumi watch"); its first word is the brand candidate UNLESS
 * it is a plain adjective (colour/material/style), and its last word is
 * the type. Pure + unit-tested.
 */
export interface VisionFacets { brand?: string; type?: string; terms: string[] }
const NOT_A_BRAND = new Set(["silver", "gold", "golden", "black", "white", "blue", "red", "green", "brown", "pink", "grey", "gray", "steel", "leather", "analog", "analogue", "digital", "luxury", "mens", "men's", "womens", "women's", "ladies", "gents", "round", "square", "vintage", "modern", "classic", "new", "branded", "stylish", "elegant", "small", "large", "big", "mini"]);
export function parseVisionFacets(visionTerms?: string | null): VisionFacets {
  const terms = (visionTerms || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  let brand: string | undefined; let type: string | undefined;
  if (terms.length) {
    const words = terms[0].split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      if (!NOT_A_BRAND.has(words[0])) brand = words[0];
      type = words[words.length - 1];
    } else if (words.length === 1) {
      type = words[0];
    }
    // A later "<adjective> <type>" term ("analog watch") confirms the
    // type when the first phrase was a bare adjective ("silver, steel…").
    if (type && NOT_A_BRAND.has(type) && terms.length > 1) {
      for (const t of terms.slice(1)) {
        const w = t.split(/\s+/).filter(Boolean);
        if (w.length >= 2 && !NOT_A_BRAND.has(w[w.length - 1])) { type = w[w.length - 1]; break; }
      }
    }
  }
  if (brand && type && brand === type) brand = undefined;
  return { brand, type, terms };
}
const cap1 = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const ImageSearchService = {
  retentionExpiresAt, isExpired,
  async search(clientKey: string, input: { buffer: Buffer; originalName: string; mime: string; sessionId?: string; caption?: string; language?: Lang }): Promise<ImageSearchResult> {
    const lang: Lang = input.language || detectLanguage(input.caption || ""); // Phase 7: explicit widget language wins
    const stored = await ImageStorage.store(input.buffer, input.originalName, input.mime);
    // Clean up expired images (DB rows + origin files, best-effort; a
    // failed origin delete keeps its row for the next run).
    await cleanupExpiredImageLogs().catch(() => undefined);
    let visionTerms: string | undefined;
    const visionOn = await visionConfiguredAsync();
    if (visionOn) {
      visionTerms = (await aiVisionDescribe(input.buffer.toString("base64"), input.mime)) || undefined;
    }
    /**
     * V5.2 — THE MATCHING LADDER. Before V5.2 the vision keywords went
     * into ONE keyword search: hit → "found these products", miss → "could
     * not match a product in this shop yet" — even when the shop carried
     * the same BRAND or a shelf of the same KIND of product (the user's
     * live example: a recognised "Tissot watch, silver, steel, white
     * dial" matched NOTHING in a shop that sells watches). Now:
     *   (a) EXACT — keyword hits that genuinely relate (name/brand/
     *       category carries the recognised brand or type);
     *   (b) BRAND — no exact model, but the shop HAS the recognised
     *       brand → show those, labelled as the brand's other products;
     *   (c) CATEGORY — no brand either → products of the recognised
     *       kind, ranked by attribute overlap (colour/material/style
     *       words from the photo), labelled as close alternatives;
     *   (d) NONE — only when brand AND category come back empty: the
     *       honest no-match + the value-first lead/notify offer.
     * Alternatives are NEVER presented as the photographed product.
     */
    let tier: "exact" | "brand" | "category" | "none" = "none";
    let products: ShopProduct[] = [];
    let facets: VisionFacets = { terms: [] };
    if (visionOn && visionTerms) {
      facets = parseVisionFacets(visionTerms);
      const phrase = [visionTerms.replace(/,/g, " "), input.caption].filter(Boolean).join(" ").split(/\s+/).filter(Boolean).slice(0, 6).join(" ");
      const kw = phrase ? await ShopConnectorService.searchProducts(phrase, { limit: LISTING_FETCH_LIMIT }).catch(() => [] as ShopProduct[]) : [];
      const relates = (p: ShopProduct): boolean => {
        const hay = `${p.name} ${p.brand || ""} ${p.category || ""}`.toLowerCase();
        return (!!facets.brand && hay.includes(facets.brand)) || (!!facets.type && hay.includes(facets.type));
      };
      const exact = facets.brand || facets.type ? kw.filter(relates) : kw;
      if (exact.length) { tier = "exact"; products = exact; }
      if (!products.length && facets.brand) {
        // The shop search supports a real brand filter (brandName).
        let brandHits = await ShopConnectorService.searchProducts("", { brand: facets.brand, limit: LISTING_FETCH_LIMIT }).catch(() => [] as ShopProduct[]);
        if (!brandHits.length) {
          const byName = await ShopConnectorService.searchProducts(facets.brand, { limit: LISTING_FETCH_LIMIT }).catch(() => [] as ShopProduct[]);
          brandHits = byName.filter(p => `${p.name} ${p.brand || ""}`.toLowerCase().includes(facets.brand as string));
        }
        if (brandHits.length) { tier = "brand"; products = brandHits; }
      }
      if (!products.length && facets.type) {
        let catHits = await ShopConnectorService.searchProducts("", { category: facets.type, limit: LISTING_FETCH_LIMIT }).catch(() => [] as ShopProduct[]);
        if (!catHits.length) {
          const byType = await ShopConnectorService.searchProducts(facets.type, { limit: LISTING_FETCH_LIMIT }).catch(() => [] as ShopProduct[]);
          catHits = byType.filter(p => `${p.name} ${p.category || ""}`.toLowerCase().includes(facets.type as string));
        }
        // Rank by how many of the photo's OTHER words (colour, material,
        // style) the product's own data carries — closest first.
        const words = [...new Set(facets.terms.join(" ").split(/\s+/).filter(w => w.length > 2 && w !== facets.type && w !== facets.brand))];
        const score = (p: ShopProduct): number => {
          const hay = `${p.name} ${p.description || ""} ${(p.tags || []).join(" ")} ${p.category || ""} ${p.brand || ""}`.toLowerCase();
          return words.reduce((a, w) => a + (hay.includes(w) ? 1 : 0), 0);
        };
        catHits.sort((a, b) => score(b) - score(a));
        if (catHits.length) { tier = "category"; products = catHits; }
      }
    }
    // V5.2: the result list is paged like every other listing — at most
    // 5 cards now, the rest behind "See more" in the chat session.
    let hasMore = false;
    if (products.length && input.sessionId) {
      const page = startListing(`${clientKey}:${input.sessionId}`, "image", products, visionTerms);
      products = page.batch; hasMore = page.hasMore;
    } else if (products.length) {
      products = products.slice(0, 5);
    }
    const matchedProductIds = products.map(p => p.id).filter(Boolean);
    const meta = { clientKey, sessionId: input.sessionId, storageKey: stored.storageKey, storageProvider: stored.provider, matchedProductIds, createdAt: new Date(), expiresAt: stored.expiresAt };
    imageSearchLogsMemory.push(meta);
    try {
      await prisma.imageSearchLog.create({ data: { clientKey, sessionId: input.sessionId, storageProvider: stored.provider, storageKey: stored.storageKey, storageUrl: stored.url, visionTerms, matchedProductIds: matchedProductIds as any, expiresAt: stored.expiresAt } });
    } catch { /* DB not migrated yet - metadata kept in memory, file still expires from storage */ }
    let reply: string;
    if (!visionOn) {
      reply = txt(lang,
        `I could not read this picture yet — picture search needs an AI provider with an API key configured for this shop (the vision model is then picked automatically; the setup page's "Vision AI" line shows the exact status).${input.caption ? "" : " Please describe what you are looking for in words, and I will search the shop for it."} Your picture is stored only temporarily and is deleted automatically after the retention period.`,
        `এখনই ছবিটি পড়তে পারিনি — ছবি খোঁজার জন্য এই শপে API কীসহ AI প্রোভাইডার কনফিগার করা দরকার (ভিশন মডেল তখন নিজে থেকেই নির্ধারিত হয়; সেটআপ পেজের "Vision AI" লাইনে সঠিক অবস্থা দেখা যায়)।${input.caption ? "" : " আপনি কী খুঁজছেন, কথায় লিখুন — আমি শপে খুঁজে দেব।"} আপনার ছবি শুধু সাময়িকভাবে রাখা হয় এবং নির্দিষ্ট সময় পরে নিজে থেকে মুছে যায়।`);
    } else if (tier === "exact") {
      reply = txt(lang, `I looked at your picture (${visionTerms || "matching items"}) and found these products:`, `আপনার ছবি দেখে (${visionTerms || "মিলে যাওয়া পণ্য"}) এই পণ্যগুলো পেয়েছি:`);
    } else if (tier === "brand" && facets.brand) {
      // Honest labelling: these are the BRAND's products, NOT the model in the photo.
      reply = txt(lang,
        `I looked at your picture (${visionTerms}) — we don't have that exact ${cap1(facets.brand)} model right now, but here are the ${cap1(facets.brand)} products we do have:`,
        `আপনার ছবি দেখেছি (${visionTerms}) — ঠিক এই ${cap1(facets.brand)} মডেলটি এখন আমাদের কাছে নেই, তবে আমাদের কাছে থাকা ${cap1(facets.brand)} পণ্যগুলো দেখুন:`);
    } else if (tier === "category" && facets.type) {
      // Honest labelling: close alternatives of the same KIND, not the photographed item.
      reply = txt(lang,
        `I looked at your picture (${visionTerms}) — we don't have that exact item, but here are other ${facets.type}s in the shop that come close:`,
        `আপনার ছবি দেখেছি (${visionTerms}) — ঠিক এই পণ্যটি আমাদের কাছে নেই, তবে কাছাকাছি অন্য ${facets.type}গুলো দেখুন:`);
    } else {
      reply = txt(lang, `I looked at your picture (${visionTerms || "no clear match"}), but could not match a product in this shop yet. Try adding a word or two describing it.`, `আপনার ছবি দেখেছি (${visionTerms || "স্পষ্ট মিল নেই"}), কিন্তু এই শপে মিলে যাওয়া পণ্য পাইনি। দু-একটি শব্দে বর্ণনা যোগ করে চেষ্টা করুন।`);
      // V5.2: a genuine no-match is a real not-carried case — attach the
      // value-first lead/notify offer (the chat service consumes the
      // customer's answer on the next message, same as its own offers).
      if (input.sessionId && visionTerms) {
        const resolved = await SettingsService.getResolved().catch(() => null);
        if (!resolved || resolved.leadCaptureEnabled !== false) {
          LeadsService.setPendingLeadAsk(`${clientKey}:${input.sessionId}`, { productInterest: (visionTerms || input.caption || "a product from a picture").slice(0, 80), channel: "web", source: "not_listed" });
          reply += `\n\n${txt(lang,
            "If you'd like, I can note it down and let you know if the shop brings it in — just share your name and a phone number or email here in the chat.",
            "চাইলে নোট করে রাখব — শপে এলে জানিয়ে দেব। আপনার নাম এবং একটি ফোন নম্বর বা ইমেইল এখানে দিন।")}`;
        }
      }
    }
    if (input.caption && products.length && visionOn) reply += `\n${products.slice(0, 5).map(p => `• ${p.name}`).join("\n")}`;
    if (input.caption && !visionOn) {
      const extra = await ShopConnectorService.searchProducts(input.caption);
      if (extra.length) { reply += `\n${extra.slice(0, 5).map(p => `• ${p.name}`).join("\n")}`; return { reply, language: lang, visionConfigured: false, visionTerms, products: extra.slice(0, 5), storageProvider: stored.provider, expiresAt: stored.expiresAt.toISOString(), matchTier: "caption" }; }
    }
    return { reply, language: lang, visionConfigured: visionOn, visionTerms, products, storageProvider: stored.provider, expiresAt: stored.expiresAt.toISOString(), matchTier: visionOn ? tier : undefined, hasMore: hasMore || undefined };
  },
};
