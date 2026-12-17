import { Request, Response } from "express";
import { SETTINGS_CATALOG, FEATURE_CATALOG, PLANS, LICENSE_STATUSES, webcraftImportJson } from "./dev.catalog";
import { checkCredentials, developerEnabled, developerTokenOf, isDeveloperRequest, loginLockedFor, noteLoginFailure, noteLoginSuccess, signDeveloperToken, verifyDeveloperToken } from "./dev.auth";
import { DevError, DevService, embedSnippets } from "./dev.service";
import { clearBreakGlassPause, setBreakGlassPause } from "../Platform/platform.service";
import { bootstrapOwnerFromEnv } from "../Platform/platform.v7";
import { audit } from "../Platform/platform.audit";

const baseUrlOf = (req: Request): string => (process.env.PUBLIC_BASE_URL || `${String(req.header("x-forwarded-proto") || req.protocol).split(",")[0]}://${req.get("host")}`).replace(/\/+$/, "");
const wrap = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
  try { await fn(req, res); }
  catch (e) { const s = e instanceof DevError ? e.status : typeof (e as any)?.status === "number" ? (e as any).status : 500; if (s >= 500) console.error("[dev] error:", (e as Error)?.stack || e); res.status(s).json({ success: false, message: s >= 500 ? "Something went wrong on the server. Please try again; the error has been logged." : (e as Error).message }); }
};
export const requireDeveloper = (req: Request, res: Response, next: () => void) => {
  if (!developerEnabled()) { res.status(503).json({ success: false, message: "Developer login is not configured. Set DEV_USERNAME and DEV_PASSWORD_HASH in .env." }); return; }
  if (!isDeveloperRequest(req)) { res.status(401).json({ success: false, message: "Developer sign-in required." }); return; }
  next();
};
export const DevController = {
  login: wrap(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!developerEnabled()) { res.status(503).json({ success: false, message: "Developer login is not configured on this server. Set DEV_USERNAME and DEV_PASSWORD_HASH in .env (see README.md)." }); return; }
    const ip = String(req.header("x-forwarded-for") || req.ip || "").split(",")[0].trim() || "unknown";
    const locked = loginLockedFor(ip);
    if (locked) { res.status(429).json({ success: false, message: `Too many attempts. Try again in ${Math.ceil(locked / 60)} minute(s).` }); return; }
    const b = (req.body || {}) as any;
    if (!checkCredentials(String(b.username || ""), String(b.password || ""))) { noteLoginFailure(ip); res.status(401).json({ success: false, message: "Wrong username or password." }); return; }
    noteLoginSuccess(ip);
    const { token, expiresAt } = signDeveloperToken();
    // V7: best-effort OwnerUser bootstrap + owner audit; env login above
    // is the master and succeeds regardless of the DB write.
    const owner = await bootstrapOwnerFromEnv();
    void audit({ actorType: "owner", actorId: owner?.id || null, action: "owner.login", entity: "ownerUser", entityId: owner?.id || null, ip });
    res.json({ success: true, data: { token, expiresAt, user: { name: String(process.env.DEV_USERNAME || "developer"), id: owner?.id || null, role: "owner" } } });
  }),
  me: wrap(async (req, res) => { const t = verifyDeveloperToken(developerTokenOf(req)); res.json({ success: true, data: { user: { name: t?.sub }, expiresAt: t?.exp } }); }),
  catalog: wrap(async (_req, res) => { res.json({ success: true, data: { features: FEATURE_CATALOG, plans: PLANS, statuses: LICENSE_STATUSES, settings: SETTINGS_CATALOG, webcraftImportJson: webcraftImportJson() } }); }),
  listClients: wrap(async (req, res) => { const base = baseUrlOf(req); const data = (await DevService.listClients()).map((c) => ({ ...c, embed: embedSnippets(c.clientKey, base) })); res.json({ success: true, data }); }),
  createClient: wrap(async (req, res) => { const c = await DevService.createClient(req.body || {}); res.status(201).json({ success: true, data: { ...c, embed: embedSnippets(c.clientKey, baseUrlOf(req)) } }); }),
  updateClient: wrap(async (req, res) => { res.json({ success: true, data: await DevService.updateClient(String(req.params.id), req.body || {}) }); }),
  rotateKey: wrap(async (req, res) => { const c = await DevService.rotateKey(String(req.params.id)); res.json({ success: true, data: { ...c, embed: embedSnippets(c.clientKey, baseUrlOf(req)) } }); }),
  deleteClient: wrap(async (req, res) => { await DevService.deleteClient(String(req.params.id)); res.json({ success: true, data: { id: String(req.params.id) } }); }),
  setSettings: wrap(async (req, res) => { res.json({ success: true, data: await DevService.setClientSettings(String(req.params.id), (req.body as any)?.values || {}) }); }),
  system: wrap(async (_req, res) => { res.json({ success: true, data: await DevService.systemStatus() }); }),
  // V6 W-04: emergency break-glass pause (max 24h, auto-expire, audited).
  breakGlassPause: wrap(async (req, res) => {
    const b = (req.body || {}) as any;
    const out = await setBreakGlassPause(String(req.params.id), { hours: b.hours, reason: b.reason, actorType: "developer", req });
    const { row, ...data } = out as any;
    res.json({ success: true, data });
  }),
  breakGlassResume: wrap(async (req, res) => {
    res.json({ success: true, data: await clearBreakGlassPause(String(req.params.id), { actorType: "developer", req }) });
  }),
};
