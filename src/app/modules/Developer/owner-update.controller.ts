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
  applyConnectorPreset, connectorRecommendation, connectorRoutesView, loadConnectorRoutes,
  saveConnectorRoutes, testConnectorRoute,
} from "../Connector/connector.routes-config";
import {
  clearRegistryDraft, getRegistryDraft, getSettingsRegistry, getSettingsSection,
  resetSettingsSection, saveRegistryDraft, updateSettingsRegistry, updateSettingsSection,
  type RegistryScope,
} from "../Settings/settings.registry";
import { testAiSettings, testChannelSettings, testEmailSettings, testWebhookSettings } from "../Settings/settings.tests";
import { emailRouting, listEmailDeliveries, resolveSmtpConfig, smtpPublicView } from "../Email/email.service";
import { ensureOwnClient, ownClientStatus } from "../Platform/own-client";
import { memoryStorage } from "../KnowledgeBase/memory.service";
import { getMirrorStatus, syncMirror } from "../Mirror/mirror.service";
import {
  addPresetLine, deletePresetLine, getPresetLines, previewClientPresetLines,
  reorderPresetLines, replacePresetLines, resetPresetLines,
  tapTestClientPresetLine, updatePresetLine,
} from "../Presets/preset-lines.service";
import { getClientUrls, updateClientUrls } from "../Presets/client-urls";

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
    const rec = await connectorRecommendation(String(row.clientKey));
    res.json({ success: true, data: { clientKey: String(row.clientKey), configured: !!cfg,
      businessType: rec?.businessType ?? cfg?.businessType ?? null,
      recommendedPreset: rec?.recommendedPreset ?? null,
      presets: rec?.presets, presetAliases: rec?.presetAliases,
      connectorRoutes: connectorRoutesView(cfg, rec?.businessType) } });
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
      confirmReplace: b.confirmReplace === true,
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

  /* settings sections + classified tests + email status (settings/email round) */
  getSection: wrap(async (req, res) => {
    const scope = scopeOf(req);
    const clientKey = scope === "client" ? String(req.query.clientKey || "") : undefined;
    res.json({ success: true, data: await getSettingsSection(scope, clientKey, String(req.params.section), actorOf(req)) });
  }),
  updateSection: wrap(async (req, res) => {
    const scope = scopeOf(req); const b = (req.body || {}) as any;
    const clientKey = scope === "client" ? String(b.clientKey || req.query.clientKey || "") : undefined;
    res.json({ success: true, data: await updateSettingsSection(scope, clientKey, String(req.params.section), b.values || {}, actorOf(req)) });
  }),
  resetSection: wrap(async (req, res) => {
    const scope = scopeOf(req); const b = (req.body || {}) as any;
    const clientKey = scope === "client" ? String(b.clientKey || req.query.clientKey || "") : undefined;
    res.json({ success: true, data: await resetSettingsSection(scope, clientKey,
      { section: String(req.params.section || b.section || ""), keys: Array.isArray(b.keys) ? b.keys.map(String) : undefined }, actorOf(req)) });
  }),
  resetRegistry: wrap(async (req, res) => {
    const scope = scopeOf(req); const b = (req.body || {}) as any;
    const clientKey = scope === "client" ? String(b.clientKey || req.query.clientKey || "") : undefined;
    res.json({ success: true, data: await resetSettingsSection(scope, clientKey,
      { section: b.section ? String(b.section) : undefined, keys: Array.isArray(b.keys) ? b.keys.map(String) : undefined }, actorOf(req)) });
  }),
  getClientSection: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    res.json({ success: true, data: await getSettingsSection("client", String(row.clientKey), String(req.params.section), actorOf(req)) });
  }),
  updateClientSection: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    res.json({ success: true, data: await updateSettingsSection("client", String(row.clientKey), String(req.params.section), (req.body as any)?.values || {}, actorOf(req)) });
  }),
  resetClientSection: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id)); const b = (req.body || {}) as any;
    res.json({ success: true, data: await resetSettingsSection("client", String(row.clientKey),
      { section: String(req.params.section || b.section || ""), keys: Array.isArray(b.keys) ? b.keys.map(String) : undefined }, actorOf(req)) });
  }),
  testEmail: wrap(async (req, res) => {
    const scope = scopeOf(req); const b = (req.body || {}) as any;
    const clientKey = scope === "client" ? String(b.clientKey || req.query.clientKey || "") || undefined : undefined;
    const out = await testEmailSettings({ scope, clientKey, to: b.to, verifyOnly: b.verifyOnly,
      overrides: b.values || b.smtp || b.overrides || {}, actor: actorOf(req) });
    res.json({ success: true, data: out });
  }),
  testClientEmail: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id)); const b = (req.body || {}) as any;
    const out = await testEmailSettings({ scope: "client", clientKey: String(row.clientKey), to: b.to, verifyOnly: b.verifyOnly,
      overrides: b.values || b.smtp || b.overrides || {}, actor: actorOf(req) });
    res.json({ success: true, data: out });
  }),
  emailStatus: wrap(async (req, res) => {
    const clientKey = String(req.query.clientKey || "") || undefined;
    const [cfg, routing, deliveries] = await Promise.all([
      resolveSmtpConfig(), emailRouting(clientKey), listEmailDeliveries({ clientKey, limit: 20 })]);
    res.json({ success: true, data: { smtp: smtpPublicView(cfg), routing, clientKey: clientKey || null,
      deliveries: deliveries.summary } });
  }),
  emailDeliveries: wrap(async (req, res) => {
    const clientKey = String(req.query.clientKey || "") || undefined;
    res.json({ success: true, data: await listEmailDeliveries({
      clientKey, kind: String(req.query.kind || "") || undefined,
      status: String(req.query.status || "") || undefined,
      limit: Number(req.query.limit || 50) || 50 }) });
  }),
  testAi: wrap(async (req, res) => {
    const scope = scopeOf(req); const b = (req.body || {}) as any;
    const clientKey = scope === "client" ? String(b.clientKey || req.query.clientKey || "") || undefined : undefined;
    res.json({ success: true, data: await testAiSettings({ scope, clientKey, overrides: b.values || b.overrides || b, actor: actorOf(req) }) });
  }),
  testClientAi: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id)); const b = (req.body || {}) as any;
    res.json({ success: true, data: await testAiSettings({ scope: "client", clientKey: String(row.clientKey), overrides: b.values || b.overrides || b, actor: actorOf(req) }) });
  }),
  testClientChannel: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id)); const b = (req.body || {}) as any;
    res.json({ success: true, data: await testChannelSettings({ clientKey: String(row.clientKey), channel: b.channel ?? req.query.channel, actor: actorOf(req) }) });
  }),
  testWebhook: wrap(async (req, res) => {
    const b = (req.body || {}) as any;
    const clientKey = b.clientKey ? String(b.clientKey) : undefined;
    res.json({ success: true, data: await testWebhookSettings({ clientKey, url: b.url, secret: b.secret, event: b.event, actor: actorOf(req) }) });
  }),
  testClientWebhook: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id)); const b = (req.body || {}) as any;
    res.json({ success: true, data: await testWebhookSettings({ clientKey: String(row.clientKey), url: b.url, secret: b.secret, event: b.event, actor: actorOf(req) }) });
  }),
  /* preset lines (quick queries) per client — settings-master via registry */
  getPresetLines: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    res.json({ success: true, data: await getPresetLines(String(row.clientKey), actorOf(req)) });
  }),
  replacePresetLines: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id)); const b = (req.body || {}) as any;
    res.json({ success: true, data: await replacePresetLines(String(row.clientKey), b.presetLines ?? b, actorOf(req)) });
  }),
  addPresetLine: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id)); const b = (req.body || {}) as any;
    res.status(201).json({ success: true, data: await addPresetLine(String(row.clientKey), b.presetLine ?? b, actorOf(req)) });
  }),
  updatePresetLine: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id)); const b = (req.body || {}) as any;
    res.json({ success: true, data: await updatePresetLine(String(row.clientKey), String(req.params.presetId), b.presetLine ?? b, actorOf(req)) });
  }),
  deletePresetLine: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    res.json({ success: true, data: await deletePresetLine(String(row.clientKey), String(req.params.presetId), actorOf(req)) });
  }),
  reorderPresetLines: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id)); const b = (req.body || {}) as any;
    res.json({ success: true, data: await reorderPresetLines(String(row.clientKey), b.ids ?? b.order, actorOf(req)) });
  }),
  resetPresetLines: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id)); const b = (req.body || {}) as any;
    res.json({ success: true, data: await resetPresetLines(String(row.clientKey), b.businessType, actorOf(req)) });
  }),
  /* Phase 3: preview + tap-test simulation (nothing saved/sent) */
  previewPresetLines: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    res.json({ success: true, data: await previewClientPresetLines(String(row.clientKey), req.body || {}, actorOf(req)) });
  }),
  tapTestPresetLine: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    res.json({ success: true, data: await tapTestClientPresetLine(String(row.clientKey), req.body || {}, actorOf(req)) });
  }),
  /* Phase 3: unified dashboard-editable client URLs */
  getClientUrls: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    res.json({ success: true, data: await getClientUrls(String(row.clientKey)) });
  }),
  updateClientUrls: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    res.json({ success: true, data: await updateClientUrls(String(row.clientKey), req.body || {},
      { actorType: "owner", actorId: "owner", ip: ipOf(req) }) });
  }),

  /* platform's own chatbot client (admin-only, no licence key) */
  /* Phase 2 mirror: status + sync-now (owner, any client) */
  mirrorStatus: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    res.json({ success: true, data: await getMirrorStatus(String(row.clientKey)) });
  }),
  mirrorSync: wrap(async (req, res) => {
    const row = await clientRow(String(req.params.id));
    res.json({ success: true, data: await syncMirror(String(row.clientKey),
      { actorType: "owner", actorId: "owner", ip: ipOf(req) }) });
  }),
  ownClient: wrap(async (_req, res) => {
    res.json({ success: true, data: await ownClientStatus() });
  }),
  seedOwnClient: wrap(async (req, res) => {
    const b = (req.body || {}) as any;
    const out = await ensureOwnClient({ forceKnowledge: b.forceKnowledge === true, actor: { actorType: "owner", actorId: "owner" } });
    res.json({ success: true, data: out });
  }),
};
