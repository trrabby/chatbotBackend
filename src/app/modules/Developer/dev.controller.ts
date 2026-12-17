import { config } from "../../../config";
import { Request, Response } from "express";
import { SETTINGS_CATALOG, FEATURE_CATALOG, PLANS, LICENSE_STATUSES, webcraftImportJson } from "./dev.catalog";
import { diagnoseCredentials, developerEnabled, developerTokenOf, isDeveloperRequest, loginLockedFor, noteLoginFailure, noteLoginSuccess, signDeveloperToken, verifyDeveloperToken, revokeDeveloperToken } from "./dev.auth";
import { DevError, DevService, embedSnippets, installSnippet } from "./dev.service";
import { clearBreakGlassPause, setBreakGlassPause } from "../Platform/platform.service";
import { bootstrapOwnerFromEnv } from "../Platform/platform.v7";
import { audit, listAudit } from "../Platform/platform.audit";

const baseUrlOf = (req: Request): string => (config.backendPublicUrl || `${String(req.header("x-forwarded-proto") || req.protocol).split(",")[0]}://${req.get("host")}`).replace(/\/+$/, "");
const wrap = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
  try { await fn(req, res); }
  catch (e) { const s = e instanceof DevError ? e.status : typeof (e as any)?.status === "number" ? (e as any).status : 500; if (s >= 500) console.error("[dev] error:", (e as Error)?.stack || e); res.status(s).json({ success: false, code: (e as any)?.code || (s >= 500 ? "INTERNAL_ERROR" : "VALIDATION_ERROR"), message: s >= 500 ? "Something went wrong on the server. Please try again; the error has been logged." : (e as Error).message, messageBn: (e as any)?.messageBn }); }
};
export const requireDeveloper = (req: Request, res: Response, next: () => void) => {
  if (!developerEnabled()) { res.status(503).json({ success: false, code: "DEV_LOGIN_NOT_CONFIGURED", message: "Owner Console login is not configured. Set DEV_USERNAME and DEV_PASSWORD_HASH in .env." }); return; }
  if (!isDeveloperRequest(req)) { res.status(401).json({ success: false, code: "OWNER_SIGN_IN_REQUIRED", message: "Owner sign-in required." }); return; }
  next();
};
export const DevController = {
  login: wrap(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!developerEnabled()) { res.status(503).json({ success: false, code: "DEV_LOGIN_NOT_CONFIGURED", message: "Owner Console login is not configured on this server. Set DEV_USERNAME and DEV_PASSWORD_HASH (npm run hash-password) — or DEV_PASSWORD temporarily — in the backend env, then redeploy." }); return; }
    const ip = String(req.header("x-forwarded-for") || req.ip || "").split(",")[0].trim() || "unknown";
    const locked = loginLockedFor(ip);
    if (locked) { res.status(429).json({ success: false, code: "DEV_LOGIN_LOCKED", message: `Too many attempts. Try again in ${Math.ceil(locked / 60)} minute(s).` }); return; }
    const b = (req.body || {}) as any;
    const diag = diagnoseCredentials(String(b.username || ""), String(b.password || ""));
    if (!diag.ok) {
      noteLoginFailure(ip);
      // Owner-safe specifics for the single operator account: say WHICH
      // part failed and, for a mangled hash, exactly how to fix the env.
      const detail = diag.code === "DEV_HASH_FORMAT_INVALID"
        ? { status: 503, message: "DEV_PASSWORD_HASH on the server is not a valid scrypt hash — Dokploy/compose $ interpolation most likely ate the $salt/$hash parts. Fix: regenerate with `npm run hash-password` and paste the colon form scrypt:<salt>:<hash> (no $), or escape every $ as $$ in Dokploy, or set DEV_PASSWORD (plain) temporarily. Then redeploy the backend." }
        : diag.code === "DEV_USERNAME_MISMATCH"
          ? { status: 401, message: `Username did not match. The server is configured with DEV_USERNAME="${diag.configuredUsername}" — sign in with exactly that username (check for a stale env value, then redeploy after any env change).` }
          : { status: 401, message: `Password did not match for username "${diag.configuredUsername}". The hash on the server was generated for a different password, or the env change was not redeployed. Regenerate with \`npm run hash-password\`, update the backend env, redeploy, then sign in.` };
      res.status(detail.status).json({ success: false, code: diag.code, message: detail.message }); return;
    }
    noteLoginSuccess(ip);
    const { token, expiresAt } = signDeveloperToken();
    // V7: best-effort OwnerUser bootstrap + owner audit; env login above
    // is the master and succeeds regardless of the DB write.
    const owner = await bootstrapOwnerFromEnv();
    void audit({ actorType: "owner", actorId: owner?.id || null, action: "owner.login", entity: "ownerUser", entityId: owner?.id || null, ip });
    res.json({ success: true, data: { token, expiresAt, user: { name: String(process.env.DEV_USERNAME || "developer"), id: owner?.id || null, role: "owner" } } });
  }),
  logout: wrap(async (req, res) => {
    const revoked = revokeDeveloperToken(developerTokenOf(req));
    void audit({ actorType: "owner", action: "owner.logout", metadata: { revoked } });
    res.json({ success: true, data: { loggedOut: true, revoked } });
  }),
  me: wrap(async (req, res) => { const t = verifyDeveloperToken(developerTokenOf(req)); res.json({ success: true, data: { user: { name: t?.sub }, expiresAt: t?.exp } }); }),
  catalog: wrap(async (_req, res) => { res.json({ success: true, data: { features: FEATURE_CATALOG, plans: PLANS, statuses: LICENSE_STATUSES, settings: SETTINGS_CATALOG, webcraftImportJson: webcraftImportJson() } }); }),
  listClients: wrap(async (req, res) => { const base = baseUrlOf(req); const data = (await DevService.listClients()).map((c) => ({ ...c, embed: embedSnippets(c.clientKey, base) })); res.json({ success: true, data }); }),
  createClient: wrap(async (req, res) => {
    const c = await DevService.createClient(req.body || {});
    const base = baseUrlOf(req);
    const frontend = (config.frontendUrl || "").replace(/\/+$/, "");
    const inviteUrl = c.invite?.invitePath ? (frontend ? `${frontend}${c.invite.invitePath}` : c.invite.invitePath) : null;
    // clientSecret + invite token are shown ONCE here; views never repeat them.
    res.status(201).json({ success: true, data: { ...c, client: { ...c, installSnippet: installSnippet(c.clientKey, base), inviteUrl },
      installSnippet: installSnippet(c.clientKey, base), inviteUrl, embed: embedSnippets(c.clientKey, base) } });
  }),
  rotateSecret: wrap(async (req, res) => { const c = await DevService.rotateSecret(String(req.params.id)); res.json({ success: true, data: { ...c, installSnippet: installSnippet(c.clientKey, baseUrlOf(req)) } }); }),
  revokeSecret: wrap(async (req, res) => { res.json({ success: true, data: await DevService.revokeSecret(String(req.params.id)) }); }),
  updateClient: wrap(async (req, res) => { res.json({ success: true, data: await DevService.updateClient(String(req.params.id), req.body || {}) }); }),
  rotateKey: wrap(async (req, res) => { const c = await DevService.rotateKey(String(req.params.id)); res.json({ success: true, data: { ...c, embed: embedSnippets(c.clientKey, baseUrlOf(req)) } }); }),
  deleteClient: wrap(async (req, res) => { await DevService.deleteClient(String(req.params.id)); res.json({ success: true, data: { id: String(req.params.id) } }); }),
  setSettings: wrap(async (req, res) => { res.json({ success: true, data: await DevService.setClientSettings(String(req.params.id), (req.body as any)?.values || {}) }); }),
  system: wrap(async (_req, res) => { res.json({ success: true, data: await DevService.systemStatus() }); }),
  // Owner audit: unfiltered (client/licence/owner/portal/memory/…), unlike
  // /api/dev/memory/audit which is knowledge/memory actions only.
  audit: wrap(async (req, res) => { res.json({ success: true, data: await listAudit({ clientKey: String(req.query.clientKey || "") || undefined, limit: Number(req.query.limit) || undefined }) }); }),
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
