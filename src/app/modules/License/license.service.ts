import { prisma } from "../../../shared/prisma";
import { config } from "../../../config";
import { EffectiveLicense, FeatureMap, POLICY_DEFAULTS, bookkeepingOf, isFeatureOn, messageCapOf, resolveEffective } from "./license.effective";
/**
 * WebCraft-style license gating, mirrored from the shop (store backend modules/License):
 * the source of truth is WebCraft's PUSH (POST /internal/license-sync → license.sync.ts), stored per client in
 * client_configs (features = flat map, licenseStatus, validUntil, config.license bookkeeping). The decision logic lives in
 * license.effective.ts (pure, unit-tested) and has the store's exact semantics: PAST_DUE grace, SUSPENDED / EXPIRED / past
 * validUntil lock, never-synced lock, a feature is on only when its key is present and === true.
 *
 * V5.4: rows are cached for 30 s (like the store) so licence checks never add a DB hit to every chat message, and a sync /
 * console edit clears the cache instantly. The single-store .env path (LICENSE_MODE / LICENSE_FEATURES) is unchanged.
 */
const warnedAbsent = new Set<string>();
export const warnAbsentKey = (clientKey: string, feature: string): void => { const k = `${clientKey}:${feature}`; if (warnedAbsent.has(k)) return; warnedAbsent.add(k); console.warn(`[licence] "${feature}" is not in the synced license for client ${clientKey} — typo, or re-push from WebCraft`); };
export interface LicenseDecision { enabled: boolean; reason: string; status: string; }
export const licenseFixFor = (reason: string): string => {
  const r = (reason || "").toLowerCase();
  if (r.includes("unsynced") || r.includes("waiting for webcraft"))
    return "This client is managed by WebCraft and has not received its first licence push yet. Push it from WebCraft (POST /internal/license-sync with this client's key) or, in the developer console, switch the client to manual licence management.";
  if (r.includes("not in license_features") || r.includes("feature not granted"))
    return "Add \"chatbot\" to LICENSE_FEATURES in .env (with LICENSE_MODE=enforce), or grant the chatbot feature to this client — in WebCraft (then push), or in the developer console for manually managed clients. See shop-patch/LICENSE-GATING.";
  if (r.includes("expired"))
    return "The licence has expired — renew it in WebCraft (the new valid-until date arrives by push), or extend it in the developer console for manually managed clients.";
  if (r.includes("suspended") || r.includes("cancelled") || r.includes("status"))
    return "The licence status blocks the chatbot. Fix the status in WebCraft (it is pushed automatically), or in the developer console for manually managed clients.";
  if (r.includes("unknown client key"))
    return "The client key sent by the widget does not match any client — use the same value as NEXT_PUBLIC_CHATBOT_KEY in the shop frontend, or create the client in the developer console.";
  return "Check the licence configuration in .env (LICENSE_MODE, LICENSE_STATUS, LICENSE_FEATURES) or the client's row in the developer console. See shop-patch/LICENSE-GATING.";
};
const envFeatures = (): string[] => (process.env.LICENSE_FEATURES || "").split(",").map(s => s.trim()).filter(Boolean);
const envDecisionFor = (feature: string): LicenseDecision => {
  const mode = (process.env.LICENSE_MODE || "open").toLowerCase();
  if (mode !== "enforce") return { enabled: true, reason: "LICENSE_MODE=open (local/test)", status: process.env.LICENSE_STATUS || "ACTIVE" };
  const status = (process.env.LICENSE_STATUS || "").toUpperCase();
  const until = process.env.LICENSE_VALID_UNTIL ? new Date(process.env.LICENSE_VALID_UNTIL) : null;
  if (!["ACTIVE", "TRIAL", "PAST_DUE"].includes(status)) return { enabled: false, reason: `license status ${status || "missing"}`, status };
  if (until && until.getTime() < Date.now()) return { enabled: false, reason: "license expired", status };
  if (!envFeatures().includes(feature)) return { enabled: false, reason: `"${feature}" not in LICENSE_FEATURES`, status };
  return { enabled: true, reason: "licensed via env", status };
};

/* ── 30 s row cache (a sync clears it at once) ─────────────────────────────────────────────────── */
const TTL_MS = Math.max(0, Number(process.env.LICENSE_CACHE_TTL_MS ?? 30_000) || 0);
const rows = new Map<string, { at: number; row: any | null }>();
export const invalidateLicenseCache = (clientKey?: string): void => { if (clientKey) rows.delete(clientKey); else rows.clear(); };
async function rowFor(clientKey: string): Promise<{ row: any | null; ok: boolean }> {
  const hit = rows.get(clientKey);
  if (hit && TTL_MS && Date.now() - hit.at < TTL_MS) return { row: hit.row, ok: true };
  try {
    const row = await prisma.clientConfig.findUnique({ where: { clientKey } });
    rows.set(clientKey, { at: Date.now(), row: row ?? null });
    return { row: row ?? null, ok: true };
  } catch { return { row: null, ok: false };  /* DB down / not migrated: not cached, caller falls back to .env */ }
}
const envEffective = (): EffectiveLicense => {
  const open = (process.env.LICENSE_MODE || "open").toLowerCase() !== "enforce";
  const d = envDecisionFor("chatbot");
  const features = Object.fromEntries(envFeatures().map(f => [f, true])) as FeatureMap;
  return { mode: open ? "OPEN" : d.enabled ? "LICENSED" : "LOCKED", reason: open || d.enabled ? null : /expired/.test(d.reason) ? "EXPIRED" : "SUSPENDED", status: process.env.LICENSE_STATUS || "ACTIVE",
    validUntil: process.env.LICENSE_VALID_UNTIL || null, features, managedBy: "env", planType: null, tier: null, lastSyncedAt: null, lastSyncSource: null, syncError: null, policy: { ...POLICY_DEFAULTS } };
};
/** The client's effective licence (row → store-parity rules; no row → the single-store .env client, else unknown). */
async function getEffective(clientKey: string): Promise<EffectiveLicense | null> {
  const { row, ok } = await rowFor(clientKey);
  if (row) return resolveEffective(row);
  if (!ok || (config.clientKey && clientKey === config.clientKey)) return config.clientKey && clientKey === config.clientKey ? envEffective() : null;
  return null;
}
async function decisionFor(clientKey: string, feature: string): Promise<LicenseDecision> {
  // A client_configs row for THIS key wins — that is what lets one deployment serve many stores.
  const { row, ok } = await rowFor(clientKey);
  if (row) {
    // V6 W-04: break-glass emergency pause — blocks every feature until it
    // auto-expires (max 24h) or is resumed. Licence data itself untouched.
    if (row.breakGlassUntil && new Date(row.breakGlassUntil).getTime() > Date.now())
      return { enabled: false, reason: `break-glass pause until ${new Date(row.breakGlassUntil).toISOString()}`, status: String(row.licenseStatus || "PAUSED") };
    const eff = resolveEffective(row);
    const status = eff.status || "";
    if (eff.policy.maintenanceMode) return { enabled: false, reason: "maintenance mode", status };
    if (eff.mode === "LOCKED" && eff.policy.lockBehaviour === "NOTICE_ONLY") return { enabled: true, reason: "licensed (notice-only lock)", status };
    if (eff.mode === "LOCKED") {
      const reason = eff.reason === "UNSYNCED" ? "client license unsynced (waiting for WebCraft's first sync)"
        : eff.reason === "EXPIRED" && !/^EXPIRED$/.test(status) ? "client license expired" : `client license status ${eff.reason === "CANCELLED" ? "CANCELLED" : status || eff.reason}`;
      return { enabled: false, reason, status: status || "LOCKED" };
    }
    if (!(feature in eff.features)) warnAbsentKey(clientKey, feature);
    const granted = isFeatureOn(eff, feature);
    return { enabled: granted, reason: granted ? "licensed via client config" : `"${feature}" feature not granted for this client`, status };
  }
  if (!ok) { /* DB not migrated yet — fall through to the env decision */ }
  if (config.clientKey && clientKey !== config.clientKey) return { enabled: false, reason: "unknown client key", status: "UNKNOWN_CLIENT" };
  return envDecisionFor(feature);
}
export interface ResolvedClient { clientKey: string; shopName?: string; shopApiBaseUrl?: string; features: Record<string, unknown>; licenseStatus: string; validUntil?: string }
async function resolveClient(clientKey: string): Promise<ResolvedClient | null> {
  const { row } = await rowFor(clientKey);
  if (row) return { clientKey: row.clientKey, shopName: row.shopName || undefined, shopApiBaseUrl: row.shopApiBaseUrl || undefined,
    features: (row.features ?? {}) as Record<string, unknown>, licenseStatus: String(row.licenseStatus || ""), validUntil: row.validUntil ? new Date(row.validUntil).toISOString() : undefined };
  if (config.clientKey && clientKey === config.clientKey)
    return { clientKey, features: Object.fromEntries(envFeatures().map(f => [f, true])), licenseStatus: process.env.LICENSE_STATUS || "ACTIVE" };
  return null;
}
export const LicenseService = {
  async isChatbotEnabled(clientKey: string): Promise<LicenseDecision> { return decisionFor(clientKey, "chatbot"); },
  /** Sub-features, e.g. isFeatureEnabled(key, "chatbotImageSearch" | "chatbotReturns" | "chatbotStockAlerts") — a key WebCraft never pushed is OFF. */
  async isFeatureEnabled(clientKey: string, feature: string): Promise<LicenseDecision> { return decisionFor(clientKey, feature); },
  resolveClient,
  getEffective,
  /** Monthly message cap for this client; null = unlimited. */
  async getMessageCap(clientKey: string): Promise<number | null> { const e = await getEffective(clientKey); return e ? messageCapOf(e) : null; },
  /** V3 multi-store: the shop API base URL for this client, if its row sets one. */
  async getClientShopBaseUrl(clientKey: string): Promise<string | undefined> { return (await resolveClient(clientKey))?.shopApiBaseUrl; },
  bookkeepingOf,
};
