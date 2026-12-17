/**
 * Answering-process settings (owner-locked process, 17 Dec 2026).
 *
 * Keys live in the settings REGISTRY (group "Answering & learning",
 * section "answering") at platform + client scope, stored as
 * chatbot_settings rows like every other registry key. Resolution here:
 * client row > platform row > built-in default. These are NOT chatbot_*
 * site settings, so the settings-master rule does not lock them: the
 * owner (platform + any client) and portal staff (own client) edit them.
 * No licence keys are involved.
 */
import { prisma } from "../../../shared/prisma";

const db = prisma as any;

export interface AnsweringSettings {
  enabled: boolean;
  faqEnabled: boolean;
  faqSemanticEnabled: boolean;
  /** 0..1 — semantic FAQ reuse needs at least this similarity. */
  faqMatchThreshold: number;
  aiExtractionEnabled: boolean;
  maxQueries: number;
  maxContextItems: number;
  maxContextChars: number;
  liveRevalidationEnabled: boolean;
  /** Hours a live-fact FAQ answer stays fresh before revalidation. */
  faqRevalidateHours: number;
  /** Days a learned FAQ stays valid (0 = no expiry). */
  faqTtlDays: number;
  learningEnabled: boolean;
  learningMinRepeats: number;
  learningMinAgeHours: number;
  /** 0..1 */
  learningMinConfidence: number;
  /** 0..1 — feedback accuracy (or confidence when no feedback yet). */
  learningMinAccuracy: number;
  learningApprovalRequired: boolean;
  clarifyEnabled: boolean;
  /** 0..1 — below this match confidence the AI asks ONE clarifying question instead of guessing. */
  clarifyThreshold: number;
  synonymLearningEnabled: boolean;
}

export const ANSWERING_DEFAULTS: AnsweringSettings = {
  enabled: true,
  faqEnabled: true,
  faqSemanticEnabled: true,
  faqMatchThreshold: 0.82,
  aiExtractionEnabled: true,
  maxQueries: 6,
  maxContextItems: 12,
  maxContextChars: 9000,
  liveRevalidationEnabled: true,
  faqRevalidateHours: 24,
  faqTtlDays: 90,
  learningEnabled: true,
  learningMinRepeats: 3,
  learningMinAgeHours: 24,
  learningMinConfidence: 0.75,
  learningMinAccuracy: 0.8,
  learningApprovalRequired: true, // owner-approved default ON
  clarifyEnabled: true,
  clarifyThreshold: 0.35,
  synonymLearningEnabled: true,
};

/** Registry definitions — consumed by Settings/settings.registry.ts so the
 *  keys, labels, defaults and help exist in exactly one place. */
export interface AnsweringSettingDef {
  key: string; field: keyof AnsweringSettings;
  label: string; labelBn: string;
  type: "boolean" | "number"; help: string;
  min?: number; max?: number;
}
export const ANSWERING_SETTING_DEFS: AnsweringSettingDef[] = [
  { key: "answering_enabled", field: "enabled", type: "boolean", label: "Answering process (problem → queries → saved index → unified answer)", labelBn: "উত্তর দেওয়ার প্রক্রিয়া চালু", help: "ON: every informational/problem/product question runs the locked process — AI extracts core words and search queries, the saved quick index (memory + products + FAQ) is searched, all matched saved data goes back to the AI for one unified grounded answer. No preset answer wording." },
  { key: "answering_faq_enabled", field: "faqEnabled", type: "boolean", label: "Saved FAQ answers", labelBn: "সেভ করা FAQ উত্তর", help: "Reuse a stored answer ONLY when the customer's question matches the stored question. Off = always run the full process." },
  { key: "answering_faq_semantic_enabled", field: "faqSemanticEnabled", type: "boolean", label: "FAQ meaning match (not only exact words)", labelBn: "FAQ অর্থ মিলিয়ে খোঁজা", help: "Also match a stored question by meaning/similarity, above the threshold below. Exact matches always count." },
  { key: "answering_faq_match_threshold", field: "faqMatchThreshold", type: "number", min: 0, max: 1, label: "FAQ match confidence (0–1)", labelBn: "FAQ মিলের নিশ্চয়তা (০–১)", help: "Minimum similarity (0 to 1) before a stored FAQ answer may be reused for a differently-worded question. Higher = stricter. Default 0.82." },
  { key: "answering_ai_extraction_enabled", field: "aiExtractionEnabled", type: "boolean", label: "AI core-word / search-query extraction", labelBn: "AI দিয়ে মূল শব্দ ও সার্চ কোয়েরি বের করা", help: "The AI reads the human problem and makes core words, entities and several search queries (Bangla/English/Banglish). Off or AI failure = keyword extraction fallback." },
  { key: "answering_max_queries", field: "maxQueries", type: "number", min: 1, max: 12, label: "Max search queries per question", labelBn: "প্রতি প্রশ্নে সর্বোচ্চ সার্চ কোয়েরি", help: "How many extracted queries may search the saved index for one customer message. Default 6." },
  { key: "answering_max_context_items", field: "maxContextItems", type: "number", min: 1, max: 40, label: "Max matched items sent to the AI", labelBn: "AI-কে পাঠানো সর্বোচ্চ মিলে-যাওয়া তথ্য", help: "Cap on merged memory/product/FAQ items in the unified-answer context. Default 12." },
  { key: "answering_max_context_chars", field: "maxContextChars", type: "number", min: 500, max: 40000, label: "Max matched-data characters sent to the AI", labelBn: "AI-কে পাঠানো তথ্যের সর্বোচ্চ অক্ষর", help: "Character cap for the matched saved data in one answer. Default 9000." },
  { key: "answering_live_revalidation_enabled", field: "liveRevalidationEnabled", type: "boolean", label: "Re-check live facts before reusing an answer", labelBn: "লাইভ তথ্য আবার যাচাই করা", help: "A stored answer mentioning price/stock/order/delivery facts is never reused stale: it is re-fetched live through the connector routes, or the full process runs instead." },
  { key: "answering_faq_revalidate_hours", field: "faqRevalidateHours", type: "number", min: 0, max: 8760, label: "Live-fact freshness (hours)", labelBn: "লাইভ তথ্য কত ঘণ্টা টাটকা থাকে", help: "Hours after which a stored answer containing live facts must be revalidated before reuse. Default 24." },
  { key: "answering_faq_ttl_days", field: "faqTtlDays", type: "number", min: 0, max: 3650, label: "Learned FAQ lifetime (days, 0 = forever)", labelBn: "শেখা FAQ-এর মেয়াদ (দিন)", help: "Learned FAQ entries expire after this many days and stop being reused. Default 90." },
  { key: "answering_learning_enabled", field: "learningEnabled", type: "boolean", label: "Learn answers into FAQ", labelBn: "উত্তর শিখে FAQ-তে সেভ করা", help: "Log every Q/A and, after the thresholds below, save it as FAQ so most future answers come from FAQ. A new question always runs the full process." },
  { key: "answering_learning_min_repeats", field: "learningMinRepeats", type: "number", min: 1, max: 1000, label: "Learning: minimum repeats", labelBn: "শেখা: সর্বনিম্ন কতবার একই প্রশ্ন", help: "The same question must be answered at least this many times before it can become FAQ. Default 3." },
  { key: "answering_learning_min_age_hours", field: "learningMinAgeHours", type: "number", min: 0, max: 8760, label: "Learning: minimum age (hours)", labelBn: "শেখা: সর্বনিম্ন বয়স (ঘণ্টা)", help: "Hours since the question was first seen before it can become FAQ — time proves it is a real recurring question. Default 24." },
  { key: "answering_learning_min_confidence", field: "learningMinConfidence", type: "number", min: 0, max: 1, label: "Learning: minimum answer confidence (0–1)", labelBn: "শেখা: সর্বনিম্ন উত্তরের নিশ্চয়তা", help: "Average grounded-answer confidence needed before learning. Default 0.75." },
  { key: "answering_learning_min_accuracy", field: "learningMinAccuracy", type: "number", min: 0, max: 1, label: "Learning: minimum accuracy (0–1)", labelBn: "শেখা: সর্বনিম্ন নির্ভুলতা", help: "Feedback accuracy (positive share) needed before learning; with no feedback yet, confidence stands in. Default 0.8." },
  { key: "answering_clarify_enabled", field: "clarifyEnabled", type: "boolean", label: "Ask one clarifying question when unsure", labelBn: "নিশ্চিত না হলে একটি প্রশ্ন করা", help: "When matched data is weak/ambiguous (confidence below the threshold), the AI asks ONE clarifying question instead of guessing an answer." },
  { key: "answering_clarify_threshold", field: "clarifyThreshold", type: "number", min: 0, max: 1, label: "Clarifying-question confidence threshold (0–1)", labelBn: "স্পষ্টীকরণ প্রশ্নের সীমা", help: "Match confidence below this (0 to 1) triggers one clarifying question instead of a guessed answer. Default 0.35." },
  { key: "answering_synonym_learning_enabled", field: "synonymLearningEnabled", type: "boolean", label: "Learn Banglish synonym suggestions", labelBn: "Banglish সমার্থক শব্দ শেখা", help: "Extraction/feedback may suggest synonym pairs (e.g. dam = price). Suggestions wait as candidates until owner/portal approves; only approved synonyms are applied." },
  { key: "answering_learning_approval_required", field: "learningApprovalRequired", type: "boolean", label: "Learning needs approval before FAQ goes live", labelBn: "FAQ চালুর আগে অনুমোদন লাগবে", help: "ON: learned Q/A waits as a candidate until owner/portal approves it. OFF: it becomes a live FAQ automatically once thresholds pass." },
];
export const ANSWERING_KEYS = ANSWERING_SETTING_DEFS.map((d) => d.key);
const defByKey = new Map(ANSWERING_SETTING_DEFS.map((d) => [d.key, d]));

const clampNum = (v: unknown, def: AnsweringSettingDef): number => {
  const n = Number(v);
  const fallback = Number(ANSWERING_DEFAULTS[def.field]);
  if (!Number.isFinite(n)) return fallback;
  const lo = def.min ?? 0; const hi = def.max ?? Number.MAX_SAFE_INTEGER;
  return Math.min(hi, Math.max(lo, n));
};

/** Pure: coerce stored string rows (client over platform) into settings. */
export function resolveAnsweringSettings(
  clientRows: Record<string, string> = {},
  platformRows: Record<string, string> = {},
): AnsweringSettings {
  const out: AnsweringSettings = { ...ANSWERING_DEFAULTS };
  for (const def of ANSWERING_SETTING_DEFS) {
    const raw = clientRows[def.key] !== undefined && clientRows[def.key] !== ""
      ? clientRows[def.key]
      : platformRows[def.key] !== undefined && platformRows[def.key] !== ""
        ? platformRows[def.key] : undefined;
    if (raw === undefined) continue;
    if (def.type === "boolean") (out as any)[def.field] = raw === "true" || raw === "1";
    else (out as any)[def.field] = clampNum(raw, def);
  }
  out.maxQueries = Math.floor(out.maxQueries);
  out.maxContextItems = Math.floor(out.maxContextItems);
  out.maxContextChars = Math.floor(out.maxContextChars);
  out.learningMinRepeats = Math.floor(out.learningMinRepeats);
  return out;
}

/** Validate one registry value for an answering_* key (classified message). */
export function answeringValueError(key: string, value: unknown): string | null {
  const def = defByKey.get(key);
  if (!def || value === null || value === undefined || value === "") return null;
  if (def.type === "boolean")
    return value === true || value === false || value === "true" || value === "false"
      ? null : "must be on or off.";
  const n = Number(value);
  if (!Number.isFinite(n)) return "enter a number.";
  if (def.min !== undefined && n < def.min) return `must be at least ${def.min}.`;
  if (def.max !== undefined && n > def.max) return `must be at most ${def.max}.`;
  return null;
}

const cache = new Map<string, { at: number; v: AnsweringSettings }>();
export const invalidateAnsweringSettings = (clientKey?: string): void => {
  if (!clientKey) { cache.clear(); return; }
  cache.delete(clientKey);
};

async function rowsFor(scopeKey: string): Promise<Record<string, string>> {
  try {
    const rows: any[] = await db.chatbotSetting.findMany({ where: { clientKey: scopeKey } });
    return Object.fromEntries((rows || [])
      .filter((r) => ANSWERING_KEYS.includes(r.key))
      .map((r) => [r.key, String(r.value)]));
  } catch { return {}; }
}

/** Effective answering settings for one client (60s cache, DB-down = defaults). */
export async function getAnsweringSettings(clientKey: string): Promise<AnsweringSettings> {
  const key = String(clientKey || "default");
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.v;
  const [client, platform] = await Promise.all([
    key === "platform" ? Promise.resolve({}) : rowsFor(key),
    rowsFor("platform"),
  ]);
  const v = resolveAnsweringSettings(client, platform);
  cache.set(key, { at: Date.now(), v });
  return v;
}
