/**
 * Correction round — fuzzy core-word expansion + Banglish synonyms.
 *
 * Locked answering stays: problem -> core words/queries -> quick index ->
 * all matched -> unified. This module only makes the CORE WORDS robust:
 * a customer's typo ("cahtbot", "sotre", "waver", "packege") or Banglish
 * word ("ponno", "seba", "dam", "kinte") expands to the canonical index
 * word BEFORE searching, so the saved index/mirror actually matches.
 * Pure + unit-tested (tests/correction-mirror.mjs).
 */

/** Banglish / typo -> canonical English index word(s). */
export const CORE_SYNONYMS: Record<string, string> = {
  // Banglish
  ponno: "product", ponner: "product", seba: "service", sebha: "service",
  dam: "price", daam: "price", koto: "price", kinte: "buy", kinbo: "buy",
  kinchi: "buy", nite: "take", nibo: "take", chai: "want", lagbe: "need",
  ache: "available", achhe: "available", ase: "available", nai: "not available",
  jonno: "for", kichu: "something", kisu: "something", dekhan: "show",
  dekhao: "show", dekhte: "see", bolen: "tell", bolun: "tell", bolo: "tell", somporke: "about", somporkey: "about", apnader: "your", amader: "our", bistarito: "details",
  jante: "know", janaben: "tell", kivabe: "how", kibhabe: "how",
  kothay: "where", kothai: "where", char: "discount", chhar: "discount",
  offerer: "offer", masik: "monthly", mashik: "monthly", ekkalin: "one-time",
  ekbar: "one-time", schooler: "school", dokan: "shop", dokaner: "shop",
  // common typos (also caught by edit distance; explicit = certain)
  cahtbot: "chatbot", chatbto: "chatbot", chabot: "chatbot", chatboot: "chatbot",
  sotre: "store", stroe: "store", sotore: "store", waver: "waiver",
  waiverr: "waiver", packege: "package", pakage: "package", packge: "package",
  pakcage: "package", prodcut: "product", produc: "product", servise: "service",
  servce: "service", pric: "price", prise: "price", offfer: "offer",
  ofers: "offer", discont: "discount", discout: "discount", domian: "domain",
  hostng: "hosting", websit: "website", softwere: "software", schol: "school",
  apartement: "apartment", appartment: "apartment", elit: "elite",
  ecomerce: "ecommerce", ecommarce: "ecommerce", monthy: "monthly",
  montly: "monthly", supprot: "support", contct: "contact", numbr: "number",
  corect: "correct", corrent: "correct",
};

/** Canonical vocabulary fuzzy matching is allowed to land on. */
const CANONICAL = [
  "chatbot", "store", "waiver", "discount", "package", "packages", "product",
  "products", "service", "services", "price", "pricing", "school", "apartment",
  "elite", "domain", "hosting", "offer", "offers", "monthly", "website",
  "software", "support", "contact", "number", "correct", "ecommerce",
  "business", "company", "features", "demo", "order", "delivery", "payment",
];

const editDistance = (a: string, b: string): number => {
  if (Math.abs(a.length - b.length) > 2) return 99;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
};
/** One adjacent transposition ("cahtbot" -> "chatbot", "sotre" -> "store"). */
const isTransposition = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  const diff = [...a].map((c, i) => (c === b[i] ? -1 : i)).filter((i) => i >= 0);
  return diff.length === 2 && diff[1] === diff[0] + 1
    && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]];
};

/** Canonical form of ONE token, or null when it is already fine/unknown. */
export function fuzzyCanonical(token: string): string | null {
  const t = String(token || "").toLowerCase().replace(/[^a-z-]/g, "");
  if (!t || t.length < 3) return null;
  if (CORE_SYNONYMS[t]) return CORE_SYNONYMS[t];
  if (CANONICAL.includes(t)) return null;
  let best: string | null = null; let bestD = 99;
  for (const c of CANONICAL) {
    const d = isTransposition(t, c) ? 1 : editDistance(t, c);
    const limit = c.length >= 7 ? 2 : 1;
    if (d <= limit && d < bestD) { best = c; bestD = d; }
  }
  // Never "correct" a real short word into a different meaning.
  if (best && t.length <= 4 && bestD > 1) return null;
  return best;
}

/**
 * Message with typos/Banglish replaced by canonical words (original kept
 * when no correction). Routing/topic regexes run on BOTH forms.
 */
export function normaliseFuzzyMessage(message: string): string {
  return String(message || "").replace(/[A-Za-z][A-Za-z-]*/g, (w) => {
    const c = fuzzyCanonical(w);
    return c || w;
  });
}

/** Extra core words/queries the expansion contributes for a message. */
export function fuzzyExpansions(message: string): string[] {
  const out = new Set<string>();
  for (const w of String(message || "").toLowerCase().match(/[a-z][a-z-]*/g) || []) {
    const c = fuzzyCanonical(w);
    if (c) for (const part of c.split(/\s+/)) out.add(part);
  }
  return [...out];
}
