import { prisma } from "../../../shared/prisma";
import { v4Config } from "../../../config/v4.config";
import { isCacheFresh } from "../Knowledge/knowledge.service";
import { Lang, txt } from "../Language/language";
import { ShopConnectorService } from "../ShopConnector/shopconnector.service";
import { ShopProduct } from "../ShopConnector/shopconnector.types";
import { ReviewDigest, summariseReviews } from "./reviews";
/**
 * V4 review-based answers.
 *
 * Flow mirrors the usefulness cache: check the chatbot's own cache first
 * (the ProductUsefulnessCache table, question="reviews", short TTL —
 * reviews change faster than usefulness), otherwise fetch REAL reviews
 * from the shop, digest them with the pure summariser, cache the digest,
 * and answer. Nothing is ever invented: with no reviews the answer says
 * so plainly, and pros/cons are the customers' own phrases.
 */
export interface ReviewsResult { found: boolean; reply: string; product?: ShopProduct; digest?: ReviewDigest }
const moneyNote = "";
function renderDigest(productName: string, d: ReviewDigest, lang: Lang): string {
  const stars = [5, 4, 3, 2, 1].map(k => `${k}★: ${d.breakdown[k] || 0}`).join(" · ");
  const lines: string[] = [];
  lines.push(txt(lang,
    `Customer reviews for "${productName}" — ${d.count} review${d.count === 1 ? "" : "s"}${d.average !== undefined ? `, average ${d.average}/5` : ""}.`,
    `"${productName}"-এর কাস্টমার রিভিউ — মোট ${d.count}টি রিভিউ${d.average !== undefined ? `, গড় ${d.average}/৫` : ""}।`));
  lines.push(`${txt(lang, "Ratings", "রেটিং")}: ${stars}`);
  if (d.pros.length) lines.push(`${txt(lang, "Customers liked", "কাস্টমাররা যা পছন্দ করেছেন")}:\n${d.pros.map(p => `• "${p}"`).join("\n")}`);
  if (d.cons.length) lines.push(`${txt(lang, "Customers criticised", "কাস্টমাররা যা নিয়ে অভিযোগ করেছেন")}:\n${d.cons.map(p => `• "${p}"`).join("\n")}`);
  if (!d.pros.length && !d.cons.length) lines.push(txt(lang, "The written reviews don't single out specific likes or complaints yet.", "লিখিত রিভিউতে এখনো নির্দিষ্ট পছন্দ বা অভিযোগের কথা আসেনি।"));
  return lines.join("\n") + moneyNote;
}
export const ReviewsService = {
  async answerForProduct(clientKey: string, productQuery: string, lang: Lang): Promise<ReviewsResult> {
    // V4.6 (fix 6): harder search before "no such product" (see connector).
    const found = (await ShopConnectorService.searchProductsWithRetry(productQuery).catch(() => ({ products: [] as ShopProduct[] }))).products;
    const product = found[0];
    if (!product) return { found: false, reply: txt(lang,
      `I could not find a product matching "${productQuery}" in this shop, so I can't show its reviews. Try the exact product name.`,
      `এই শপে "${productQuery}" মিলিয়ে পণ্য পাইনি, তাই রিভিউ দেখাতে পারছি না। সঠিক পণ্যের নামটি বলুন।`) };
    const productKey = (product.id || product.slug || product.name).toLowerCase();
    const ttlDays = Math.max(0.01, v4Config.reviewsCacheTtlHours / 24);
    try {
      const row = await prisma.productUsefulnessCache.findFirst({ where: { clientKey, productKey, question: "reviews" } });
      if (row && isCacheFresh(row.fetchedAt, ttlDays)) {
        const digest = JSON.parse(row.summary) as ReviewDigest;
        return { found: true, product, digest, reply: renderDigest(product.name, digest, lang) };
      }
    } catch { /* cache unavailable — fetch live */ }
    const summary = await ShopConnectorService.getProductReviews(product).catch(() => null);
    if (!summary || summary.count === 0 || (!summary.reviews.length && !Object.values(summary.breakdown).some(n => n > 0))) {
      return { found: true, product, reply: txt(lang,
        `"${product.name}" has no customer reviews yet — I can't summarise what buyers think until some are posted. You can still ask me about its price, stock or what it is good for.`,
        `"${product.name}"-এর এখনো কোনো কাস্টমার রিভিউ নেই — রিভিউ না এলে ক্রেতাদের মতামত সারসংক্ষেপ করা যাবে না। তবে দাম, স্টক বা এটি কী কাজে লাগে তা জিজ্ঞেস করতে পারেন।`) };
    }
    const digest = summariseReviews(summary);
    try {
      const expiresAt = new Date(Date.now() + ttlDays * 86400000);
      await prisma.productUsefulnessCache.upsert({
        where: { clientKey_productKey_question: { clientKey, productKey, question: "reviews" } },
        create: { clientKey, productKey, productName: product.name, question: "reviews", summary: JSON.stringify(digest), sources: [] as any, expiresAt },
        update: { productName: product.name, summary: JSON.stringify(digest), fetchedAt: new Date(), expiresAt } });
    } catch { /* cache write is best-effort */ }
    return { found: true, product, digest, reply: renderDigest(product.name, digest, lang) };
  },
};
