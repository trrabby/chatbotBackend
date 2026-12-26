import { config } from "../../../config";
import { Request, Response } from "express";
import { SETTINGS_CATALOG, FEATURE_CATALOG, PLANS, LICENSE_STATUSES, webcraftImportJson } from "./dev.catalog";
import { diagnoseCredentials, developerEnabled, developerTokenOf, isDeveloperRequest, loginLockedForAsync, noteLoginFailureAsync, noteLoginSuccessAsync, signDeveloperToken, verifyDeveloperToken, revokeDeveloperToken } from "./dev.auth";
import { clientIp, isTokenRevokedDurable, sha256Hex } from "../../../shared/durable-state";
import { DevError, DevService, embedSnippets, installSnippet } from "./dev.service";
import { clearBreakGlassPause, setBreakGlassPause } from "../Platform/platform.service";
import { bootstrapOwnerFromEnv } from "../Platform/platform.v7";
import { audit, listAuditPage } from "../Platform/platform.audit";

const baseUrlOf = (req: Request): string => (config.backendPublicUrl || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
const wrap = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
  try { await fn(req, res); }
  catch (e) { const s = e instanceof DevError ? e.status : typeof (e as any)?.status === "number" ? (e as any).status : 500; if (s >= 500) console.error("[dev] error:", (e as Error)?.stack || e); res.status(s).json({ success: false, code: (e as any)?.code || (s >= 500 ? "INTERNAL_ERROR" : "VALIDATION_ERROR"), message: s >= 500 ? "Something went wrong on the server. Please try again; the error has been logged." : (e as Error).message, messageBn: (e as any)?.messageBn }); }
};
export const requireDeveloper = async (req: Request, res: Response, next: () => void) => {
  if (!developerEnabled()) { res.status(503).json({ success: false, code: "DEV_LOGIN_NOT_CONFIGURED", message: "Owner Console login is not configured. Set DEV_USERNAME and DEV_PASSWORD_HASH in .env." }); return; }
  if (!isDeveloperRequest(req)) { res.status(401).json({ success: false, code: "OWNER_SIGN_IN_REQUIRED", message: "Owner sign-in required." }); return; }
  // Phase 8: owner surface checks durable revocation directly (no cache
  // lag); other guards read the 30 s refreshed cache.
  if (await isTokenRevokedDurable(sha256Hex(developerTokenOf(req))).catch(() => false)) {
    res.status(401).json({ success: false, code: "OWNER_SIGN_IN_REQUIRED", message: "Owner sign-in required." }); return;
  }
  next();
};
export const DevController = {
  login: wrap(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!developerEnabled()) { res.status(503).json({ success: false, code: "DEV_LOGIN_NOT_CONFIGURED", message: "Owner Console login is not configured on this server. Set DEV_USERNAME and DEV_PASSWORD_HASH (npm run hash-password) — or DEV_PASSWORD temporarily — in the backend env, then redeploy." }); return; }
    const ip = clientIp(req); // Phase 8: trusted req.ip only, never raw XFF
    const locked = await loginLockedForAsync(ip);
    if (locked) { res.status(429).json({ success: false, code: "DEV_LOGIN_LOCKED", message: `Too many attempts. Try again in ${Math.ceil(locked / 60)} minute(s).` }); return; }
    const b = (req.body || {}) as any;
    const diag = diagnoseCredentials(String(b.username || ""), String(b.password || ""));
    if (!diag.ok) {
      await noteLoginFailureAsync(ip);
      // Owner-safe specifics for the single operator account: say WHICH
      // part failed and, for a mangled hash, exactly how to fix the env.
      const detail = diag.code === "DEV_HASH_FORMAT_INVALID"
        ? { status: 503, message: "DEV_PASSWORD_HASH on the server is not a valid scrypt hash — Dokploy/compose $ interpolation most likely ate the $salt/$hash parts. Fix: regenerate with `npm run hash-password` and paste the colon form scrypt:<salt>:<hash> (no $), or escape every $ as $$ in Dokploy, or set DEV_PASSWORD (plain) temporarily. Then redeploy the backend." }
        : diag.code === "DEV_USERNAME_MISMATCH"
          ? { status: 401, message: `Username did not match. The server is configured with DEV_USERNAME="${diag.configuredUsername}" — sign in with exactly that username (check for a stale env value, then redeploy after any env change).` }
          : { status: 401, message: `Password did not match for username "${diag.configuredUsername}". The hash on the server was generated for a different password, or the env change was not redeployed. Regenerate with \`npm run hash-password\`, update the backend env, redeploy, then sign in.` };
      res.status(detail.status).json({ success: false, code: diag.code, message: detail.message }); return;
    }
    await noteLoginSuccessAsync(ip);
    const { token, expiresAt } = signDeveloperToken();
    // V7: best-effort OwnerUser bootstrap + owner audit; env login above
    // is the master and succeeds regardless of the DB write.
    const owner = await bootstrapOwnerFromEnv();
    void audit({ actorType: "owner", actorId: owner?.id || null, action: "owner.login", entity: "ownerUser", entityId: owner?.id || null, ip });
    res.json({ success: true, data: { token, expiresAt, user: { name: String(process.env.DEV_USERNAME || "developer"), id: owner?.id || null, role: "owner" } } });
  }),
  logout: wrap(async (req, res) => {
    const revoked = await revokeDeveloperToken(developerTokenOf(req));
    void audit({ actorType: "owner", action: "owner.logout", metadata: { revoked } });
    res.json({ success: true, data: { loggedOut: true, revoked } });
  }),
  me: wrap(async (req, res) => { const t = verifyDeveloperToken(developerTokenOf(req)); res.json({ success: true, data: { user: { name: t?.sub }, expiresAt: t?.exp } }); }),
  catalog: wrap(async (_req, res) => { res.json({ success: true, data: { features: FEATURE_CATALOG, plans: PLANS, statuses: LICENSE_STATUSES, settings: SETTINGS_CATALOG, webcraftImportJson: webcraftImportJson() } }); }),
  // Phase 8 canonical: ?page=&pageSize=&q=&status=&mode= (frontend) with
  // legacy aliases limit/search also accepted; canonical wins if both are
  // sent. data stays a plain array; total + pagination + counts ride
  // alongside (counts = filtered-set KPIs, see listClientsPage).
  listClients: wrap(async (req, res) => {
    const base = baseUrlOf(req);
    const page = await DevService.listClientsPage({
      page: Number(req.query.page) || undefined, limit: Number(req.query.pageSize || req.query.limit) || undefined,
      search: String(req.query.q || req.query.search || "") || undefined,
      status: String(req.query.status || "") || undefined,
      mode: String(req.query.mode || "") || undefined,
      businessType: String(req.query.businessType || "") || undefined,
    });
    const data = page.items.map((c) => ({ ...c, embed: embedSnippets(c.clientKey, base) }));
    res.json({ success: true, data, total: page.total, page: page.page, pageSize: page.limit,
      counts: { ...page.counts, returned: data.length },
      pagination: { page: page.page, pageSize: page.limit, limit: page.limit, total: page.total, totalPages: page.totalPages, hasMore: page.hasMore } });
  }),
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
  // Phase 8 canonical: ?page=&pageSize=&q=&action=&actorType=&clientKey=
  // (frontend) with legacy aliases limit/search also accepted; canonical
  // wins if both are sent. Plus actionPrefix/entity/from/to. data stays
  // an array; total + pagination + counts ride alongside.
  audit: wrap(async (req, res) => {
    const q = req.query as Record<string, unknown>;
    const page = await listAuditPage({
      clientKey: String(q.clientKey || "") || undefined,
      actorType: String(q.actorType || "") || undefined,
      action: String(q.action || "") || undefined,
      actionPrefix: String(q.actionPrefix || "") || undefined,
      entity: String(q.entity || "") || undefined,
      search: String(q.q || q.search || "") || undefined,
      from: String(q.from || "") || undefined, to: String(q.to || "") || undefined,
      page: Number(q.page) || undefined, limit: Number(q.pageSize || q.limit) || undefined,
    });
    res.json({ success: true, data: page.items, total: page.total, page: page.page, pageSize: page.limit,
      counts: { total: page.total, returned: page.items.length },
      pagination: { page: page.page, pageSize: page.limit, limit: page.limit, total: page.total, totalPages: page.totalPages, hasMore: page.hasMore } });
  }),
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
