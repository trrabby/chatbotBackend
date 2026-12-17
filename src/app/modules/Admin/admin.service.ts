import { createHash } from "node:crypto";
import { prisma } from "../../../shared/prisma";
import { knowledgeCounters } from "../Knowledge/knowledge.service";
export interface Analytics {
  clientKey: string; source: "database" | "fallback";
  sessions: number; messages: number; userMessages: number; assistantMessages: number;
  unansweredQuestions: number; usefulnessCacheEntries: number;
  usefulnessCacheHits: number; usefulnessCacheMisses: number;
  imageSearches: number; generatedAt: string;
}
const zero = (clientKey: string): Analytics => ({
  clientKey, source: "fallback", sessions: 0, messages: 0, userMessages: 0, assistantMessages: 0,
  unansweredQuestions: 0, usefulnessCacheEntries: 0,
  usefulnessCacheHits: knowledgeCounters.cacheHits, usefulnessCacheMisses: knowledgeCounters.cacheMisses,
  imageSearches: 0, generatedAt: new Date().toISOString(),
});
export const AdminService = {
  async logUnanswered(clientKey: string, question: string, intent?: string, sessionId?: string) {
    try { await prisma.unansweredQuestion.create({ data: { clientKey, question, intent, sessionId } }); } catch { /* best-effort */ }
  },
  async listUnanswered(clientKey: string) {
    try { return await prisma.unansweredQuestion.findMany({ where: { clientKey, resolved: false }, orderBy: { createdAt: "desc" }, take: 100 }); }
    catch { return []; }
  },
  /** V2 analytics: counts from the chatbot's OWN tables; graceful fallback like V1 persistence. */
  async getAnalytics(clientKey: string): Promise<Analytics> {
    try {
      const [sessions, messages, userMessages, assistantMessages, unansweredQuestions, usefulnessCacheEntries, imageSearches] = await Promise.all([
        prisma.chatSession.count({ where: { clientKey } }),
        prisma.chatMessage.count({ where: { session: { clientKey } } }),
        prisma.chatMessage.count({ where: { session: { clientKey }, role: "user" } }),
        prisma.chatMessage.count({ where: { session: { clientKey }, role: "assistant" } }),
        prisma.unansweredQuestion.count({ where: { clientKey, resolved: false } }),
        prisma.productUsefulnessCache.count({ where: { clientKey } }),
        prisma.imageSearchLog.count({ where: { clientKey } }),
      ]);
      return { clientKey, source: "database", sessions, messages, userMessages, assistantMessages, unansweredQuestions, usefulnessCacheEntries,
        usefulnessCacheHits: knowledgeCounters.cacheHits, usefulnessCacheMisses: knowledgeCounters.cacheMisses, imageSearches, generatedAt: new Date().toISOString() };
    } catch { return zero(clientKey); }
  },
};

/* ------------------------------------------------------------------ */
/* V3 multi-store client configs (admin). Secrets rule: a client key is
   NEVER returned in an API response — responses carry only a mask and a
   SHA-256 hash placeholder. The plaintext key stays server-side (the
   client_configs.clientKey column the license lookup needs).          */
export interface ClientConfigInput { clientKey: string; shopName?: string; shopApiBaseUrl?: string; features?: Record<string, unknown>; licenseStatus?: string; validUntil?: string; active?: boolean; webcraftLicenceKey?: string }
export interface SanitisedClient { id: string; shopName?: string; shopApiBaseUrl?: string; features: Record<string, unknown>; licenseStatus: string; validUntil?: string; active: boolean; clientKeyMasked: string; clientKeyHash: string;
  webcraftProjectId?: string | null; allowedDomains?: string[]; breakGlassUntil?: string | null; licenceReadOnly?: boolean }
export const hashClientKey = (key: string): string => createHash("sha256").update(String(key || "")).digest("hex");
export function sanitiseClient(row: any): SanitisedClient {
  const key = String(row?.clientKey || "");
  const cfg = (row?.config ?? {}) as Record<string, unknown>;
  return { id: String(row?.id || ""), shopName: row?.shopName || undefined, shopApiBaseUrl: row?.shopApiBaseUrl || undefined,
    features: (row?.features ?? {}) as Record<string, unknown>, licenseStatus: String(row?.licenseStatus || "TRIAL"),
    validUntil: row?.validUntil ? new Date(row.validUntil).toISOString() : undefined,
    active: cfg.active !== false && String(row?.licenseStatus || "").toUpperCase() !== "CANCELLED",
    clientKeyMasked: key ? `••••${key.slice(-4)}` : "", clientKeyHash: key ? hashClientKey(key) : String(cfg.clientKeyHash || ""),
    webcraftProjectId: row?.webcraftProjectId || null,
    allowedDomains: Array.isArray(row?.allowedDomains) ? row.allowedDomains : [],
    breakGlassUntil: row?.breakGlassUntil ? new Date(row.breakGlassUntil).toISOString() : null,
    licenceReadOnly: isWebcraftManaged(row) };
}
/** Pure client-config resolution from a list (unit-tested): find + sanitise. */
export function resolveClientConfigFromList(rows: any[], clientKey: string): SanitisedClient | null {
  const row = (rows || []).find(r => r && r.clientKey === clientKey);
  return row ? sanitiseClient(row) : null;
}
/** Owner-managed split: features/cap/domain/rate belong to the Owner Portal,
 *  status/billing to WebCraft push — the server service key edits neither. */
export const isWebcraftManaged = (row: any): boolean =>
  !!(row && ((row.config as any)?.ownerManaged || (row.config as any)?.license?.managedBy === "webcraft"
    || (row.config as any)?.license?.managedBy === "owner" || row.webcraftProjectId
    || (row.licenceCommander && row.licenceCommander !== "admin-only")));
export class LicenceReadOnlyError extends Error {
  status = 403; code = "LICENCE_READ_ONLY";
  constructor() { super("Features/cap/rate/domain are managed in the Owner Portal and status/billing arrive by WebCraft push — neither is editable with the server service key. Emergency stop: break-glass pause (max 24h, audited)."); }
}
export const clientConfigsMemory: any[] = [];
let clientSeq = 0;
export const ClientAdminService = {
  async listClients(): Promise<SanitisedClient[]> {
    try {
      const rows = await prisma.clientConfig.findMany({ orderBy: { createdAt: "desc" }, take: 200 });
      if (rows.length) return rows.map(sanitiseClient);
    } catch { /* fall through to memory */ }
    return clientConfigsMemory.map(sanitiseClient);
  },
  async upsertClient(input: ClientConfigInput): Promise<SanitisedClient | null> {
    if (!input.clientKey) return null;
    // V6 W-04: licence fields on a WebCraft-managed client are read-only here.
    const touchesLicence = input.features !== undefined || input.licenseStatus !== undefined
      || input.validUntil !== undefined || input.active !== undefined || !!input.webcraftLicenceKey;
    if (touchesLicence) {
      let existing: any = null;
      try { existing = await prisma.clientConfig.findUnique({ where: { clientKey: input.clientKey } }); } catch { /* memory below */ }
      if (!existing) existing = clientConfigsMemory.find(r => r.clientKey === input.clientKey);
      if (isWebcraftManaged(existing)) throw new LicenceReadOnlyError();
    }
    const status = input.active === false ? "CANCELLED" : (input.licenseStatus || "ACTIVE");
    const configJson: Record<string, unknown> = { clientKeyHash: hashClientKey(input.clientKey), active: input.active !== false,
      ...(input.webcraftLicenceKey ? { license: { managedBy: "webcraft", webcraftKeyHash: hashClientKey(input.webcraftLicenceKey) } } : {}) };
    const data = { shopName: input.shopName, shopApiBaseUrl: input.shopApiBaseUrl, features: (input.features || { chatbot: true }) as any,
      licenseStatus: status, validUntil: input.validUntil ? new Date(input.validUntil) : undefined, config: configJson as any };
    try {
      const row = await prisma.clientConfig.upsert({ where: { clientKey: input.clientKey }, create: { clientKey: input.clientKey, ...data }, update: data });
      return sanitiseClient(row);
    } catch {
      const existing = clientConfigsMemory.find(r => r.clientKey === input.clientKey);
      if (existing) Object.assign(existing, data);
      else clientConfigsMemory.push({ id: `mem-client-${++clientSeq}`, clientKey: input.clientKey, createdAt: new Date(), ...data });
      return sanitiseClient(clientConfigsMemory.find(r => r.clientKey === input.clientKey));
    }
  },
};
