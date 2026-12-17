/** V6 P-01..P-05 — portal HTTP handlers. All data is bound to the
 *  authenticated principal's clientKey (see portal.auth requirePortal). */
import { config } from "../../../config";
import { Request, Response } from "express";
import { prisma } from "../../../shared/prisma";
import { aiChat } from "../Ai/ai.client";
import { knowledgeFacts, retrieveKnowledge } from "../KnowledgeBase/knowledgebase.service";
import { audit, ipOf } from "../Platform/platform.audit";
import {
  PortalError, acceptInvite, createInvite, normaliseEmail, portalLogin, portalSso,
  principalOf, setPortalCookie, userView, PORTAL_ROLES,
} from "./portal.auth";
import * as svc from "./portal.service";

const db = prisma as any;
const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try { await fn(req, res); }
  catch (e) {
    const s = e instanceof PortalError ? e.status : 500;
    if (!(e instanceof PortalError)) console.error("[portal] error:", (e as Error)?.stack || e); res.status(s).json({ success: false, message: e instanceof PortalError ? e.message : "Something went wrong on the server. Please try again; the error has been logged." });
  }
};
const baseUrlOf = (req: Request): string =>
  (config.backendPublicUrl || `${String(req.header("x-forwarded-proto") || req.protocol).split(",")[0]}://${req.get("host")}`).replace(/\/+$/, "");

export const PortalController = {
  login: wrap(async (req, res) => {
    const b = (req.body || {}) as any;
    const out: any = await portalLogin(String(b.email || ""), String(b.password || ""), req, b.clientKey ? String(b.clientKey) : undefined);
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
    res.json({ success: true, data: { user: { id: p.userId, clientKey: p.clientKey, email: p.email, name: p.name, role: p.role }, licence: await svc.licenceSummary(p.clientKey) } });
  }),
  dashboard: wrap(async (req, res) => res.json({ success: true, data: await svc.dashboard(principalOf(req).clientKey) })),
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
    const out = await createInvite(p.clientKey, String(b.email || ""), String(b.role || "staff"), b.name ? String(b.name) : undefined);
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "portal.user.invite", metadata: { email: normaliseEmail(b.email), role: b.role || "staff" }, ip: ipOf(req) });
    res.status(201).json({ success: true, data: { ...out, invitePath: out.inviteToken ? `/portal?invite=${out.inviteToken}` : null } });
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
