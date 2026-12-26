/**
 * V5.4 — WebCraft → chatbot LICENCE PUSH, one call per client. Mirrors the store's POST /internal/license-sync:
 *   Authorization: Bearer <licence key>  — embedded: the PARENT product project's licence key
 *   (chatbot is a feature inside it, no separate chatbot key/project); standalone: that
 *   chatbot project's own licence key. Stored hashed per client binding. Admin-only
 *   clients have no licence key and never accept pushes. WEBCRAFT_LICENSE_KEY env is a
 *   deprecated legacy shared fallback only, never mandatory.
 *   body: { clientKey, status, planType?, tier?, validUntil?, ...flat feature flags }   (boolean | number | string | null values)
 *   200  { synced: true, syncedAt, created }          (top-level, exactly like the store — WebCraft reads these fields)
 * One chatbot serves many shops, so the body names the client (`clientKey`, or header x-chatbot-client-key, or /license-sync/:clientKey).
 * Owner-managed split (locked 17 Dec): a push applies ONLY status / billing /
 * expiry / renewal / suspend / policy. Owner fields (features, monthly cap,
 * domain, rate limit, shop identity) are NEVER overwritten — reported back
 * as ignoredFields. For insider (embedded) clients the pushed flat features
 * and parent identity (parentProjectId/Name, projectId/Name, productName)
 * are captured in licence bookkeeping (parentFeatures/parentSource) purely
 * for the parentLicence summary — still never applied to owner fields.
 * Clients are created in the Owner Portal (domain +
 * licence key required); an unknown clientKey is refused unless
 * WEBCRAFT_AUTO_PROVISION=true explicitly re-enables legacy auto-create
 * (pushed features then seed the new row once, there is no owner record).
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { NextFunction, Request, Response, Router } from "express";
import { prisma } from "../../../shared/prisma";
import { invalidateLicenseCache, LicenseService } from "./license.service";
import { invalidateClientOverrides } from "../Settings/client.overrides";
import { LicenseSyncError, ParsedSync, bookkeepingOf, parseSyncBody } from "./license.effective";
import { audit, ipOf } from "../Platform/platform.audit";

const safeEq = (a: string, b: string): boolean => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
export const hashLicenceKey = (key: string): string => createHash("sha256").update(String(key || "")).digest("hex");
export type LicenceCommander = "embedded" | "webcraft-standalone" | "admin-only";
export const commanderOf = (row: any): LicenceCommander => {
  const c = String(row?.licenceCommander || "");
  if (c === "embedded" || c === "admin-only" || c === "webcraft-standalone") return c;
  return row?.config?.license?.managedBy === "manual" && !row?.webcraftProjectId ? "admin-only" : "webcraft-standalone";
};
export const licenceKeySourceOf = (row: any): "parent-project" | "own-project" | "none" | "legacy-shared" => {
  const c = commanderOf(row);
  if (c === "admin-only") return "none";
  if (row?.config?.license?.webcraftKeyHash) return c === "embedded" ? "parent-project" : "own-project";
  return "legacy-shared";
};
/** Auth per commander: embedded = parent project licence key, standalone = own
 *  project licence key, both stored hashed per client (primary). Admin-only =
 *  no key, pushes refused. Shared WEBCRAFT_LICENSE_KEY env = legacy fallback
 *  ONLY for clients with no bound key yet; never mandatory, never overrides
 *  a bound per-client key. */
export const verifyWebcraftKey = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const provided = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "").trim()
    || String(req.header("x-webcraft-licence-key") || req.header("x-webcraft-license-key") || "");
  const clientKey = String(req.params.clientKey || req.header("x-chatbot-client-key") || req.query.clientKey || (req.body as any)?.clientKey || "");
  let row: any = null;
  if (clientKey) { try { row = await prisma.clientConfig.findUnique({ where: { clientKey } }); } catch { /* legacy fallback below */ } }
  if (row && commanderOf(row) === "admin-only") {
    res.status(403).json({ synced: false, success: false, code: "ADMIN_ONLY_CLIENT", message: "Admin-only client — no licence key, licence is managed in the Owner Console. WebCraft pushes are refused." }); return;
  }
  const hash = row?.config?.license?.webcraftKeyHash;
  if (hash) {
    if (provided && safeEq(hashLicenceKey(provided), String(hash))) { next(); return; }
    res.status(401).json({ synced: false, success: false, code: "INVALID_LICENCE_KEY", message: commanderOf(row) === "embedded" ? "Invalid licence key — embedded chatbot uses the parent product project's licence key." : "Invalid licence key — standalone chatbot uses its own WebCraft project licence key." }); return;
  }
  const legacy = process.env.WEBCRAFT_LICENSE_KEY || "";
  if (legacy && provided && safeEq(provided, legacy)) { next(); return; }
  if (!provided) { res.status(401).json({ synced: false, success: false, code: "LICENCE_KEY_REQUIRED", message: "Licence key required: embedded = parent project licence key, standalone = own project licence key. Bind it per client (provision/console); WEBCRAFT_LICENSE_KEY env is only a deprecated legacy fallback." }); return; }
  res.status(401).json({ synced: false, success: false, code: "INVALID_LICENCE_KEY", message: "Invalid licence key for this client." });
};
const autoProvision = (): boolean => String(process.env.WEBCRAFT_AUTO_PROVISION ?? "false").toLowerCase() === "true";
const KEY_RE = /^[A-Za-z0-9_\-]{8,120}$/;
const clientKeyOf = (req: Request, p: ParsedSync): string => p.clientKey || String(req.params.clientKey || "") || String(req.header("x-chatbot-client-key") || "");

export async function applyLicenseSync(clientKey: string, p: ParsedSync, source: "PUSH" | "MANUAL" = "PUSH", req?: Request): Promise<{ created: boolean; syncedAt: string; appliedFields: string[]; ignoredFields: string[] }> {
  if (!KEY_RE.test(clientKey)) throw new LicenseSyncError(400, "clientKey is missing or malformed (8–120 letters, digits, - or _).", "CLIENT_KEY_INVALID");
  const row = await prisma.clientConfig.findUnique({ where: { clientKey } });
  if (!row && !autoProvision()) throw new LicenseSyncError(404, "Unknown client. Create the client in the Owner Portal first (domain + licence key required), then push status/billing for its clientID.", "CLIENT_NOT_FOUND");
  const syncedAt = new Date().toISOString();
  const prev = (row?.config && typeof row.config === "object" ? row.config : {}) as Record<string, any>;
  const prevBk = bookkeepingOf(row);
  // Parent snapshot (insider/embedded only): capture the pushed flat features
  // + parent project identity in bookkeeping for parentLicence reporting.
  // This never applies them to owner features/cap. A push carrying no flat
  // features keeps the previous snapshot (status-only push = no new info);
  // a push carrying any replaces it wholesale (flat payload = full set).
  const isEmbedded = !!row && commanderOf(row) === "embedded";
  const parentSource = isEmbedded && (p.parentSource.projectId || p.parentSource.projectName)
    ? { ...(prevBk.parentSource || {}),
        ...(p.parentSource.projectId ? { projectId: p.parentSource.projectId } : {}),
        ...(p.parentSource.projectName ? { projectName: p.parentSource.projectName } : {}) }
    : prevBk.parentSource;
  // Parent identity keys only apply to insider clients; for outsider/admin
  // they are reported ignored, never stored as a parent source.
  const appliedFields = isEmbedded ? p.appliedFields
    : p.appliedFields.filter((f) => !p.parentSourceFields.includes(f));
  const ignoredFields = isEmbedded ? p.ignoredFields
    : [...new Set([...p.ignoredFields, ...p.parentSourceFields])];
  const license = { ...prevBk, managedBy: "webcraft", licenceKeySource: licenceKeySourceOf(row),
    lastSyncedAt: syncedAt, lastSyncSource: source, planType: p.planType, tier: p.tier, policy: p.policy,
    billing: { ...(prevBk.billing || {}), ...p.billing }, lastIgnoredFields: ignoredFields,
    ...(isEmbedded && Object.keys(p.features).length ? { parentFeatures: { ...p.features } } : {}),
    ...(parentSource ? { parentSource } : {}),
    syncError: null, syncErrorAt: null };
  // Split: existing client -> status/expiry/policy/billing ONLY. Owner
  // features/cap/domain/rate/shop identity are untouched, always.
  const data: Record<string, any> = { licenseStatus: p.status, validUntil: p.validUntil, config: { ...prev, active: prev.active !== false, license } };
  // Seed-once: a provision-created row with no owner record and no features
  // yet takes the pushed feature set as its initial owner set. After that
  // (and always for owner-managed clients) pushes never touch features.
  const seedFeatures = !!row && !prev.ownerManaged && !prevBk.lastSyncedAt
    && Object.keys((row.features && typeof row.features === "object") ? row.features : {}).length === 0
    && Object.keys(p.features).length > 0;
  if (seedFeatures) data.features = p.features;
  let createdRow: any = null;
  if (row) await prisma.clientConfig.update({ where: { clientKey }, data });
  else createdRow = await (prisma.clientConfig as any).create({ data: { clientKey, shopName: p.shopName || clientKey, shopApiBaseUrl: p.shopApiBaseUrl ? p.shopApiBaseUrl.replace(/\/+$/, "") : null, features: p.features, licenseStatus: p.status, validUntil: p.validUntil, licenceCommander: "webcraft-standalone", config: data.config } });
  invalidateLicenseCache(clientKey); invalidateClientOverrides(clientKey);   // take effect instantly, not after the 30 s cache
  void audit({ clientKey, actorType: "webcraft", action: "licence.push", entity: "ClientConfig",
    entityId: String(row?.id || createdRow?.id || ""), ip: req ? ipOf(req) : null,
    metadata: { status: p.status, validUntil: p.validUntil?.toISOString() || null, planType: p.planType, tier: p.tier,
      appliedFields, ignoredFields, created: !row,
      ...(isEmbedded ? { parentChatbotFeature: Object.keys(p.features).length ? p.features.chatbot === true : null,
        parentProjectId: parentSource?.projectId || null } : {}) } });
  return { created: !row, syncedAt, appliedFields, ignoredFields };
}
/** Remember a rejected push on the client (so the console can show WHY the last sync failed). Best-effort. */
async function noteSyncError(clientKey: string, message: string): Promise<void> {
  try {
    const row = await prisma.clientConfig.findUnique({ where: { clientKey } }); if (!row) return;
    const prev = (row.config && typeof row.config === "object" ? row.config : {}) as Record<string, any>;
    await prisma.clientConfig.update({ where: { clientKey }, data: { config: { ...prev, license: { ...bookkeepingOf(row), syncError: message.slice(0, 300), syncErrorAt: new Date().toISOString() } } as any } });
    invalidateLicenseCache(clientKey);
  } catch { /* best-effort */ }
}
export const LicenseSyncController = {
  push: async (req: Request, res: Response) => {
    let clientKey = String(req.params.clientKey || req.header("x-chatbot-client-key") || (req.body as any)?.clientKey || "");
    try {
      const parsed = parseSyncBody(req.body); clientKey = clientKeyOf(req, parsed);
      const out = await applyLicenseSync(clientKey, parsed, "PUSH", req);
      res.json({ synced: true, success: true, syncedAt: out.syncedAt, created: out.created,
        appliedFields: out.appliedFields, ignoredFields: out.ignoredFields,
        ...(out.ignoredFields.length ? { note: "Owner-managed fields (features/cap/domain/rate) are set in the Owner Portal and were not overwritten." } : {}) });
    } catch (e) {
      if (e instanceof LicenseSyncError) { if (clientKey) void noteSyncError(clientKey, e.message); res.status(e.status).json({ synced: false, success: false, code: e.code, message: e.message }); return; }
      console.error("[license-sync] error:", (e as Error)?.stack || e); res.status(500).json({ synced: false, success: false, code: "LICENCE_SYNC_FAILED", message: "Could not apply the licence. Please try again; the error has been logged." });
    }
  },
  /** WebCraft can read back what the chatbot currently holds for a client (reconciliation). */
  read: async (req: Request, res: Response) => {
    const eff = await LicenseService.getEffective(String(req.params.clientKey || ""));
    if (!eff) { res.status(404).json({ success: false, code: "CLIENT_NOT_FOUND", message: "Unknown client." }); return; }
    res.json({ success: true, data: eff });
  },
};
/** GET /api/internal/license-status — WebCraft drift check. Multi-client resolution:
 *  header `x-chatbot-client-key`, or `?clientKey=`, or path `/license-status/:clientKey`.
 *  Without a clientKey it reports the env/default client (config.clientKey) if set. */
export const licenseStatusHandler = async (req: Request, res: Response): Promise<void> => {
  const { config } = await import("../../../config");
  const clientKey = String(req.params.clientKey || req.header("x-chatbot-client-key") || req.query.clientKey || config.clientKey || "");
  if (!clientKey) { res.status(400).json({ success: false, code: "CLIENT_KEY_REQUIRED", message: "clientKey is required (header x-chatbot-client-key, ?clientKey=, or /license-status/:clientKey) — this chatbot serves many clients." }); return; }
  const eff = await LicenseService.getEffective(clientKey);
  if (!eff) { res.status(404).json({ success: false, code: "CLIENT_NOT_FOUND", message: "Unknown client." }); return; }
  res.json({ status: eff.status, planType: eff.planType, tier: eff.tier, validUntil: eff.validUntil, mode: eff.mode, reason: eff.reason,
    ...eff.features, ...eff.policy, lastSyncedAt: eff.lastSyncedAt });
};
const router = Router();
router.post("/license-sync", verifyWebcraftKey, LicenseSyncController.push);
router.post("/license-sync/:clientKey", verifyWebcraftKey, LicenseSyncController.push);
router.get("/license-sync/:clientKey", verifyWebcraftKey, LicenseSyncController.read);
router.get("/license-status", verifyWebcraftKey, licenseStatusHandler);
router.get("/license-status/:clientKey", verifyWebcraftKey, licenseStatusHandler);
export const InternalLicenseRoutes = router;
