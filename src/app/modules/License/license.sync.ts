/**
 * V5.4 — WebCraft → chatbot LICENCE PUSH, one call per client. Mirrors the store's POST /internal/license-sync:
 *   Authorization: Bearer <WEBCRAFT_LICENSE_KEY>      (raw key also accepted; constant-time compare; 503 until the key is configured)
 *   body: { clientKey, status, planType?, tier?, validUntil?, ...flat feature flags }   (boolean | number | string | null values)
 *   200  { synced: true, syncedAt, created }          (top-level, exactly like the store — WebCraft reads these fields)
 * One chatbot serves many shops, so the body names the client (`clientKey`, or header x-chatbot-client-key, or /license-sync/:clientKey).
 * A client WebCraft pushes becomes WebCraft-MANAGED: its status / validUntil / features are replaced wholesale by each push.
 * An unknown clientKey is created on the spot unless WEBCRAFT_AUTO_PROVISION=false.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { NextFunction, Request, Response, Router } from "express";
import { prisma } from "../../../shared/prisma";
import { invalidateLicenseCache, LicenseService } from "./license.service";
import { invalidateClientOverrides } from "../Settings/client.overrides";
import { LicenseSyncError, ParsedSync, bookkeepingOf, parseSyncBody } from "./license.effective";

const safeEq = (a: string, b: string): boolean => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
export const hashLicenceKey = (key: string): string => createHash("sha256").update(String(key || "")).digest("hex");
/** V5.5: per-client licence key (stored only as SHA-256 hash in config.license.webcraftKeyHash,
 *  set via developer/admin client upsert field `webcraftLicenceKey`) wins for that client;
 *  otherwise the shared WEBCRAFT_LICENSE_KEY env key applies (multi-client deployments). */
export const verifyWebcraftKey = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const provided = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "").trim();
  const clientKey = String(req.params.clientKey || req.header("x-chatbot-client-key") || req.query.clientKey || (req.body as any)?.clientKey || "");
  if (clientKey && provided) {
    try {
      const row: any = await prisma.clientConfig.findUnique({ where: { clientKey } });
      const hash = row?.config?.license?.webcraftKeyHash;
      if (hash) { if (safeEq(hashLicenceKey(provided), String(hash))) { next(); return; } res.status(401).json({ synced: false, message: "Invalid license key" }); return; }
    } catch { /* fall through to shared key */ }
  }
  const expected = process.env.WEBCRAFT_LICENSE_KEY || "";
  if (!expected) { res.status(503).json({ synced: false, message: "WEBCRAFT_LICENSE_KEY is not configured on this chatbot instance." }); return; }
  if (!provided || !safeEq(provided, expected)) { res.status(401).json({ synced: false, message: "Invalid license key" }); return; }
  next();
};
const autoProvision = (): boolean => String(process.env.WEBCRAFT_AUTO_PROVISION ?? "true").toLowerCase() !== "false";
const KEY_RE = /^[A-Za-z0-9_\-]{8,120}$/;
const clientKeyOf = (req: Request, p: ParsedSync): string => p.clientKey || String(req.params.clientKey || "") || String(req.header("x-chatbot-client-key") || "");

export async function applyLicenseSync(clientKey: string, p: ParsedSync, source: "PUSH" | "MANUAL" = "PUSH"): Promise<{ created: boolean; syncedAt: string }> {
  if (!KEY_RE.test(clientKey)) throw new LicenseSyncError(400, "clientKey is missing or malformed (8–120 letters, digits, - or _).");
  const row = await prisma.clientConfig.findUnique({ where: { clientKey } });
  if (!row && !autoProvision()) throw new LicenseSyncError(404, "Unknown client. Create it in the developer console first (WEBCRAFT_AUTO_PROVISION=false).");
  const syncedAt = new Date().toISOString();
  const prev = (row?.config && typeof row.config === "object" ? row.config : {}) as Record<string, any>;
  const license = { ...bookkeepingOf(row), managedBy: "webcraft", lastSyncedAt: syncedAt, lastSyncSource: source, planType: p.planType, tier: p.tier, policy: p.policy, syncError: null, syncErrorAt: null };
  const data: Record<string, any> = { licenseStatus: p.status, validUntil: p.validUntil, features: p.features, config: { ...prev, active: prev.active !== false, license } };
  if (p.shopName) data.shopName = p.shopName;
  if (p.shopApiBaseUrl) data.shopApiBaseUrl = p.shopApiBaseUrl.replace(/\/+$/, "");
  if (row) await prisma.clientConfig.update({ where: { clientKey }, data });
  else await prisma.clientConfig.create({ data: { clientKey, shopName: p.shopName || clientKey, shopApiBaseUrl: data.shopApiBaseUrl ?? null, features: p.features, licenseStatus: p.status, validUntil: p.validUntil, config: data.config } });
  invalidateLicenseCache(clientKey); invalidateClientOverrides(clientKey);   // take effect instantly, not after the 30 s cache
  return { created: !row, syncedAt };
}
/** Remember a rejected push on the client (so the console can show WHY the last sync failed). Best-effort. */
async function noteSyncError(clientKey: string, message: string): Promise<void> {
  try {
    const row = await prisma.clientConfig.findUnique({ where: { clientKey } }); if (!row) return;
    const prev = (row.config && typeof row.config === "object" ? row.config : {}) as Record<string, any>;
    await prisma.clientConfig.update({ where: { clientKey }, data: { config: { ...prev, license: { ...bookkeepingOf(row), syncError: message.slice(0, 300), syncErrorAt: new Date().toISOString() } } } });
    invalidateLicenseCache(clientKey);
  } catch { /* best-effort */ }
}
export const LicenseSyncController = {
  push: async (req: Request, res: Response) => {
    let clientKey = String(req.params.clientKey || req.header("x-chatbot-client-key") || (req.body as any)?.clientKey || "");
    try {
      const parsed = parseSyncBody(req.body); clientKey = clientKeyOf(req, parsed);
      const out = await applyLicenseSync(clientKey, parsed, "PUSH");
      res.json({ synced: true, syncedAt: out.syncedAt, created: out.created });
    } catch (e) {
      if (e instanceof LicenseSyncError) { if (clientKey) void noteSyncError(clientKey, e.message); res.status(e.status).json({ synced: false, message: e.message }); return; }
      console.error("[license-sync] error:", (e as Error)?.stack || e); res.status(500).json({ synced: false, message: "Could not apply the licence. Please try again; the error has been logged." });
    }
  },
  /** WebCraft can read back what the chatbot currently holds for a client (reconciliation). */
  read: async (req: Request, res: Response) => {
    const eff = await LicenseService.getEffective(String(req.params.clientKey || ""));
    if (!eff) { res.status(404).json({ success: false, message: "Unknown client." }); return; }
    res.json({ success: true, data: eff });
  },
};
/** GET /api/internal/license-status — WebCraft drift check. Multi-client resolution:
 *  header `x-chatbot-client-key`, or `?clientKey=`, or path `/license-status/:clientKey`.
 *  Without a clientKey it reports the env/default client (config.clientKey) if set. */
export const licenseStatusHandler = async (req: Request, res: Response): Promise<void> => {
  const { config } = await import("../../../config");
  const clientKey = String(req.params.clientKey || req.header("x-chatbot-client-key") || req.query.clientKey || config.clientKey || "");
  if (!clientKey) { res.status(400).json({ success: false, message: "clientKey is required (header x-chatbot-client-key, ?clientKey=, or /license-status/:clientKey) — this chatbot serves many clients." }); return; }
  const eff = await LicenseService.getEffective(clientKey);
  if (!eff) { res.status(404).json({ success: false, message: "Unknown client." }); return; }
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
