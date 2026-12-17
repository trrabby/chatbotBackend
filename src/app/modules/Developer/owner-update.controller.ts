/**
 * Owner update 17 Dec 2026 — Owner Console endpoints:
 * portal preset-password users, connector routes, settings registry,
 * memory storage. All behind requireDeveloper (dev.route).
 */
import { Request, Response } from "express";
import { prisma } from "../../../shared/prisma";
import { errorBody, ClassifiedError } from "../../../shared/errors";
import { audit, ipOf } from "../Platform/platform.audit";
import {
  createPortalUserWithPreset, resetPortalUserPassword, suggestPresetPassword, userView,
} from "../Portal/portal.auth";
import {
  applyConnectorPreset, connectorRoutesView, loadConnectorRoutes,
  saveConnectorRoutes, testConnectorRoute,
} from "../Connector/connector.routes-config";
import {
  clearRegistryDraft, getRegistryDraft, getSettingsRegistry,
  saveRegistryDraft, updateSettingsRegistry, type RegistryScope,
} from "../Settings/settings.registry";
import { memoryStorage } from "../KnowledgeBase/memory.service";

const db = prisma as any;
const wrap = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
  try { await fn(req, res); }
  catch (e: any) {
    if (!((e?.status || 500) < 500)) console.error("[owner-update] error:", e?.stack || e);
    const { status, body } = errorBody(e); res.status(status).json(body);
  }
};
async function clientRow(idOrKey: string): Promise<any> {
  const row = await db.clientConfig.findUnique({ where: { id: idOrKey } }).catch(() => null)
    || await db.clientConfig.findUnique({ where: { clientKey: idOrKey } }).catch(() => null);
  if (!row) throw new ClassifiedError(404, "Client not found.", "CLIENT_NOT_FOUND");
  return row;
}
const scopeOf = (req: Request): RegistryScope =>
  String(req.query.scope || (req.body as any)?.scope || "platform").toLowerCase() === "client" ? "client" : "platform";
const actorOf = (req: Request) => ({
  actorType: "owner" as const, actorId: "owner",
  shopJwt: String(req.header("x-shop-jwt") || (req.body as any)?.shopJwt || "") || undefined,
  ip: ipOf(req),
});

export const OwnerUpdateController = {
  /* portal preset-password users */
  passwordSuggestion: wrap(async (req, res) => {
    const b = { ...(req.query as any), ...((req.body || {}) as any) };
    res.json({ success: true, data: {
      suggestedPassword: suggestPresetPassword({ domain: b.domain, name: b.name, slug: b.slug }),
      note: "Suggestion only — edit it before saving; never derived from the licence key.",
    } });
  }),
  clientPasswordSuggestion: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    const domain = String(req.query.domain || (Array.isArray(row.allowedDomains) ? row.allowedDomains[0] : "") || "");
    res.json({ success: true, data: {
      suggestedPassword: suggestPresetPassword({ domain, name: row.shopName || "" }),
      note: "Suggestion only — edit it before saving; never derived from the licence key.",
    } });
  }),
  listPortalUsers: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    const rows = await db.portalUser.findMany({ where: { clientKey: String(row.clientKey) }, orderBy: { createdAt: "asc" } });
    res.json({ success: true, data: rows.map(userView) });
  }),
  createPortalUser: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    const out = await createPortalUserWithPreset(String(row.clientKey), req.body || {},
      { actorType: "owner", actorId: "owner", req });
    res.status(201).json({ success: true, data: out });
  }),
  resetPortalUserPassword: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    const b = (req.body || {}) as any;
    const preset = b.defaultPassword ?? b.password ?? b.newPassword;
    const out = await resetPortalUserPassword(String(row.clientKey), String(req.params.userId), preset,
      { actorType: "owner", actorId: "owner", req });
    res.json({ success: true, data: out });
  }),

  /* connector routes */
  getConnectorRoutes: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    const cfg = await loadConnectorRoutes(String(row.clientKey));
    res.json({ success: true, data: { clientKey: String(row.clientKey), configured: !!cfg, connectorRoutes: connectorRoutesView(cfg) } });
  }),
  saveConnectorRoutes: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    const cfg = await saveConnectorRoutes(String(row.clientKey), (req.body as any)?.connectorRoutes ?? req.body);
    void audit({ clientKey: String(row.clientKey), actorType: "owner", action: "connector.routes.update",
      metadata: { preset: cfg.preset, routes: Object.keys(cfg.routes) }, ip: ipOf(req) });
    res.json({ success: true, data: { clientKey: String(row.clientKey), configured: true, connectorRoutes: connectorRoutesView(cfg) } });
  }),
  applyConnectorPreset: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    const b = (req.body || {}) as any;
    const cfg = await applyConnectorPreset(String(row.clientKey), String(b.preset || ""), {
      backendBaseUrl: b.backendBaseUrl, websiteUrl: b.websiteUrl,
    });
    void audit({ clientKey: String(row.clientKey), actorType: "owner", action: "connector.routes.preset",
      metadata: { preset: cfg.preset }, ip: ipOf(req) });
    res.json({ success: true, data: { clientKey: String(row.clientKey), configured: true, connectorRoutes: connectorRoutesView(cfg) } });
  }),
  testConnectorRoute: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    const b = (req.body || {}) as any;
    const out = await testConnectorRoute(String(row.clientKey), { routeKey: b.routeKey, config: b.connectorRoutes ?? b.config, vars: b.vars });
    void audit({ clientKey: String(row.clientKey), actorType: "owner", action: "connector.routes.test",
      metadata: { routeKey: out.routeKey, ok: out.ok, status: out.status }, ip: ipOf(req) });
    res.json({ success: true, data: out });
  }),

  /* memory storage */
  memoryStorage: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    res.json({ success: true, data: await memoryStorage(String(row.clientKey)) });
  }),

  /* settings registry */
  getRegistry: wrap(async (req, res) => {
    const scope = scopeOf(req);
    const clientKey = scope === "client" ? String(req.query.clientKey || "") : undefined;
    res.json({ success: true, data: await getSettingsRegistry(scope, clientKey, actorOf(req)) });
  }),
  updateRegistry: wrap(async (req, res) => {
    const scope = scopeOf(req); const b = (req.body || {}) as any;
    const clientKey = scope === "client" ? String(b.clientKey || req.query.clientKey || "") : undefined;
    res.json({ success: true, data: await updateSettingsRegistry(scope, clientKey, b.values || {}, actorOf(req)) });
  }),
  getClientRegistry: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    res.json({ success: true, data: await getSettingsRegistry("client", String(row.clientKey), actorOf(req)) });
  }),
  updateClientRegistry: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    res.json({ success: true, data: await updateSettingsRegistry("client", String(row.clientKey), (req.body as any)?.values || {}, actorOf(req)) });
  }),
  getDraft: wrap(async (req, res) => {
    const scope = scopeOf(req);
    const clientKey = scope === "client" ? String(req.query.clientKey || "") : undefined;
    res.json({ success: true, data: await getRegistryDraft(scope, clientKey) });
  }),
  saveDraft: wrap(async (req, res) => {
    const scope = scopeOf(req); const b = (req.body || {}) as any;
    const clientKey = scope === "client" ? String(b.clientKey || req.query.clientKey || "") : undefined;
    res.json({ success: true, data: await saveRegistryDraft(scope, clientKey, b.values || {}, actorOf(req)) });
  }),
  clearDraft: wrap(async (req, res) => {
    const scope = scopeOf(req);
    const clientKey = scope === "client" ? String(req.query.clientKey || (req.body as any)?.clientKey || "") : undefined;
    res.json({ success: true, data: await clearRegistryDraft(scope, clientKey) });
  }),
  getClientDraft: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    res.json({ success: true, data: await getRegistryDraft("client", String(row.clientKey)) });
  }),
  saveClientDraft: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    res.json({ success: true, data: await saveRegistryDraft("client", String(row.clientKey), (req.body as any)?.values || {}, actorOf(req)) });
  }),
  clearClientDraft: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    res.json({ success: true, data: await clearRegistryDraft("client", String(row.clientKey)) });
  }),
};
