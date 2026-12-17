import { prisma } from "../../../shared/prisma";
import { config } from "../../../config";
import { aiChat } from "../Ai/ai.client";
import { ShopConnectorService } from "../ShopConnector/shopconnector.service";
import { ShopProduct, SourceLink } from "../ShopConnector/shopconnector.types";
import { webSearch } from "./websearch";
/** Pure cache rule, unit-tested in tests/smoke.mjs: fresh = younger than TTL. */
export function isCacheFresh(fetchedAt: Date, ttlDays: number, now = new Date()): boolean {
  return now.getTime() - fetchedAt.getTime() < ttlDays * 24 * 60 * 60 * 1000;
}
export interface UsefulnessResult { summary: string; sources: SourceLink[]; fromCache: boolean; found: boolean; }
/** V2 analytics counters (in-memory; DB rows remain the durable record). */
export const knowledgeCounters = { cacheHits: 0, cacheMisses: 0 };
export const KnowledgeService = {
  /**
   * DB-first usefulness flow (the user's rule):
   * cache -> fresh? answer from cache : live web search -> summarise with
   * sources -> save/refresh cache -> answer. Web data is ONLY used for
   * usefulness, never for price/stock/ETA.
   */
  async getUsefulness(clientKey: string, productQuery: string, forceRefresh = false): Promise<UsefulnessResult> {
    // V4.6 (fix 6): the same harder search as chat — per-token and
    // relaxed-variant retries before concluding the shop has no such
    // product (the web lookup then uses the FOUND product's real name).
    const products = (await ShopConnectorService.searchProductsWithRetry(productQuery).catch(() => ({ products: [] as ShopProduct[] }))).products;
    const product = products[0];
    const productName = product?.name || productQuery;
    const productKey = (product?.id || product?.slug || productName).toLowerCase();
    if (!forceRefresh) {
      try {
        const row = await prisma.productUsefulnessCache.findFirst({ where: { clientKey, productKey } });
        if (row && isCacheFresh(row.fetchedAt, config.usefulnessTtlDays)) { knowledgeCounters.cacheHits++;
          return { summary: row.summary, sources: (row.sources as unknown as SourceLink[]) || [], fromCache: true, found: true }; }
        knowledgeCounters.cacheMisses++;
      } catch { /* DB unavailable: continue to live search */ }
    }
    const sources = await webSearch(`${productName} uses benefits what is it good for`);
    if (!sources.length)
      return { found: false, fromCache: false, sources: [], summary:
        `I could not find reliable web information about "${productName}" right now. ${product ? "I did find it in our shop - ask me about its price or availability." : config.supportText}` };
    const snippets = sources.map((s, i) => `[${i + 1}] ${s.title}: ${s.snippet || ""}`).join("\n");
    const ai = await aiChat([
      { role: "system", content: "Summarise what this product is useful for, using ONLY the sources given. Be brief, do not invent facts, do not mention price or stock." },
      { role: "user", content: `Product: ${productName}\nSources:\n${snippets}` }]);
    const summary = ai || `${productName} - based on web sources: ${sources.map(s => s.snippet).filter(Boolean).join(" ").slice(0, 600)}`;
    try {
      const expiresAt = new Date(Date.now() + config.usefulnessTtlDays * 86400000);
      await prisma.productUsefulnessCache.upsert({
        where: { clientKey_productKey_question: { clientKey, productKey, question: "usefulness" } },
        create: { clientKey, productKey, productName, summary, sources: sources as any, expiresAt },
        update: { productName, summary, sources: sources as any, fetchedAt: new Date(), expiresAt } });
    } catch { /* cache write is best-effort */ }
    return { summary, sources, fromCache: false, found: true };
  },
};
