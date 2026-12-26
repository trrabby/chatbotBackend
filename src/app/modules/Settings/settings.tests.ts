/**
 * Settings/email round — classified "Test" actions for the settings form.
 * Every test makes a REAL attempt (AI provider prompt, Meta Graph identity
 * probe, webhook POST) and reports ok/code/message/messageBn — never a
 * fake success. Unsaved form values may be passed as overrides; a blank
 * secret override means "use the saved secret" (set-not-shown rule).
 */
import { messageBnFor } from "../../../shared/errors";
import { audit } from "../Platform/platform.audit";
import { SettingsService } from "./settings.service";
import { ChannelsService } from "../Channels/channels.service";
import { listChannelsForClient, normaliseChannel } from "../Channels/store";
import { assertUrlSafe } from "../KnowledgeBase/website.crawl";
import { emailRouting, isEmailAddress, renderEmailTemplate, resolveSmtpConfig, sendEmail, smtpPublicView, verifySmtp, type SmtpOverrides } from "../Email/email.service";

export interface SettingsTestResult {
  ok: boolean; code: string; message: string; messageBn: string; latencyMs: number;
  [k: string]: unknown;
}
const result = (ok: boolean, code: string, message: string, started: number, extra: Record<string, unknown> = {}): SettingsTestResult =>
  ({ ok, code, message, messageBn: messageBnFor(code, message), latencyMs: Date.now() - started, ...extra });
const auditTest = (kind: string, clientKey: string | undefined, actor: any, out: SettingsTestResult) =>
  void audit({ clientKey: clientKey || null, actorType: (actor?.actorType || "owner") as any, actorId: actor?.actorId || null,
    action: `settings.test.${kind}`, metadata: { ok: out.ok, code: out.code, latencyMs: out.latencyMs }, ip: actor?.ip || null });

/* ── AI key test ──────────────────────────────────────────────────────── */
export interface AiTestOverrides {
  provider?: unknown; model?: unknown; apiKey?: unknown; baseUrl?: unknown;
  chatbot_ai_provider?: unknown; chatbot_ai_model?: unknown;
  chatbot_ai_api_key?: unknown; chatbot_ai_base_url?: unknown;
}
export function classifyAiHttp(status: number, bodyText: string): { code: string; message: string } {
  const t = bodyText.toLowerCase();
  if (status === 401 || status === 403 || /invalid.*api key|api key.*invalid|incorrect api key|unauthorized|permission/.test(t))
    return { code: "AI_AUTH_FAILED", message: `The AI provider rejected the API key (HTTP ${status}) — check the key for this provider.` };
  if (status === 404 || /model.*not found|not found.*model|unknown model|does not exist/.test(t))
    return { code: "AI_MODEL_NOT_FOUND", message: `The AI model was not found (HTTP ${status}) — check the model name for this provider.` };
  if (status === 429 || /quota|rate limit|resource_exhausted/.test(t))
    return { code: "AI_RATE_LIMITED", message: "The AI provider quota/rate limit is exhausted (HTTP 429) — wait, or check the provider plan." };
  if (status >= 500)
    return { code: "AI_TEST_FAILED", message: `The AI provider returned a server error (HTTP ${status}) — try again shortly.` };
  return { code: "AI_TEST_FAILED", message: `The AI provider answered HTTP ${status} — check provider, model and base URL.` };
}

export async function testAiSettings(input: {
  scope: "platform" | "client"; clientKey?: string; overrides?: AiTestOverrides; actor?: any;
}): Promise<SettingsTestResult> {
  const started = Date.now();
  const resolved = await SettingsService.getAiConfig(input.scope === "client" ? input.clientKey : undefined)
    .catch(() => ({ provider: "openai-compatible", model: "gpt-4o-mini", apiKey: "", baseUrl: "https://api.openai.com/v1", visionModel: "", embeddingModel: "" }));
  const o = input.overrides || {};
  const str = (...vals: unknown[]) => { for (const v of vals) if (v !== undefined && v !== null && String(v).trim() !== "") return String(v).trim(); return ""; };
  const provider = (str(o.provider, o.chatbot_ai_provider) || resolved.provider || "openai-compatible").toLowerCase();
  const model = str(o.model, o.chatbot_ai_model) || resolved.model || "gpt-4o-mini";
  const apiKey = str(o.apiKey, o.chatbot_ai_api_key) || resolved.apiKey || "";
  const baseUrl = (str(o.baseUrl, o.chatbot_ai_base_url) || resolved.baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
  const meta = { provider, model, scope: input.scope, clientKey: input.clientKey || null, keySet: !!apiKey };
  const done = (out: SettingsTestResult) => { auditTest("ai", input.clientKey, input.actor, out); return out; };
  if (!apiKey)
    return done(result(false, "AI_NOT_CONFIGURED", "No AI API key is configured — set the AI API key in Settings → AI engine first (blank keeps the saved key).", started, meta));
  const prompt = "Reply with a one-line greeting for a customer named Test.";
  const timeoutMs = Math.min(60_000, Math.max(3_000, Number(process.env.AI_TIMEOUT_MS || 25_000) || 25_000));
  try {
    let r: Response; let extract: (j: any) => string;
    if (provider === "anthropic") {
      r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal: AbortSignal.timeout(timeoutMs),
        headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: 100, messages: [{ role: "user", content: prompt }] }) });
      extract = (j) => String(j?.content?.find((c: any) => c?.type === "text")?.text || j?.content?.[0]?.text || "");
    } else if (provider === "gemini") {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        { method: "POST", signal: AbortSignal.timeout(timeoutMs),
          headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }) });
      extract = (j) => (j?.candidates?.[0]?.content?.parts || []).map((x: any) => x?.text || "").join("");
    } else {
      r = await fetch(`${baseUrl}/chat/completions`, { method: "POST", signal: AbortSignal.timeout(timeoutMs),
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }] }) });
      extract = (j) => String(j?.choices?.[0]?.message?.content || "");
    }
    if (!r.ok) {
      const body = await r.text().catch(() => "");
      let detail = body.replace(/\s+/g, " ").slice(0, 240);
      try { const j = JSON.parse(body); detail = String(j?.error?.message || j?.message || detail).slice(0, 240); } catch { /* raw */ }
      const { code, message } = classifyAiHttp(r.status, body);
      return done(result(false, code, message, started, { ...meta, status: r.status, detail }));
    }
    const reply = extract(await r.json().catch(() => null)).trim();
    if (!reply) return done(result(false, "AI_TEST_FAILED", "The AI provider answered but returned no text — check the model name.", started, { ...meta, status: r.status }));
    return done(result(true, "AI_TEST_OK", `AI connection works (${provider} / ${model}).`, started,
      { ...meta, status: r.status, reply: reply.slice(0, 300) }));
  } catch (e: any) {
    const timedOut = e?.name === "TimeoutError" || e?.name === "AbortError";
    return done(result(false, timedOut ? "AI_TIMEOUT" : "AI_UNREACHABLE",
      timedOut ? `The AI provider did not answer within ${Math.round(timeoutMs / 1000)}s.`
        : `Could not reach the AI provider${provider === "anthropic" || provider === "gemini" ? ` (${provider})` : ` at ${baseUrl}`} — check the base URL and network.`,
      started, { ...meta, detail: String(e?.message || e).slice(0, 240) }));
  }
}

/* ── channel test ─────────────────────────────────────────────────────── */
export async function testChannelSettings(input: {
  clientKey: string; channel?: unknown; actor?: any;
}): Promise<SettingsTestResult> {
  const started = Date.now();
  const done = (out: SettingsTestResult) => { auditTest("channel", input.clientKey, input.actor, out); return out; };
  const wanted = input.channel !== undefined && String(input.channel).trim() !== "" ? normaliseChannel(input.channel) : null;
  if (input.channel !== undefined && String(input.channel).trim() !== "" && !wanted)
    return done(result(false, "CHANNEL_UNKNOWN", 'Channel must be "facebook" or "whatsapp".', started, { clientKey: input.clientKey }));
  const rows = await listChannelsForClient(input.clientKey, wanted || undefined).catch(() => []);
  if (!rows.length)
    return done(result(false, "CHANNEL_NOT_CONNECTED",
      wanted ? `The ${wanted} channel is not connected for this client yet — connect it first, then test.`
        : "No Facebook/WhatsApp channel is connected for this client yet — connect one first, then test.",
      started, { clientKey: input.clientKey, channels: [] }));
  const health: any = await ChannelsService.health(input.clientKey, wanted || undefined, true)
    .catch((e: any) => ({ channels: [], healthy: false, error: String(e?.message || e) }));
  const channels = (health.channels || []).map((c: any) => ({
    channel: c.channel, externalId: c.externalId, status: c.status, hasToken: c.hasToken,
    healthy: !!c.healthy, problem: c.problem || null,
    probe: c.probe ? { ok: !!c.probe.ok, status: c.probe.status, identity: c.probe.identity || null, error: c.probe.error || null } : null,
  }));
  const bad = channels.filter((c: any) => !c.healthy);
  if (!bad.length)
    return done(result(true, "CHANNEL_TEST_OK", `Channel connection verified (${channels.map((c: any) => c.channel).join(", ")}).`, started,
      { clientKey: input.clientKey, channels }));
  const tokenBad = bad.some((c: any) => c.probe && (c.probe.status === 401 || c.probe.status === 403 || /token|oauth|permission/i.test(String(c.probe.error || ""))));
  return done(result(false, tokenBad ? "CHANNEL_TOKEN_INVALID" : "CHANNEL_TEST_FAILED",
    bad.map((c: any) => `${c.channel}: ${c.problem || c.probe?.error || `probe HTTP ${c.probe?.status ?? "?"}`}`).join(" · "),
    started, { clientKey: input.clientKey, channels }));
}

/* ── webhook test ─────────────────────────────────────────────────────── */
export async function testWebhookSettings(input: {
  clientKey?: string; url?: unknown; secret?: unknown; event?: unknown; actor?: any;
}): Promise<SettingsTestResult> {
  const started = Date.now();
  const done = (out: SettingsTestResult) => { auditTest("webhook", input.clientKey, input.actor, out); return out; };
  const raw = String(input.url || "").trim();
  if (!raw) return done(result(false, "WEBHOOK_URL_INVALID", "Enter the webhook URL to test.", started, {}));
  let url: URL;
  try {
    url = await assertUrlSafe(raw, { allowPrivate: process.env.WEBHOOK_TEST_ALLOW_PRIVATE === "true" || process.env.MEMORY_WEBSITE_ALLOW_PRIVATE === "true" });
  } catch (e: any) {
    const blocked = e?.status === 403;
    return done(result(false, blocked ? "WEBHOOK_SSRF_BLOCKED" : "WEBHOOK_URL_INVALID",
      String(e?.message || "Not a valid webhook URL."), started, { url: raw.slice(0, 300) }));
  }
  const timeoutMs = Math.min(30_000, Math.max(1_000, Number(process.env.WEBHOOK_TEST_TIMEOUT_MS || 10_000) || 10_000));
  const payload = {
    event: String(input.event || "chatbot.test"), test: true,
    clientKey: input.clientKey || null, sentAt: new Date().toISOString(),
    message: "WebCraft Chatbot webhook test — if you received this, the endpoint is reachable.",
  };
  try {
    const r = await fetch(url, { method: "POST", signal: AbortSignal.timeout(timeoutMs), redirect: "manual",
      headers: { "content-type": "application/json", "x-webcraft-chatbot-test": "1",
        ...(input.secret ? { authorization: `Bearer ${String(input.secret)}` } : {}) },
      body: JSON.stringify(payload) });
    const body = (await r.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 300);
    if (r.status >= 300 && r.status < 400)
      return done(result(false, "WEBHOOK_HTTP_ERROR", `The webhook answered a redirect (HTTP ${r.status}) — use the final URL directly.`, started,
        { url: url.toString(), status: r.status, body }));
    if (!r.ok)
      return done(result(false, "WEBHOOK_HTTP_ERROR", `The webhook server answered HTTP ${r.status} — check the endpoint and its auth.`, started,
        { url: url.toString(), status: r.status, body }));
    return done(result(true, "WEBHOOK_TEST_OK", `Webhook delivered (HTTP ${r.status}).`, started,
      { url: url.toString(), status: r.status, body }));
  } catch (e: any) {
    const timedOut = e?.name === "TimeoutError" || e?.name === "AbortError";
    return done(result(false, timedOut ? "WEBHOOK_TIMEOUT" : "WEBHOOK_UNREACHABLE",
      timedOut ? `The webhook server did not answer within ${Math.round(timeoutMs / 1000)}s.`
        : "Could not reach the webhook server — check the URL, DNS and that it accepts POST.",
      started, { url: url.toString(), detail: String(e?.cause?.message || e?.message || e).slice(0, 240) }));
  }
}

/* ── email (SMTP) test ────────────────────────────────────────────────── */
/** Real SMTP test: sends the test template to `to` (default: client
 *  notification/support email, else the From address), or verifyOnly for a
 *  connection+login check without sending. Overrides = unsaved form values;
 *  blank smtp_password keeps the saved one. */
export async function testEmailSettings(input: {
  scope: "platform" | "client"; clientKey?: string; to?: unknown; verifyOnly?: unknown;
  overrides?: SmtpOverrides; actor?: any;
}): Promise<SettingsTestResult> {
  const started = Date.now();
  const done = (out: SettingsTestResult) => { auditTest("email", input.clientKey, input.actor, out); return out; };
  if (input.verifyOnly === true || input.verifyOnly === "true") {
    const out = await verifySmtp(input.overrides);
    return done({ ...out, scope: input.scope, clientKey: input.clientKey || null, verifyOnly: true });
  }
  let to = String(input.to || "").trim();
  if (!to && input.clientKey) {
    const routing = await emailRouting(input.clientKey).catch(() => null);
    to = routing?.recipients.notification || routing?.recipients.support || "";
  }
  if (!to) {
    const cfg = await resolveSmtpConfig(input.overrides).catch(() => null);
    to = cfg?.fromEmail || "";
    if (to && !isEmailAddress(to)) to = "";
  }
  if (!to)
    return done(result(false, "EMAIL_RECIPIENT_NOT_SET",
      "Give a recipient for the test email, or set the notification/support/From email first.", started,
      { scope: input.scope, clientKey: input.clientKey || null }));
  const tpl = renderEmailTemplate("test", { sentAt: new Date().toISOString() });
  const out = await sendEmail({ to, ...tpl }, input.overrides, { clientKey: input.clientKey || null, kind: "test" });
  return done({ ...out, scope: input.scope, clientKey: input.clientKey || null, to });
}
export { smtpPublicView };
