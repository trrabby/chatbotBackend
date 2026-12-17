import { extractAmount } from "../Chat/chat.intent";
import { parsePhone } from "../Verification/verification";
/**
 * V4 gift flow — pure, testable state machine (mirrors returns.flow style).
 * Steps: recipient -> occasion -> budget -> product -> wrap -> message
 * -> address -> confirm -> done.
 * Talking to the shop (suggestions, fees, ordering) lives in gift.service.ts;
 * this file only tracks what has been collected and what comes next.
 * Gift wrapping is a PAID add-on — the tier collected here is priced by the
 * service from the shop's resolved settings, never assumed free.
 */
export type GiftStep = "recipient" | "occasion" | "budget" | "product" | "wrap" | "message" | "address" | "confirm" | "done";
export interface GiftFlowState {
  step: GiftStep;
  recipient?: string;
  occasion?: string;
  budget?: number;
  productRef?: string;
  productName?: string;
  productPrice?: number;
  wrapTier?: "standard" | "premium";
  giftMessage?: string;
  address?: string;
  phone?: string;
  confirmed?: boolean;
}
export function createGiftFlow(): GiftFlowState {
  return { step: "recipient" };
}
const YES = /^(yes|y|confirm|ok|sure|হ্যাঁ|হুম)/i;
const SKIP = /^(skip|no message|none|স্কিপ)$/i;
/** Small Levenshtein distance (wrap-tier words are short). */
function editDistance(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
/**
 * V4.5: parse the customer's wrap-tier answer. Accepts the listed numbers
 * (1 = Standard, 2 = Premium, matching the prompt order), the tier names
 * (EN + BN, incl. "standard wrap" / "premium wrap"), and common typos via
 * edit distance ("premimum", "primium", "standerd"). Returns null when
 * nothing matches — the service then RE-ASKS instead of silently
 * defaulting to Standard (the V4.4 live bug: "premimum" confirmed as
 * Standard 100).
 */
export function parseWrapTier(raw: string): "standard" | "premium" | null {
  const t = raw.trim().toLowerCase().replace(/[.!।]+$/g, "").trim();
  if (!t) return null;
  if (t === "1" || t === "১") return "standard";
  if (t === "2" || t === "২") return "premium";
  if (/স্ট্যান্ডার্ড|স্ট্যান্ডার্ড/.test(t)) return "standard";
  if (/প্রিমিয়াম/.test(t)) return "premium";
  const word = t.replace(/wrap|wrapping|মোড়ক/g, "").trim() || t;
  if (/\bstandard\b/.test(word)) return "standard";
  if (/\bpremium\b/.test(word)) return "premium";
  const ds = editDistance(word, "standard");
  const dp = editDistance(word, "premium");
  if (ds <= 2 || dp <= 2) return ds <= dp ? "standard" : "premium";
  if (word.length >= 4 && ("standard".startsWith(word) || word.startsWith("stand"))) return "standard";
  if (word.length >= 4 && ("premium".startsWith(word) || word.startsWith("prem"))) return "premium";
  return null;
}
/** Apply one user message to the collection steps. */
export function applyGiftInput(state: GiftFlowState, text: string): GiftFlowState {
  const t = text.trim();
  if (!t) return state;
  if (state.step === "recipient") return { ...state, recipient: t, step: "occasion" };
  if (state.step === "occasion") return { ...state, occasion: t, step: "budget" };
  if (state.step === "budget") {
    const amount = extractAmount(t);
    if (amount === undefined) return state; // no amount mentioned — stay on budget
    return { ...state, budget: amount, step: "product" };
  }
  if (state.step === "product") return { ...state, productRef: t, step: "wrap" };
  if (state.step === "wrap") {
    // V4.5: fuzzy tier parse; an unparseable answer STAYS on the wrap step
    // so the service re-asks — never a silent default to Standard.
    const tier = parseWrapTier(t);
    if (!tier) return state;
    return { ...state, wrapTier: tier, step: "message" };
  }
  if (state.step === "message") return { ...state, giftMessage: SKIP.test(t) ? "" : t, step: "address" };
  if (state.step === "address") return { ...state, address: t, phone: parsePhone(t) ?? state.phone, step: "confirm" };
  if (state.step === "confirm") {
    if (YES.test(t)) return { ...state, confirmed: true, step: "done" };
    return createGiftFlow(); // restart at recipient, everything cleared
  }
  return state;
}
