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
    paths?: Partial<{
        provision: string;
        licenceSync: string;
        licenceStatus: string;
        report: string;
    }>;
}
/** Read config from env: CHATBOT_BASE_URL (backend origin; or
 *  CHATBOT_API_URL / NEXT_PUBLIC_CHATBOT_API_URL ending /api),
 *  CHATBOT_FRONTEND_URL / FRONTEND_URL (portal origin, for SSO),
 *  CHATBOT_CLIENT_KEY / NEXT_PUBLIC_CHATBOT_KEY (public clientID),
 *  CHATBOT_CLIENT_SECRET (per-client secret, server only),
 *  WEBCRAFT_LICENSE_KEY, PORTAL_SSO_SECRET. */
export declare function chatbotConfigFromEnv(env?: Record<string, string | undefined>): ChatbotConfig;
/** The canonical one-line website install snippet (same generator contract
 *  as the portal/Owner Console): data-chatbot-key + data-api-url, async.
 *  Optional data-language="bn|en" / data-show="false" guards. */
export declare function embedSnippet(config: Pick<ChatbotConfig, "baseUrl" | "clientKey">, opts?: {
    language?: "bn" | "en";
    show?: boolean;
}): string;
export declare const installSnippet: typeof embedSnippet;
export declare function assertChatbotConfig(c: ChatbotConfig, need?: Array<keyof ChatbotConfig>): void;
export declare class ChatbotApiError extends Error {
    status: number;
    body?: unknown | undefined;
    constructor(status: number, message: string, body?: unknown | undefined);
}
export interface ChatbotClient {
    health(): Promise<unknown>;
    publicConfig(lang?: string): Promise<unknown>;
    sendMessage(input: {
        message: string;
        sessionId?: string;
        shopJwt?: string;
        language?: string;
    }): Promise<unknown>;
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
export declare function createChatbotClient(config: ChatbotConfig): ChatbotClient;
export declare const chatbotTools: readonly [{
    readonly type: "function";
    readonly function: {
        readonly name: "ask_chatbot";
        readonly description: "Ask the shop's WebCraft chatbot a customer question. It answers from live shop data and the client's knowledge base; it never invents prices or stock.";
        readonly parameters: {
            readonly type: "object";
            readonly properties: {
                readonly message: {
                    readonly type: "string";
                    readonly description: "The customer's question, in their language.";
                };
                readonly sessionId: {
                    readonly type: "string";
                    readonly description: "Conversation session id to keep context, if known.";
                };
            };
            readonly required: readonly ["message"];
        };
    };
}, {
    readonly type: "function";
    readonly function: {
        readonly name: "chatbot_health";
        readonly description: "Check whether the chatbot service and its database are up.";
        readonly parameters: {
            readonly type: "object";
            readonly properties: {};
        };
    };
}];
export declare function executeChatbotTool(client: ChatbotClient, name: string, args: Record<string, unknown>): Promise<unknown>;
export interface PortalSsoClaims {
    clientKey: string;
    email: string;
    role?: "owner" | "staff" | "viewer";
    name?: string;
    /** Seconds until expiry. Default 300, server maximum 900. */
    expiresInSec?: number;
}
export declare function createPortalSsoToken(secret: string, claims: PortalSsoClaims): string;
export declare function portalSsoUrl(config: ChatbotConfig, claims: PortalSsoClaims): string;
/** Verify a portal SSO token (for hosts that also accept tokens). Throws on any problem. */
export declare function verifyPortalSsoToken(secret: string, token: string): Record<string, unknown>;
