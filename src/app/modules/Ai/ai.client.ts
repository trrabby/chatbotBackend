import { aiConfig as envAiConfig } from "../../../config/ai.config";
import { SettingsService } from "../Settings/settings.service";
export interface AiMessage { role: "system" | "user" | "assistant"; content: string; }
/**
 * Provider-agnostic AI client, patterned on the shop's Design/ai.client.ts:
 * provider / model / api_key / base_url all come from config, and callers must
 * handle a null return (no key, or provider error) with template answers.
 * V2: callers pass a language hint ("Reply in Bangla…") as a system message.
 * V3.2: config is RESOLVED per call via the Settings module — shop
 * SiteSettings (secret keys, server-to-server) > chatbot DB overrides > .env.
 * Resolution is cached (~60s) and best-effort: if the shop is unreachable the
 * .env values apply and chat never crashes because a settings fetch failed.
 */
const resolvedAi = async () => {
  try { return await SettingsService.getAiConfig(); } catch { return envAiConfig; }
};
/** V4.8: per-request AI timeout (ms). V4.7 had none — a hung provider hung the customer's chat forever. */
const aiTimeoutMs = () => Math.max(3000, Number(process.env.AI_TIMEOUT_MS || 25000) || 25000);
/** V4.8: the last AI failure (provider, HTTP status, message) — logged, and readable by diagnostics. V4.7 swallowed
 *  every error into `null`, so a wrong model name / bad key / quota error looked exactly like "no AI configured". */
export const lastAiError: { at?: string; provider?: string; model?: string; status?: number; message?: string } = {};
let aiCooldownUntil = 0;
export const aiInCooldown = (): boolean => Date.now() < aiCooldownUntil;
const noteAiError = (provider: string, model: string, status: number, message: string) => {
  if (status === 429) { aiCooldownUntil = Date.now() + Math.max(10_000, Number(process.env.AI_429_COOLDOWN_MS || 60_000) || 60_000); console.error("[ai] 429 quota — template fallback during cooldown, quota reserved"); }
  Object.assign(lastAiError, { at: new Date().toISOString(), provider, model, status, message: message.slice(0, 300) });
  console.error(`[ai] ${provider}/${model} failed (HTTP ${status || "network"}): ${message.slice(0, 300)}`);
};
/** Models that accept ONLY the default temperature (gpt-5*, o-series): sending a temperature is a 400 → silent fallback.
 *  Everywhere else temperature is 0: identical questions must not
 *  fluctuate between answers (grounded replies are deterministic
 *  templates; this keeps composed replies stable too). */
const rejectsTemperature = (model: string) => /^(gpt-5|o1|o3|o4)/i.test(model.trim());
/** Merge consecutive same-role turns and make sure the first non-system turn is the user's — Anthropic/Gemini require it. */
export function normaliseTurns(messages: AiMessage[]): { system: string; turns: { role: "user" | "assistant"; content: string }[] } {
  const system = messages.filter(m => m.role === "system").map(m => m.content).join("\n\n");
  const turns: { role: "user" | "assistant"; content: string }[] = [];
  for (const m of messages.filter(x => x.role !== "system")) {
    const role = m.role === "assistant" ? "assistant" : "user";
    if (turns.length && turns[turns.length - 1].role === role) turns[turns.length - 1].content += `\n${m.content}`;
    else turns.push({ role, content: m.content });
  }
  while (turns.length && turns[0].role !== "user") turns.shift();
  return { system, turns };
}
export async function aiChat(messages: AiMessage[]): Promise<string | null> {
  if (aiInCooldown()) return null; // V5.5: 429 fallback — callers answer from templates/shop facts, never an error
  const aiConfig = await resolvedAi();
  if (!aiConfig.apiKey) return null;
  const provider = aiConfig.provider || "openai-compatible"; const model = aiConfig.model;
  try {
    if (provider === "anthropic") {
      const { system, turns } = normaliseTurns(messages);
      const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal: AbortSignal.timeout(aiTimeoutMs()),
        headers: { "content-type": "application/json", "x-api-key": aiConfig.apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: 700, temperature: 0, system, messages: turns }) });
      if (!r.ok) { noteAiError(provider, model, r.status, await r.text().catch(() => "")); return null; }
      const j: any = await r.json();
      return j?.content?.find((c: any) => c?.type === "text")?.text ?? j?.content?.[0]?.text ?? null;
    }
    if (provider === "gemini") {
      // V4.8: real roles + systemInstruction (V4.7 flattened system + history + question into ONE string).
      const { system, turns } = normaliseTurns(messages);
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        { method: "POST", signal: AbortSignal.timeout(aiTimeoutMs()), headers: { "content-type": "application/json", "x-goog-api-key": aiConfig.apiKey },
          body: JSON.stringify({ ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), generationConfig: { temperature: 0 }, contents: turns.map(t => ({ role: t.role === "assistant" ? "model" : "user", parts: [{ text: t.content }] })) }) });
      if (!r.ok) { noteAiError(provider, model, r.status, await r.text().catch(() => "")); return null; }
      const j: any = await r.json();
      return j?.candidates?.[0]?.content?.parts?.map((x: any) => x?.text || "").join("") || null;
    }
    const call = (withTemp: boolean) => fetch(`${aiConfig.baseUrl}/chat/completions`, { method: "POST", signal: AbortSignal.timeout(aiTimeoutMs()),
      headers: { "content-type": "application/json", authorization: `Bearer ${aiConfig.apiKey}` },
      body: JSON.stringify({ model, messages, ...(withTemp ? { temperature: 0 } : {}) }) });
    let r = await call(!rejectsTemperature(model));
    if (r.status === 400) { const body = await r.clone().text().catch(() => ""); if (/temperature/i.test(body)) r = await call(false); }
    if (!r.ok) { noteAiError(provider, model, r.status, await r.text().catch(() => "")); return null; }
    const j: any = await r.json();
    return j?.choices?.[0]?.message?.content ?? null;
  } catch (e: any) { noteAiError(provider, model, 0, e?.name === "TimeoutError" ? `timed out after ${aiTimeoutMs()}ms` : String(e?.message || e)); return null; }
}
/**
 * V4.4 — which model reads pictures? Resolution order:
 *   1. an explicit vision model (shop setting chatbot_ai_vision_model >
 *      DB override > .env AI_VISION_MODEL) — always wins;
 *   2. DERIVED from the configured provider + chat model, so picture search
 *      works with the same AI setup as chat (the V4.3 bug: setup said "AI
 *      OK" while image search demanded a separate AI_VISION_MODEL env):
 *      - anthropic / gemini: the configured chat models are multimodal —
 *        use the chat model itself;
 *      - openai / openai-compatible: the chat model itself when it is a
 *        known vision family (gpt-4*, gpt-5*, *-vision, llava, qwen-vl…),
 *        otherwise the provider's small multimodal default "gpt-4o-mini".
 * Returns "" only when nothing sensible can be derived. Pure — unit-tested.
 */
export function resolveVisionModel(provider: string, model: string, explicit?: string): string {
  const ex = (explicit || "").trim();
  if (ex) return ex;
  const p = (provider || "openai-compatible").toLowerCase();
  const m = (model || "").trim();
  if (p === "anthropic" || p === "gemini") return m;
  if (/gpt-4|gpt-5|vision|llava|qwen[^ ]*vl|pixtral|internvl/i.test(m)) return m;
  return "gpt-4o-mini";
}
/** V4.4: the effective vision model for the RESOLVED Ai config. */
export const effectiveVisionModel = (aiConfig: { provider: string; model: string; visionModel?: string }): string =>
  resolveVisionModel(aiConfig.provider, aiConfig.model, aiConfig.visionModel || envAiConfig.visionModel);
const VISION_PROMPT = "Describe this product photo in 3-8 short search keywords a shop catalogue would use (product type, colour, material, brand if visible). Keywords only, comma separated.";
/**
 * Picture search: describe an image in searchable product words.
 * Returns null when vision is not configured (no AI key) or the provider
 * errors — callers degrade gracefully. V4.4: uses the RESOLVED Ai config
 * (shop settings first) and the derived/explicit vision model, on all
 * three provider families.
 */
export async function aiVisionDescribe(imageBase64: string, mime = "image/jpeg"): Promise<string | null> {
  const aiConfig = await resolvedAi();
  const visionModel = effectiveVisionModel(aiConfig);
  if (!aiConfig.apiKey || !visionModel) return null;
  try {
    if (aiConfig.provider === "anthropic") {
      const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST",
        headers: { "content-type": "application/json", "x-api-key": aiConfig.apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: visionModel, max_tokens: 200, messages: [
          { role: "user", content: [
            { type: "image", source: { type: "base64", media_type: mime, data: imageBase64 } },
            { type: "text", text: VISION_PROMPT },
          ] },
        ] }) });
      if (!r.ok) return null; const j: any = await r.json();
      return j?.content?.[0]?.text ?? null;
    }
    if (aiConfig.provider === "gemini") {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${visionModel}:generateContent`,
        { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": aiConfig.apiKey }, body: JSON.stringify({ contents: [{ parts: [
          { text: VISION_PROMPT },
          { inlineData: { mimeType: mime, data: imageBase64 } },
        ] }] }) });
      if (!r.ok) return null; const j: any = await r.json();
      return j?.candidates?.[0]?.content?.parts?.[0]?.text ?? null;
    }
    const r = await fetch(`${aiConfig.baseUrl}/chat/completions`, { method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${aiConfig.apiKey}` },
      body: JSON.stringify({ model: visionModel, temperature: 0, messages: [
        { role: "user", content: [
          { type: "text", text: VISION_PROMPT },
          { type: "image_url", image_url: { url: `data:${mime};base64,${imageBase64}` } },
        ] },
      ] }) });
    if (!r.ok) return null; const j: any = await r.json();
    return j?.choices?.[0]?.message?.content ?? null;
  } catch { return null; }
}
export interface AiTestResult { ok: boolean; provider: string; model: string; reply?: string; latencyMs: number; error?: string }
/**
 * V4.6 — REAL AI connection test. The /setup checklist only proves a key
 * EXISTS; this sends an actual short prompt to the configured provider /
 * model (same resolved config as chat: shop settings > DB > .env) and
 * returns the AI's genuine reply — or the provider's real error (HTTP
 * status + message), never a swallowed null. Powers POST /api/setup/test-ai
 * and the "Test AI connection" buttons on /setup and /admin.
 */
export async function testAiConnection(): Promise<AiTestResult> {
  const aiConfig = await resolvedAi();
  const base: AiTestResult = { ok: false, provider: aiConfig.provider, model: aiConfig.model, latencyMs: 0 };
  if (!aiConfig.apiKey) return { ...base, error: "No AI API key is configured — set chatbot_ai_api_key in the shop's Chatbot settings (or AI_API_KEY in .env) first." };
  const prompt = "Reply with a one-line greeting for a customer named Test.";
  const started = Date.now();
  const fail = async (r: Response): Promise<AiTestResult> => {
    const body = await r.text().catch(() => "");
    let detail = body.slice(0, 240).replace(/\s+/g, " ").trim();
    try { const j = JSON.parse(body); detail = String(j?.error?.message || j?.message || detail); } catch { /* keep raw snippet */ }
    return { ...base, latencyMs: Date.now() - started, error: `The AI provider answered HTTP ${r.status}${detail ? `: ${detail}` : ""}` };
  };
  try {
    if (aiConfig.provider === "anthropic") {
      const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST",
        headers: { "content-type": "application/json", "x-api-key": aiConfig.apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: aiConfig.model, max_tokens: 100, messages: [{ role: "user", content: prompt }] }) });
      if (!r.ok) return fail(r);
      const j: any = await r.json();
      const text = String(j?.content?.[0]?.text || "").trim();
      return text ? { ...base, ok: true, reply: text, latencyMs: Date.now() - started } : { ...base, latencyMs: Date.now() - started, error: "The provider answered but returned no text." };
    }
    if (aiConfig.provider === "gemini") {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${aiConfig.model}:generateContent`,
        { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": aiConfig.apiKey }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }) });
      if (!r.ok) return fail(r);
      const j: any = await r.json();
      const text = String(j?.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
      return text ? { ...base, ok: true, reply: text, latencyMs: Date.now() - started } : { ...base, latencyMs: Date.now() - started, error: "The provider answered but returned no text." };
    }
    const r = await fetch(`${aiConfig.baseUrl}/chat/completions`, { method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${aiConfig.apiKey}` },
      body: JSON.stringify({ model: aiConfig.model, messages: [{ role: "user", content: prompt }], temperature: 0 }) });
    if (!r.ok) return fail(r);
    const j: any = await r.json();
    const text = String(j?.choices?.[0]?.message?.content || "").trim();
    return text ? { ...base, ok: true, reply: text, latencyMs: Date.now() - started } : { ...base, latencyMs: Date.now() - started, error: "The provider answered but returned no text." };
  } catch (e) {
    return { ...base, latencyMs: Date.now() - started, error: `Could not reach the AI provider at ${aiConfig.provider === "openai-compatible" || aiConfig.provider === "openai" ? aiConfig.baseUrl : aiConfig.provider}: ${e instanceof Error ? e.message : String(e)}` };
  }
}
export const visionConfigured = (): boolean => Boolean(envAiConfig.apiKey && effectiveVisionModel(envAiConfig));
/** Like visionConfigured(), but the whole config comes from RESOLVED settings. */
export const visionConfiguredAsync = async (): Promise<boolean> => { const c = await resolvedAi(); return Boolean(c.apiKey && effectiveVisionModel(c)); };
