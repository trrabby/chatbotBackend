/** V6 P-01..P-05 — portal HTTP handlers. All data is bound to the
 *  authenticated principal's clientKey (see portal.auth requirePortal). */
import { config } from "../../../config";
import { Request, Response } from "express";
import { prisma } from "../../../shared/prisma";
import { aiChat } from "../Ai/ai.client";
import { knowledgeFacts, retrieveKnowledge } from "../KnowledgeBase/knowledgebase.service";
import { audit, ipOf } from "../Platform/platform.audit";
import {
  PortalError, acceptInvite, changePortalPassword, createInvite, createPortalUserWithPreset,
  normaliseEmail, portalLogin, portalSso, principalOf, resetPortalUserPassword,
  setPortalCookie, suggestPresetPassword, userView, PORTAL_ROLES,
} from "./portal.auth";
import { errorBody } from "../../../shared/errors";
import * as svc from "./portal.service";
import {
  applyConnectorPreset, connectorRecommendation, connectorRoutesView, loadConnectorRoutes,
  saveConnectorRoutes, testConnectorRoute,
} from "../Connector/connector.routes-config";
import {
  clearRegistryDraft, getRegistryDraft, getSettingsRegistry, getSettingsSection,
  resetSettingsSection, saveRegistryDraft, updateSettingsRegistry, updateSettingsSection,
} from "../Settings/settings.registry";
import { testAiSettings, testChannelSettings, testEmailSettings, testWebhookSettings } from "../Settings/settings.tests";
import { listEmailDeliveries } from "../Email/email.service";
import { memoryStorage } from "../KnowledgeBase/memory.service";
import { getMirrorStatus, syncMirror } from "../Mirror/mirror.service";
import {
  addPresetLine, deletePresetLine, getPresetLines, previewClientPresetLines,
  reorderPresetLines, replacePresetLines, resetPresetLines,
  tapTestClientPresetLine, updatePresetLine,
} from "../Presets/preset-lines.service";
import { getClientUrls, updateClientUrls } from "../Presets/client-urls";

const db = prisma as any;
const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try { await fn(req, res); }
  catch (e) {
    if (!(e instanceof PortalError) && !((e as any)?.status < 500)) console.error("[portal] error:", (e as Error)?.stack || e);
    const { status, body } = errorBody(e); res.status(status).json(body);
  }
};
const baseUrlOf = (req: Request): string =>
  (config.backendPublicUrl || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");

export const PortalController = {
  login: wrap(async (req, res) => {
    const b = (req.body || {}) as any;
    const out: any = await portalLogin(String(b.email || b.username || b.identifier || ""), String(b.password || ""), req, b.clientKey ? String(b.clientKey) : undefined);
    if (out.token) setPortalCookie(res, out.token);
    res.json({ success: true, data: out });
  }),
  sso: wrap(async (req, res) => {
    const b = (req.body || {}) as any;
    const out = await portalSso(String(b.token || ""), req);
    setPortalCookie(res, out.token);
    res.json({ success: true, data: out });
  }),
  inviteAccept: wrap(async (req, res) => {
    const b = (req.body || {}) as any;
    const out = await acceptInvite(String(b.token || ""), String(b.password || ""), b.name ? String(b.name) : undefined, req);
    setPortalCookie(res, out.token);
    res.json({ success: true, data: out });
  }),
  logout: wrap(async (req, res) => {
    const id = (req as any).portalSessionId;
    if (id) await db.portalSession.update({ where: { id }, data: { revokedAt: new Date() } }).catch(() => undefined);
    res.setHeader("Set-Cookie", "portal_token=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0");
    res.json({ success: true, data: { loggedOut: true } });
  }),
  me: wrap(async (req, res) => {
    const p = principalOf(req);
    res.json({ success: true, data: { user: { id: p.userId, clientKey: p.clientKey, email: p.email?.endsWith("@portal.local") ? null : p.email, username: p.username, name: p.name, role: p.role, mustChangePassword: p.mustChangePassword }, mustChangePassword: p.mustChangePassword, licence: await svc.licenceSummary(p.clientKey) } });
  }),
  changePassword: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    const out = await changePortalPassword(p.userId, String(b.currentPassword || b.current || ""), String(b.newPassword || b.password || ""), (req as any).portalSessionId, req);
    res.json({ success: true, data: out });
  }),
  passwordSuggestion: wrap(async (req, res) => {
    const p = principalOf(req);
    const row: any = await db.clientConfig.findUnique({ where: { clientKey: p.clientKey } }).catch(() => null);
    const domain = String(req.query.domain || (Array.isArray(row?.allowedDomains) ? row.allowedDomains[0] : "") || "");
    res.json({ success: true, data: { suggestedPassword: suggestPresetPassword({ domain, name: row?.shopName || String(req.query.name || "") }), note: "Suggestion only — crypto-random each time (Regenerate changes it); edit it before saving; never derived from the licence key or the date." } });
  }),
  dashboard: wrap(async (req, res) => res.json({ success: true, data: await svc.dashboard(principalOf(req).clientKey, baseUrlOf(req)) })),
  usage: wrap(async (req, res) => res.json({ success: true, data: await svc.usage(principalOf(req).clientKey) })),
  licence: wrap(async (req, res) => res.json({ success: true, data: await svc.licenceSummary(principalOf(req).clientKey) })),
  leads: wrap(async (req, res) => res.json({ success: true, data: await svc.listLeads(principalOf(req).clientKey, { status: String(req.query.status || "") || undefined, limit: Number(req.query.limit) || undefined }) })),
  updateLead: wrap(async (req, res) => {
    const out = await svc.updateLead(principalOf(req).clientKey, String(req.params.id), String((req.body as any)?.status || ""));
    if (!out) { res.status(404).json({ success: false, message: "Lead not found for this client." }); return; }
    res.json({ success: true, data: out });
  }),
  conversations: wrap(async (req, res) => res.json({ success: true, data: await svc.listConversations(principalOf(req).clientKey, Number(req.query.limit) || 50) })),
  conversation: wrap(async (req, res) => {
    const out = await svc.conversation(principalOf(req).clientKey, String(req.params.id));
    if (!out) { res.status(404).json({ success: false, message: "Conversation not found for this client." }); return; }
    res.json({ success: true, data: out });
  }),
  unanswered: wrap(async (req, res) => res.json({ success: true, data: await svc.listUnanswered(principalOf(req).clientKey, Number(req.query.limit) || 100) })),
  resolveUnanswered: wrap(async (req, res) => {
    const out = await svc.resolveUnanswered(principalOf(req).clientKey, String(req.params.id), (req.body as any)?.resolved !== false);
    if (!out) { res.status(404).json({ success: false, message: "Unanswered question not found for this client." }); return; }
    res.json({ success: true, data: out });
  }),
  suggestKnowledge: wrap(async (req, res) => {
    const p = principalOf(req);
    const out = await svc.suggestKnowledge(p.clientKey, String(req.params.id), p.email);
    if (!out) { res.status(404).json({ success: false, message: "Unanswered question not found for this client." }); return; }
    res.status(out.created ? 201 : 200).json({ success: true, data: out });
  }),
  settings: wrap(async (req, res) => res.json({ success: true, data: await svc.portalSettings(principalOf(req).clientKey, String(req.header("x-shop-jwt") || "")) })),
  updateSettings: wrap(async (req, res) => {
    const p = principalOf(req);
    const values = ((req.body as any)?.values || req.body || {}) as Record<string, unknown>;
    const out = await svc.updatePortalSettings(p.clientKey, values, String(req.header("x-shop-jwt") || (req.body as any)?.shopJwt || ""));
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "portal.settings.update", metadata: { keys: Object.keys(values) }, ip: ipOf(req) });
    res.json({ success: true, data: out });
  }),
  channels: wrap(async (req, res) => res.json({ success: true, data: await svc.channelsStatus(principalOf(req).clientKey) })),
  /* owner update: connector routes + settings registry + memory storage */
  connectorRoutes: wrap(async (req, res) => {
    const clientKey = principalOf(req).clientKey;
    const cfg = await loadConnectorRoutes(clientKey);
    const rec = await connectorRecommendation(clientKey);
    res.json({ success: true, data: { configured: !!cfg,
      businessType: rec?.businessType ?? cfg?.businessType ?? null,
      recommendedPreset: rec?.recommendedPreset ?? null,
      presets: rec?.presets, presetAliases: rec?.presetAliases,
      connectorRoutes: connectorRoutesView(cfg, rec?.businessType) } });
  }),
  saveConnectorRoutes: wrap(async (req, res) => {
    const p = principalOf(req);
    const cfg = await saveConnectorRoutes(p.clientKey, (req.body as any)?.connectorRoutes ?? req.body);
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "connector.routes.update", metadata: { preset: cfg.preset, routes: Object.keys(cfg.routes) }, ip: ipOf(req) });
    res.json({ success: true, data: { configured: true, connectorRoutes: connectorRoutesView(cfg) } });
  }),
  connectorPreset: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    const cfg = await applyConnectorPreset(p.clientKey, String(b.preset || ""), { backendBaseUrl: b.backendBaseUrl, websiteUrl: b.websiteUrl, confirmReplace: b.confirmReplace === true });
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "connector.routes.preset", metadata: { preset: cfg.preset }, ip: ipOf(req) });
    res.json({ success: true, data: { configured: true, connectorRoutes: connectorRoutesView(cfg) } });
  }),
  connectorRouteTest: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    const out = await testConnectorRoute(p.clientKey, { routeKey: b.routeKey, config: b.connectorRoutes ?? b.config, vars: b.vars });
    res.json({ success: true, data: out });
  }),
  settingsRegistry: wrap(async (req, res) => {
    const p = principalOf(req);
    res.json({ success: true, data: await getSettingsRegistry("client", p.clientKey,
      { actorType: "portal", actorId: p.userId, shopJwt: String(req.header("x-shop-jwt") || "") || undefined, ip: ipOf(req) }) });
  }),
  updateSettingsRegistry: wrap(async (req, res) => {
    const p = principalOf(req);
    res.json({ success: true, data: await updateSettingsRegistry("client", p.clientKey, (req.body as any)?.values || {},
      { actorType: "portal", actorId: p.userId, shopJwt: String(req.header("x-shop-jwt") || (req.body as any)?.shopJwt || "") || undefined, ip: ipOf(req) }) });
  }),
  settingsSection: wrap(async (req, res) => {
    const p = principalOf(req);
    res.json({ success: true, data: await getSettingsSection("client", p.clientKey, String(req.params.section),
      { actorType: "portal", actorId: p.userId, shopJwt: String(req.header("x-shop-jwt") || "") || undefined, ip: ipOf(req) }) });
  }),
  updateSettingsSection: wrap(async (req, res) => {
    const p = principalOf(req);
    res.json({ success: true, data: await updateSettingsSection("client", p.clientKey, String(req.params.section), (req.body as any)?.values || {},
      { actorType: "portal", actorId: p.userId, shopJwt: String(req.header("x-shop-jwt") || (req.body as any)?.shopJwt || "") || undefined, ip: ipOf(req) }) });
  }),
  resetSettingsSection: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    res.json({ success: true, data: await resetSettingsSection("client", p.clientKey,
      { section: String(req.params.section || b.section || ""), keys: Array.isArray(b.keys) ? b.keys.map(String) : undefined },
      { actorType: "portal", actorId: p.userId, shopJwt: String(req.header("x-shop-jwt") || b.shopJwt || "") || undefined, ip: ipOf(req) }) });
  }),
  // Portal tests use SAVED config; secret overrides are stripped (owner-only).
  testEmail: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    const overrides = { ...(b.values || b.smtp || b.overrides || {}) };
    delete overrides.smtp_password; delete overrides.password;
    res.json({ success: true, data: await testEmailSettings({ scope: "client", clientKey: p.clientKey, to: b.to, verifyOnly: b.verifyOnly, overrides,
      actor: { actorType: "portal", actorId: p.userId, ip: ipOf(req) } }) });
  }),
  emailDeliveries: wrap(async (req, res) => {
    const p = principalOf(req);
    res.json({ success: true, data: await listEmailDeliveries({
      clientKey: p.clientKey, kind: String(req.query.kind || "") || undefined,
      status: String(req.query.status || "") || undefined,
      limit: Number(req.query.limit || 50) || 50 }) });
  }),
  testAi: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    const overrides = { ...(b.values || b.overrides || {}) };
    delete overrides.chatbot_ai_api_key; delete overrides.apiKey;
    res.json({ success: true, data: await testAiSettings({ scope: "client", clientKey: p.clientKey, overrides,
      actor: { actorType: "portal", actorId: p.userId, ip: ipOf(req) } }) });
  }),
  testChannel: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    res.json({ success: true, data: await testChannelSettings({ clientKey: p.clientKey, channel: b.channel ?? req.query.channel,
      actor: { actorType: "portal", actorId: p.userId, ip: ipOf(req) } }) });
  }),
  testWebhook: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    res.json({ success: true, data: await testWebhookSettings({ clientKey: p.clientKey, url: b.url, secret: b.secret, event: b.event,
      actor: { actorType: "portal", actorId: p.userId, ip: ipOf(req) } }) });
  }),
  registryDraft: wrap(async (req, res) => {
    res.json({ success: true, data: await getRegistryDraft("client", principalOf(req).clientKey) });
  }),
  saveRegistryDraft: wrap(async (req, res) => {
    const p = principalOf(req);
    res.json({ success: true, data: await saveRegistryDraft("client", p.clientKey, (req.body as any)?.values || {},
      { actorType: "portal", actorId: p.userId, ip: ipOf(req) }) });
  }),
  clearRegistryDraft: wrap(async (req, res) => {
    res.json({ success: true, data: await clearRegistryDraft("client", principalOf(req).clientKey) });
  }),
  memoryStorage: wrap(async (req, res) => {
    res.json({ success: true, data: await memoryStorage(principalOf(req).clientKey) });
  }),
  /* Phase 2 mirror: own-client status; sync-now is staff+ (route guard) */
  mirrorStatus: wrap(async (req, res) => {
    res.json({ success: true, data: await getMirrorStatus(principalOf(req).clientKey) });
  }),
  mirrorSync: wrap(async (req, res) => {
    const p = principalOf(req);
    res.json({ success: true, data: await syncMirror(p.clientKey,
      { actorType: "portal", actorId: p.userId, ip: ipOf(req) }) });
  }),
  /* preset lines (quick queries) — own client only, settings-master via registry */
  presetLines: wrap(async (req, res) => {
    const p = principalOf(req);
    res.json({ success: true, data: await getPresetLines(p.clientKey,
      { actorType: "portal", actorId: p.userId, shopJwt: String(req.header("x-shop-jwt") || "") || undefined, ip: ipOf(req) }) });
  }),
  replacePresetLines: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    res.json({ success: true, data: await replacePresetLines(p.clientKey, b.presetLines ?? b,
      { actorType: "portal", actorId: p.userId, shopJwt: String(req.header("x-shop-jwt") || b.shopJwt || "") || undefined, ip: ipOf(req) }) });
  }),
  addPresetLine: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    res.status(201).json({ success: true, data: await addPresetLine(p.clientKey, b.presetLine ?? b,
      { actorType: "portal", actorId: p.userId, shopJwt: String(req.header("x-shop-jwt") || b.shopJwt || "") || undefined, ip: ipOf(req) }) });
  }),
  updatePresetLine: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    res.json({ success: true, data: await updatePresetLine(p.clientKey, String(req.params.presetId), b.presetLine ?? b,
      { actorType: "portal", actorId: p.userId, shopJwt: String(req.header("x-shop-jwt") || b.shopJwt || "") || undefined, ip: ipOf(req) }) });
  }),
  deletePresetLine: wrap(async (req, res) => {
    const p = principalOf(req);
    res.json({ success: true, data: await deletePresetLine(p.clientKey, String(req.params.presetId),
      { actorType: "portal", actorId: p.userId, shopJwt: String(req.header("x-shop-jwt") || "") || undefined, ip: ipOf(req) }) });
  }),
  reorderPresetLines: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    res.json({ success: true, data: await reorderPresetLines(p.clientKey, b.ids ?? b.order,
      { actorType: "portal", actorId: p.userId, shopJwt: String(req.header("x-shop-jwt") || b.shopJwt || "") || undefined, ip: ipOf(req) }) });
  }),
  resetPresetLines: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    res.json({ success: true, data: await resetPresetLines(p.clientKey, b.businessType,
      { actorType: "portal", actorId: p.userId, shopJwt: String(req.header("x-shop-jwt") || b.shopJwt || "") || undefined, ip: ipOf(req) }) });
  }),
  /* Phase 3 preview + tap-test: read-only simulation, viewer allowed */
  previewPresetLines: wrap(async (req, res) => {
    const p = principalOf(req);
    res.json({ success: true, data: await previewClientPresetLines(p.clientKey, req.body || {},
      { actorType: "portal", actorId: p.userId, shopJwt: String(req.header("x-shop-jwt") || "") || undefined, ip: ipOf(req) }) });
  }),
  tapTestPresetLine: wrap(async (req, res) => {
    const p = principalOf(req);
    res.json({ success: true, data: await tapTestClientPresetLine(p.clientKey, req.body || {},
      { actorType: "portal", actorId: p.userId, shopJwt: String(req.header("x-shop-jwt") || "") || undefined, ip: ipOf(req) }) });
  }),
  /* Phase 3 client URLs: own client; staff writes (route guard) */
  clientUrls: wrap(async (req, res) => {
    res.json({ success: true, data: await getClientUrls(principalOf(req).clientKey) });
  }),
  updateClientUrls: wrap(async (req, res) => {
    const p = principalOf(req);
    res.json({ success: true, data: await updateClientUrls(p.clientKey, req.body || {},
      { actorType: "portal", actorId: p.userId, ip: ipOf(req) }) });
  }),
  installSnippet: wrap(async (req, res) => res.json({ success: true, data: svc.installSnippet(principalOf(req).clientKey, baseUrlOf(req)) })),

  /** P-05 test simulator: shows exactly which chunks ground the answer.
   *  Private-tier chunks only when includePrivate=true (portal user is
   *  authenticated; default mirrors what a public visitor would get). */
  testBot: wrap(async (req, res) => {
    const p = principalOf(req);
    const b = (req.body || {}) as any;
    const message = String(b.message || "").trim();
    if (!message) { res.status(400).json({ success: false, message: "message is required." }); return; }
    const chunks = await retrieveKnowledge(p.clientKey, message, {
      verifiedUser: b.includePrivate === true,
      language: b.language === "bn" || b.language === "en" ? b.language : undefined,
      topK: Number(b.topK) || 4,
    });
    let answer: string; let aiUsed = false;
    if (!chunks.length) {
      answer = "I don't have approved knowledge that answers this yet. (Publish a knowledge entry, or check the unanswered list.)";
    } else {
      const facts = knowledgeFacts(chunks);
      const ai = await aiChat([
        { role: "system", content: "Answer the customer using ONLY the knowledge facts below. If the facts do not answer it, say so plainly. Never invent prices, policies or dates. Be brief.\n\n" + facts },
        { role: "user", content: message },
      ]).catch(() => null);
      if (ai && ai.trim()) { answer = ai.trim(); aiUsed = true; }
      else answer = chunks[0].text.slice(0, 600); // template fallback: top chunk verbatim
    }
    res.json({ success: true, data: { answer, grounded: chunks.length > 0, aiUsed, chunks } });
  }),

  /* owner-only user management */
  users: wrap(async (req, res) => {
    const rows = await db.portalUser.findMany({ where: { clientKey: principalOf(req).clientKey }, orderBy: { createdAt: "asc" } });
    res.json({ success: true, data: rows.map(userView) });
  }),
  inviteUser: wrap(async (req, res) => {
    const p = principalOf(req);
    const b = (req.body || {}) as any;
    // Owner update: with a preset defaultPassword (and/or username) the user
    // can sign in at once — no email/invite dependency. Without one, the
    // classic invite-link flow is unchanged.
    if (b.defaultPassword || b.password || b.username) {
      const out = await createPortalUserWithPreset(p.clientKey, { ...b, role: b.role || "staff", invite: b.invite === true },
        { actorType: "portal", actorId: p.userId, req });
      res.status(201).json({ success: true, data: out });
      return;
    }
    const out = await createInvite(p.clientKey, String(b.email || ""), String(b.role || "staff"), b.name ? String(b.name) : undefined);
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "portal.user.invite", metadata: { email: normaliseEmail(b.email), role: b.role || "staff" }, ip: ipOf(req) });
    res.status(201).json({ success: true, data: { ...out, invitePath: out.inviteToken ? `/portal?invite=${out.inviteToken}` : null } });
  }),
  createUser: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    const out = await createPortalUserWithPreset(p.clientKey, { ...b, role: b.role || "staff" },
      { actorType: "portal", actorId: p.userId, req });
    res.status(201).json({ success: true, data: out });
  }),
  resetUserPassword: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    const out = await resetPortalUserPassword(p.clientKey, String(req.params.id), b.defaultPassword ?? b.password ?? b.newPassword,
      { actorType: "portal", actorId: p.userId, req });
    res.json({ success: true, data: out });
  }),
  updateUser: wrap(async (req, res) => {
    const p = principalOf(req);
    const b = (req.body || {}) as any;
    if (String(req.params.id) === p.userId && (b.role !== undefined || b.status !== undefined))
      throw new PortalError(400, "You cannot change your own role or status.");
    const data: Record<string, unknown> = {};
    if (b.role !== undefined) {
      if (!(PORTAL_ROLES as readonly string[]).includes(b.role)) throw new PortalError(400, `role must be one of ${PORTAL_ROLES.join(", ")}.`);
      data.role = b.role;
    }
    if (b.status !== undefined) {
      if (!["active", "disabled"].includes(b.status)) throw new PortalError(400, "status must be active or disabled.");
      data.status = b.status;
    }
    if (!Object.keys(data).length) throw new PortalError(400, "Nothing to update.");
    const out = await db.portalUser.updateMany({ where: { id: String(req.params.id), clientKey: p.clientKey }, data });
    if (!out.count) { res.status(404).json({ success: false, message: "Portal user not found for this client." }); return; }
    if (data.status === "disabled")
      await db.portalSession.updateMany({ where: { userId: String(req.params.id), revokedAt: null }, data: { revokedAt: new Date() } }).catch(() => undefined);
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "portal.user.update", entity: "PortalUser", entityId: String(req.params.id), metadata: data, ip: ipOf(req) });
    const row = await db.portalUser.findFirst({ where: { id: String(req.params.id), clientKey: p.clientKey } });
    res.json({ success: true, data: userView(row) });
  }),
};
