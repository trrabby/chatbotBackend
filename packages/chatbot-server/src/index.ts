/**
 * @webcraft/chatbot-server — server-side SDK for the WebCraft Chatbot Platform.
 *
 * Zero dependencies (Node >= 18 global fetch + node:crypto).
 *
 * Three audiences:
 *  1. A shop/app backend that wants config + chat/knowledge calls + AI tools.
 *  2. A host app (e.g. a WebCraft-built site) that sends its logged-in owner
 *     into the client portal with a signed SSO token.
 *  3. WebCraft itself: provisioning, licence push and reporting calls.
 *     WebCraft is the only commercial commander — this SDK only *calls* the
 *     chatbot; the chatbot never phones home on its own.
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

/* ── config ── */
export interface ChatbotConfig {
  /** Chatbot BACKEND origin, e.g. https://chatbotapi.example.com (a trailing /api is stripped). */
  baseUrl: string;
  /** Chatbot FRONTEND origin, e.g. https://chatbot.example.com — the portal
   *  lives here, NOT on the backend. Required only for portalSsoUrl(). */
  frontendUrl?: string;
  /** Per-client key / clientID (public embed value). */
  clientKey: string;
  /** Per-client secret shown once at client creation (cs_…). SECRET — server
   *  only, never in a browser. Sent as x-chatbot-client-secret on public
   *  calls; a verified secret satisfies the domain allowlist server-to-server. */
  clientSecret?: string;
  /** WebCraft licence key for internal calls. SECRET — server only. */
  licenceKey?: string;
  /** Shared secret for portal SSO tokens. SECRET — must equal PORTAL_SSO_SECRET on the chatbot. */
  portalSsoSecret?: string;
  timeoutMs?: number;
  /** Override internal endpoint paths if a deployment mounts them differently. */
  paths?: Partial<{ provision: string; licenceSync: string; licenceStatus: string; report: string }>;
}

const trim = (s: string) => s.replace(/\/+$/, "");

/** Read config from env: CHATBOT_BASE_URL (backend origin; or
 *  CHATBOT_API_URL / NEXT_PUBLIC_CHATBOT_API_URL ending /api),
 *  CHATBOT_FRONTEND_URL / FRONTEND_URL (portal origin, for SSO),
 *  CHATBOT_CLIENT_KEY / NEXT_PUBLIC_CHATBOT_KEY (public clientID),
 *  CHATBOT_CLIENT_SECRET (per-client secret, server only),
 *  WEBCRAFT_LICENSE_KEY, PORTAL_SSO_SECRET. */
export function chatbotConfigFromEnv(env: Record<string, string | undefined> = process.env): ChatbotConfig {
  const api = env.CHATBOT_API_URL || env.NEXT_PUBLIC_CHATBOT_API_URL || "";
  const baseUrl = trim((env.CHATBOT_BASE_URL || api || "http://localhost:5400").replace(/\/api$/, ""));
  const frontendUrl = trim(env.CHATBOT_FRONTEND_URL || env.FRONTEND_URL || "");
  return {
    baseUrl,
    frontendUrl: frontendUrl || undefined,
    clientKey: env.CHATBOT_CLIENT_KEY || env.NEXT_PUBLIC_CHATBOT_KEY || "",
    clientSecret: env.CHATBOT_CLIENT_SECRET || undefined,
    licenceKey: env.WEBCRAFT_LICENSE_KEY || undefined,
    portalSsoSecret: env.PORTAL_SSO_SECRET || undefined,
  };
}

/** The canonical one-line website install snippet (same generator contract
 *  as the portal/Owner Console): data-chatbot-key + data-api-url, async.
 *  Optional data-language="bn|en" / data-show="false" guards. */
export function embedSnippet(config: Pick<ChatbotConfig, "baseUrl" | "clientKey">, opts: { language?: "bn" | "en"; show?: boolean } = {}): string {
  const base = trim(config.baseUrl).replace(/\/api$/, "");
  const attr = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const extra = `${opts.language ? ` data-language="${opts.language}"` : ""}${opts.show === false ? ` data-show="false"` : ""}`;
  return `<script src="${attr(base)}/embed/widget.js" data-chatbot-key="${attr(config.clientKey)}" data-api-url="${attr(base)}/api"${extra} async></script>`;
}
export const installSnippet = embedSnippet;

export function assertChatbotConfig(c: ChatbotConfig, need: Array<keyof ChatbotConfig> = ["baseUrl", "clientKey"]): void {
  for (const k of need) if (!c[k]) throw new Error(`chatbot config missing: ${String(k)}`);
}

/* ── HTTP client ── */
export class ChatbotApiError extends Error {
  constructor(public status: number, message: string, public body?: unknown) { super(message); }
}

export interface ChatbotClient {
  health(): Promise<unknown>;
  publicConfig(lang?: string): Promise<unknown>;
  sendMessage(input: { message: string; sessionId?: string; shopJwt?: string; language?: string }): Promise<unknown>;
  /** Earlier messages of one session (widget history restore). */
  history(sessionId: string, limit?: number): Promise<unknown>;
  /** WebCraft → chatbot: create/ensure a client (idempotent). Needs licenceKey. */
  provisionClient(input: Record<string, unknown>): Promise<unknown>;
  /** WebCraft → chatbot: push the full flat licence state. Needs licenceKey. */
  pushLicence(licence: Record<string, unknown>): Promise<unknown>;
  /** WebCraft → chatbot: drift check for one client. Needs licenceKey. */
  licenceStatus(clientKey?: string): Promise<unknown>;
  /** WebCraft → chatbot: usage/health/leads/conversations/channels report. Needs licenceKey. */
  report(clientKey?: string): Promise<unknown>;
}

export function createChatbotClient(config: ChatbotConfig): ChatbotClient {
  const base = trim(config.baseUrl);
  const paths = {
    provision: "/api/internal/provision",
    licenceSync: "/api/internal/license-sync",
    licenceStatus: "/api/internal/license-status",
    report: "/api/internal/report", // GET {report}/:clientKey
    ...(config.paths || {}),
  };
  async function call(path: string, init: { method?: string; body?: unknown; internal?: boolean; headers?: Record<string, string> } = {}): Promise<unknown> {
    const headers: Record<string, string> = { "content-type": "application/json", ...(init.headers || {}) };
    if (config.clientKey) headers["x-chatbot-client-key"] = config.clientKey;
    // Per-client secret on public (non-internal) calls only.
    if (config.clientSecret && !init.internal) headers["x-chatbot-client-secret"] = config.clientSecret;
    if (init.internal) {
      if (!config.licenceKey) throw new Error("licenceKey is required for internal WebCraft calls (WEBCRAFT_LICENSE_KEY)");
      headers.authorization = `Bearer ${config.licenceKey}`;
    }
    const res = await fetch(base + path, {
      method: init.method || "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(config.timeoutMs ?? 15000),
    });
    const text = await res.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { message: text }; }
    if (!res.ok) {
      const msg = (data as { message?: string } | null)?.message || `chatbot API HTTP ${res.status}`;
      throw new ChatbotApiError(res.status, msg, data);
    }
    return (data as { data?: unknown } | null)?.data ?? data;
  }
  return {
    health: () => call("/api/health"),
    publicConfig: (lang) => call(`/api/license/public-config?clientKey=${encodeURIComponent(config.clientKey)}${lang ? `&lang=${encodeURIComponent(lang)}` : ""}`),
    history: (sessionId, limit) => call(`/api/chat/history?sessionId=${encodeURIComponent(sessionId)}${limit ? `&limit=${Math.floor(limit)}` : ""}`),
    sendMessage: (input) => call("/api/chat/message", {
      method: "POST",
      body: { message: input.message, sessionId: input.sessionId, language: input.language },
      headers: input.shopJwt ? { "x-shop-jwt": input.shopJwt } : undefined,
    }),
    provisionClient: (input) => call(paths.provision, { method: "POST", internal: true, body: { clientKey: config.clientKey, ...input } }),
    pushLicence: (licence) => call(paths.licenceSync, { method: "POST", internal: true, body: { clientKey: config.clientKey, ...licence } }),
    licenceStatus: (clientKey = config.clientKey) => call(`${paths.licenceStatus}?clientKey=${encodeURIComponent(clientKey)}`, { internal: true }),
    report: (clientKey = config.clientKey) => call(`${paths.report}/${encodeURIComponent(clientKey)}`, { internal: true }),
  };
}

/* ── AI tool definitions (OpenAI-compatible function calling shape) ── */
export const chatbotTools = [
  {
    type: "function",
    function: {
      name: "ask_chatbot",
      description: "Ask the shop's WebCraft chatbot a customer question. It answers from live shop data and the client's knowledge base; it never invents prices or stock.",
      parameters: {
        type: "object",
        properties: {
          message: { type: "string", description: "The customer's question, in their language." },
          sessionId: { type: "string", description: "Conversation session id to keep context, if known." },
        },
        required: ["message"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "chatbot_health",
      description: "Check whether the chatbot service and its database are up.",
      parameters: { type: "object", properties: {} },
    },
  },
] as const;

export async function executeChatbotTool(client: ChatbotClient, name: string, args: Record<string, unknown>): Promise<unknown> {
  if (name === "ask_chatbot") return client.sendMessage({ message: String(args.message || ""), sessionId: args.sessionId ? String(args.sessionId) : undefined });
  if (name === "chatbot_health") return client.health();
  throw new Error(`unknown chatbot tool: ${name}`);
}

/* ── portal SSO (HMAC-SHA256 signed token) ──
   Wire format (must match the chatbot service exactly):
     base64url(JSON payload) + "." + base64url(HMAC-SHA256(secret, payloadPart))
   Payload: { clientKey, email, role, name?, nonce, exp } — exp in seconds,
   max 15 minutes ahead; nonce is single-use (replay guard on the server).
   The host app signs a token for its already-logged-in owner and redirects
   to `<chatbot-frontend>/portal?sso=<token>` (frontend origin — the portal
   is not served by the backend API). The frontend exchanges it once via
   POST /api/portal/sso {token} and strips it from the URL; the token is
   single-use and short-lived. Never put the secret in a browser. */
const b64url = (input: Buffer | string) => Buffer.from(input).toString("base64url");

export interface PortalSsoClaims {
  clientKey: string;
  email: string;
  role?: "owner" | "staff" | "viewer";
  name?: string;
  /** Seconds until expiry. Default 300, server maximum 900. */
  expiresInSec?: number;
}

export function createPortalSsoToken(secret: string, claims: PortalSsoClaims): string {
  if (!secret) throw new Error("PORTAL_SSO_SECRET is required to sign portal SSO tokens");
  const payload = {
    clientKey: claims.clientKey, email: claims.email,
    role: claims.role || "owner", name: claims.name,
    nonce: randomUUID(),
    exp: Math.floor(Date.now() / 1000) + Math.min(claims.expiresInSec ?? 300, 900),
  };
  const body = b64url(JSON.stringify(payload));
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function portalSsoUrl(config: ChatbotConfig, claims: PortalSsoClaims): string {
  if (!config.portalSsoSecret) throw new Error("portalSsoSecret is required (PORTAL_SSO_SECRET)");
  // Phase 7 fix: the portal lives on the FRONTEND origin. The old SDK built
  // this on baseUrl (the backend API), which only bounced via a redirect
  // when FRONTEND_URL happened to be set on the backend. Fail loudly here
  // instead of sending owners to the wrong host.
  const frontend = trim(config.frontendUrl || "");
  if (!frontend) throw new Error("frontendUrl is required for portal SSO (CHATBOT_FRONTEND_URL / FRONTEND_URL) — the portal is on the chatbot frontend, not the backend baseUrl");
  const token = createPortalSsoToken(config.portalSsoSecret, claims);
  return `${frontend}/portal?sso=${encodeURIComponent(token)}`;
}

/** Verify a portal SSO token (for hosts that also accept tokens). Throws on any problem. */
export function verifyPortalSsoToken(secret: string, token: string): Record<string, unknown> {
  const [body, sig] = token.split(".");
  if (!body || !sig) throw new Error("malformed SSO token");
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected)))
    throw new Error("bad SSO signature");
  const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
  if (typeof claims.exp === "number" && claims.exp < Math.floor(Date.now() / 1000)) throw new Error("SSO token expired");
  return claims;
}
