import { aiConfig as envAiConfig } from "../../../config/ai.config";
import { SettingsService } from "../Settings/settings.service";
import { shopConfig } from "../../../config/shop.config";
/**
 * V5.0 — embeddings for the product knowledge index, at ZERO new cost.
 *
 * The rule the owner approved V5.0 on: NO new service, NO new key, NO new
 * bill. So embeddings ride the AI provider that is ALREADY configured for
 * chat (same resolution as the chat model: shop settings > chatbot DB >
 * .env):
 *   - provider "gemini"            → Gemini's embedding endpoint (free
 *     tier), model gemini-embedding-001 unless overridden;
 *   - provider "openai"/"openai-compatible" → that provider's /embeddings
 *     endpoint with the same key/base URL, model text-embedding-3-small
 *     unless overridden;
 *   - anything else (anthropic has no embeddings API; openai-compatible
 *     hosts like Groq don't serve /embeddings; or no key at all) → the
 *     BUILT-IN local TF-IDF vectoriser below: real vectors computed from
 *     the documents themselves, in-process, no downloads, no dependency,
 *     no cost. Retrieval quality is lower than a neural embedding but the
 *     feature genuinely works, and the setup page labels the mode
 *     honestly instead of pretending.
 * The model can be overridden with the chatbot_embedding_model setting /
 * CHATBOT_EMBEDDING_MODEL env. A failed provider call returns null and
 * the caller falls back to local mode — never an exception, never a
 * broken chat.
 */
export const LOCAL_EMBEDDING_ID = "local:tfidf-v1";
export const DEFAULT_GEMINI_EMBEDDING_MODEL = "gemini-embedding-001";
export const DEFAULT_OPENAI_EMBEDDING_MODEL = "text-embedding-3-small";

/** V5.1: the stored-vector size is part of the backend id, so changing EMBEDDING_DIMENSIONS re-embeds once instead of mixing sizes. */
const dimsSuffix = (): string => (shopConfig.productIndex.embeddingDimensions > 0 ? `@${shopConfig.productIndex.embeddingDimensions}` : "");
export interface EmbeddingBackend { kind: "gemini" | "openai" | "local"; model: string; /** stored on every index row: "<kind>:<model>" or LOCAL_EMBEDDING_ID */ id: string; label: string }

/** Pure: which backend do these (already-resolved) AI settings give us? */
export function embeddingBackendFor(cfg: { provider: string; apiKey: string; embeddingModel?: string }): EmbeddingBackend {
  const override = (cfg.embeddingModel || "").trim();
  const local: EmbeddingBackend = { kind: "local", model: "tfidf-v1", id: LOCAL_EMBEDDING_ID, label: "built-in local matcher (TF-IDF — no embedding provider)" };
  if (!cfg.apiKey) return local;
  const p = (cfg.provider || "openai-compatible").toLowerCase();
  if (p === "gemini") {
    const model = override || DEFAULT_GEMINI_EMBEDDING_MODEL;
    return { kind: "gemini", model, id: `gemini:${model}${dimsSuffix()}`, label: `Gemini embeddings (${model}, existing AI key)` };
  }
  if (p === "openai" || p === "openai-compatible") {
    const model = override || DEFAULT_OPENAI_EMBEDDING_MODEL;
    return { kind: "openai", model, id: `openai-compatible:${model}${/text-embedding-3/.test(model) ? dimsSuffix() : ""}`, label: `OpenAI-compatible embeddings (${model}, existing AI key)` };
  }
  return local; // anthropic & others expose no embeddings endpoint
}

export interface EmbeddingSettings { provider: string; apiKey: string; baseUrl: string; backend: EmbeddingBackend }
/** Resolve the embedding settings exactly like the chat AI config. */
export async function resolveEmbeddingSettings(): Promise<EmbeddingSettings> {
  try {
    const c = await SettingsService.getAiConfig();
    return { provider: c.provider, apiKey: c.apiKey, baseUrl: c.baseUrl, backend: embeddingBackendFor({ provider: c.provider, apiKey: c.apiKey, embeddingModel: c.embeddingModel || envAiConfig.embeddingModel }) };
  } catch {
    return { provider: envAiConfig.provider, apiKey: envAiConfig.apiKey, baseUrl: envAiConfig.baseUrl, backend: embeddingBackendFor({ provider: envAiConfig.provider, apiKey: envAiConfig.apiKey, embeddingModel: envAiConfig.embeddingModel }) };
  }
}

const embedTimeoutMs = () => Math.max(5000, Number(process.env.EMBEDDING_TIMEOUT_MS || 30000) || 30000);
const isVector = (v: unknown): v is number[] => Array.isArray(v) && v.length > 0 && v.every(n => typeof n === "number" && Number.isFinite(n));

/**
 * Embed a batch of texts with the configured provider backend. Returns
 * one vector per input text, or null when the backend is local OR the
 * provider call failed / returned unusable data — the caller then uses
 * local TF-IDF mode for the whole index (one index, one mode: vectors
 * from different models are never mixed, their cosine scores would be
 * meaningless).
 */
/** V5.1: 4 decimals keep cosine ranking intact and cut the stored JSON by ~60%. */
const compact = (v: number[]): number[] => v.map(n => Math.round(n * 1e4) / 1e4);
export async function embedTexts(texts: string[], settings: EmbeddingSettings, kind: "document" | "query" = "document"): Promise<number[][] | null> {
  const dims = shopConfig.productIndex.embeddingDimensions;
  const { backend } = settings;
  if (backend.kind === "local" || !settings.apiKey || !texts.length) return null;
  const out: number[][] = [];
  try {
    if (backend.kind === "gemini") {
      // batchEmbedContents accepts up to 100 requests per call.
      for (let i = 0; i < texts.length; i += 100) {
        const chunk = texts.slice(i, i + 100);
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${backend.model}:batchEmbedContents`, {
          method: "POST", signal: AbortSignal.timeout(embedTimeoutMs()),
          headers: { "content-type": "application/json", "x-goog-api-key": settings.apiKey },
          body: JSON.stringify({ requests: chunk.map(text => ({ model: `models/${backend.model}`, content: { parts: [{ text }] }, taskType: kind === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT", ...(dims > 0 ? { outputDimensionality: dims } : {}) })) }),
        });
        if (!r.ok) { console.error(`[embeddings] gemini/${backend.model} failed (HTTP ${r.status}) — product index will use the local matcher.`); return null; }
        const j: any = await r.json();
        const vecs = (j?.embeddings || []).map((e: any) => e?.values);
        if (vecs.length !== chunk.length || !vecs.every(isVector)) return null;
        out.push(...vecs.map(compact));
      }
      return out;
    }
    // openai / openai-compatible: POST {baseUrl}/embeddings
    for (let i = 0; i < texts.length; i += 50) {
      const chunk = texts.slice(i, i + 50);
      const r = await fetch(`${settings.baseUrl}/embeddings`, {
        method: "POST", signal: AbortSignal.timeout(embedTimeoutMs()),
        headers: { "content-type": "application/json", authorization: `Bearer ${settings.apiKey}` },
        body: JSON.stringify({ model: backend.model, input: chunk, ...(dims > 0 && /text-embedding-3/.test(backend.model) ? { dimensions: dims } : {}) }),
      });
      if (!r.ok) { console.error(`[embeddings] ${settings.provider}/${backend.model} /embeddings failed (HTTP ${r.status}) — product index will use the local matcher.`); return null; }
      const j: any = await r.json();
      const rows = [...(j?.data || [])].sort((a: any, b: any) => (a?.index ?? 0) - (b?.index ?? 0));
      const vecs = rows.map((d: any) => d?.embedding);
      if (vecs.length !== chunk.length || !vecs.every(isVector)) return null;
      out.push(...vecs.map(compact));
    }
    return out;
  } catch (e) {
    console.error(`[embeddings] provider call failed (${e instanceof Error ? e.message : String(e)}) — product index will use the local matcher.`);
    return null;
  }
}
/** Embed ONE text (the customer's problem at query time). */
export async function embedQuery(text: string, settings: EmbeddingSettings): Promise<number[] | null> {
  const v = await embedTexts([text], settings, "query");
  return v && v[0] ? v[0] : null;
}

/* ── Local TF-IDF vectoriser (the zero-cost fallback) ──────────────────
 * Classic TF-IDF over the index documents themselves: vocabulary = the
 * corpus's own terms (document-frequency capped), sublinear TF, smoothed
 * IDF, L2-normalised vectors. A problem statement and a product document
 * that share meaningful terms land close together — exactly the signal
 * the solution flow needs when no neural embedding is available. Pure
 * functions; unit-tested in tests/v50-index.mjs. */
const TFIDF_STOPWORDS = new Set("the a an and or of for to in on with my i have has is are was were do does did you your me it its this that these those any anything something some please tell about what which who when where why how can could should would will just very much many been being am be get got feel feels".split(" "));
/** Light English plural stemming so chip queries match singular
 *  memory ("notices"→notice, "fees"→fee, "classes"→class). Applied
 *  on BOTH index and query sides; Bangla tokens are untouched. */
const stemToken = (t: string): string => {
  if (!/^[a-z][a-z-]*$/.test(t) || t.length <= 3) return t;
  if (t.endsWith("ies") && t.length > 4) return t.slice(0, -3) + "y";
  if (/(sses|shes|ches|xes|zes)$/.test(t)) return t.slice(0, -2);
  if (t.endsWith("s") && !t.endsWith("ss") && !t.endsWith("us")) return t.slice(0, -1);
  return t;
};
export const tokeniseForIndex = (text: string): string[] =>
  (String(text || "").toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu) || [])
    .filter(t => t.length >= 2 && !TFIDF_STOPWORDS.has(t)).map(stemToken);
export interface TfidfModel { vocab: string[]; idf: number[]; index: Map<string, number> }
export function buildTfidfModel(documents: string[], maxVocab = 4096): TfidfModel {
  const df = new Map<string, number>();
  for (const doc of documents) for (const t of new Set(tokeniseForIndex(doc))) df.set(t, (df.get(t) || 0) + 1);
  const vocab = [...df.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, maxVocab).map(([t]) => t);
  const n = Math.max(1, documents.length);
  const idf = vocab.map(t => Math.log((1 + n) / (1 + (df.get(t) || 0))) + 1);
  return { vocab, idf, index: new Map(vocab.map((t, i) => [t, i])) };
}
export function tfidfVector(model: TfidfModel, text: string): number[] {
  const v = new Array<number>(model.vocab.length).fill(0);
  const counts = new Map<number, number>();
  for (const t of tokeniseForIndex(text)) { const i = model.index.get(t); if (i !== undefined) counts.set(i, (counts.get(i) || 0) + 1); }
  let norm = 0;
  for (const [i, c] of counts) { v[i] = (1 + Math.log(c)) * model.idf[i]; norm += v[i] * v[i]; }
  norm = Math.sqrt(norm);
  if (norm > 0) for (let i = 0; i < v.length; i++) v[i] /= norm;
  return v;
}
/** Cosine similarity; dimension mismatch or a zero vector scores 0. */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  const d = Math.sqrt(na) * Math.sqrt(nb);
  return d > 0 ? dot / d : 0;
}
