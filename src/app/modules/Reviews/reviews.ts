import { ShopReview, ShopReviewSummary } from "../ShopConnector/shopconnector.types";
/**
 * V4 review summarisation — PURE and honest by construction.
 *
 * Everything here is computed from REAL review rows returned by the shop:
 * the distribution is counted, the average is arithmetic, and the
 * "pros / cons" are short phrases EXTRACTED from the customers' own words
 * (sentences from 4–5★ reviews for pros, from 1–3★ reviews for cons),
 * never written by the bot or an AI model. If there are no reviews, the
 * caller says exactly that.
 */
const PRO_WORDS = ["good", "great", "excellent", "quality", "comfortable", "durable", "fast", "soft", "nice", "best", "happy", "satisfied", "recommend", "value", "sturdy", "beautiful", "ভালো", "চমৎকার", "আরাম", "মজবুত", "সুন্দর"];
const CON_WORDS = ["bad", "poor", "slow", "damaged", "broken", "small", "large", "tight", "late", "disappointed", "worse", "worst", "uncomfortable", "cheap", "খারাপ", "ছোট", "বড়", "দেরি", "ভাঙা"];
const sentencesOf = (r: ShopReview): string[] =>
  `${r.title || ""}. ${r.body || ""}`.split(/[.!?\n।]+/).map(s => s.trim()).filter(s => s.length >= 12 && s.length <= 120);
/** Extract up to `limit` real customer phrases matching a word list. */
export function extractPhrases(reviews: ShopReview[], words: string[], limit = 3): string[] {
  const out: string[] = []; const seen = new Set<string>();
  for (const r of reviews) {
    for (const s of sentencesOf(r)) {
      const low = s.toLowerCase();
      if (!words.some(w => low.includes(w))) continue;
      const key = low.slice(0, 40);
      if (seen.has(key)) continue;
      seen.add(key); out.push(s);
      if (out.length >= limit) return out;
    }
  }
  return out;
}
export interface ReviewDigest {
  count: number; average?: number; breakdown: Record<number, number>;
  pros: string[]; cons: string[]; sampledReviews: number;
}
/** Build the digest from a normalised shop summary. Pure + testable. */
export function summariseReviews(summary: ShopReviewSummary): ReviewDigest {
  const positive = summary.reviews.filter(r => r.rating >= 4);
  const critical = summary.reviews.filter(r => r.rating <= 3);
  return {
    count: summary.count, average: summary.average, breakdown: summary.breakdown,
    pros: extractPhrases(positive, PRO_WORDS),
    cons: extractPhrases(critical, CON_WORDS),
    sampledReviews: summary.reviews.length,
  };
}
