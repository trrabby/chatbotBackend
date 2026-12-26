import { Request, Response } from "express";
import { config } from "../../../config";
import { AdminService, ClientAdminService } from "./admin.service";
import { isDeveloperRequest } from "../Developer/dev.auth";
import { clearBreakGlassPause, PlatformError, setBreakGlassPause } from "../Platform/platform.service";
import { createInvite, createPortalUserWithPreset, PortalError, resetPortalUserPassword, userView } from "../Portal/portal.auth";
import { prisma } from "../../../shared/prisma";
import { audit, ipOf } from "../Platform/platform.audit";
const checkKey = (req: Request, res: Response): boolean => {
  if (isDeveloperRequest(req)) return true;   // V5.4
  if (!config.adminKey) {
    if (process.env.CHATBOT_ALLOW_INSECURE_ADMIN === "true" && process.env.NODE_ENV !== "production") return true;
    res.status(503).json({ success: false, message: "Admin is not configured on this server. Set the server service key CHATBOT_ADMIN_KEY in .env." }); return false;
  }
  if (req.header("x-chatbot-admin-key") !== config.adminKey) { res.status(401).json({ success: false, message: "Invalid server service key" }); return false; }
  return true;
};
export const AdminController = {
  unanswered: async (req: Request, res: Response) => {
    if (!checkKey(req, res)) return;
    res.json({ success: true, data: await AdminService.listUnanswered(String(req.query.clientKey || config.clientKey)) });
  },
  analytics: async (req: Request, res: Response) => {
    if (!checkKey(req, res)) return;
    res.json({ success: true, data: await AdminService.getAnalytics(String(req.query.clientKey || config.clientKey)) });
  },
  // V3 multi-store admin: list / create-update / deactivate client configs.
  // Responses are sanitised by the service — no plaintext client keys.
  clients: async (req: Request, res: Response) => {
    if (!checkKey(req, res)) return;
    const page = await ClientAdminService.listClientsPage({
        page: Number(req.query.page) || undefined, limit: Number(req.query.pageSize || req.query.limit) || undefined,
        search: String(req.query.q || req.query.search || "") || undefined });
      res.json({ success: true, data: page.items, total: page.total, page: page.page, pageSize: page.limit, counts: { total: page.total, returned: page.items.length },
        pagination: { page: page.page, pageSize: page.limit, limit: page.limit, total: page.total, totalPages: page.totalPages, hasMore: page.hasMore } });
  },
  upsertClient: async (req: Request, res: Response) => {
    if (!checkKey(req, res)) return;
    const b = (req.body || {}) as any;
    if (!b.clientKey) { res.status(400).json({ success: false, message: "clientKey is required" }); return; }
    try {
      const out = await ClientAdminService.upsertClient({ clientKey: String(b.clientKey), shopName: b.shopName, shopApiBaseUrl: b.shopApiBaseUrl,
        features: b.features, licenseStatus: b.licenseStatus, validUntil: b.validUntil, active: b.active, webcraftLicenceKey: b.webcraftLicenceKey });
      res.json({ success: true, data: out });
    } catch (e: any) {
      const st = typeof e?.status === "number" ? e.status : 500;
      if (st >= 500) console.error("[admin] error:", e?.stack || e);
      res.status(st).json({ success: false, code: e?.code, message: st >= 500 ? "Something went wrong on the server. Please try again; the error has been logged." : e?.message || "Request failed." });
    }
  },
  // V6 W-04: emergency break-glass pause/resume (max 24h, auto-expire, audited).
  breakGlassPause: async (req: Request, res: Response) => {
    if (!checkKey(req, res)) return;
    try {
      const b = (req.body || {}) as any;
      const out: any = await setBreakGlassPause(String(req.params.id), { hours: b.hours, reason: b.reason, actorType: isDeveloperRequest(req) ? "developer" : "admin", req });
      const { row, ...data } = out;
      res.json({ success: true, data });
    } catch (e: any) { const st = e instanceof PlatformError ? e.status : 500; if (st >= 500) console.error("[admin] error:", e?.stack || e); res.status(st).json({ success: false, message: st >= 500 ? "Something went wrong on the server. Please try again; the error has been logged." : e?.message || "Request failed." }); }
  },
  // Operator fallback: create/resend a client-portal invite for ONE client.
  // Primary path remains WebCraft provisioning; this never edits licence.
  portalInvite: async (req: Request, res: Response) => {
    if (!checkKey(req, res)) return;
    try {
      const b = (req.body || {}) as any;
      const id = String(req.params.id || "");
      const row: any = await (prisma as any).clientConfig.findUnique({ where: { id } }).catch(() => null)
        || await (prisma as any).clientConfig.findUnique({ where: { clientKey: id } }).catch(() => null);
      if (!row) { res.status(404).json({ success: false, message: "Client not found." }); return; }
      if (b.clientKey && String(b.clientKey) !== String(row.clientKey)) {
        res.status(403).json({ success: false, message: "Invite client does not match the selected client." }); return;
      }
      const role = String(b.role || "owner");
      // Owner update: preset password / username = sign in at once, no email dependency.
      if (b.defaultPassword || b.password || b.username) {
        const created: any = await createPortalUserWithPreset(String(row.clientKey),
          { ...b, role, invite: b.invite === true },
          { actorType: isDeveloperRequest(req) ? "developer" : "admin", req });
        const origin2 = `${req.protocol}://${req.get("host")}`;
        res.status(201).json({ success: true, data: { ...created,
          inviteUrl: created.invitePath ? origin2 + created.invitePath : null } });
        return;
      }
      const out: any = await createInvite(String(row.clientKey), String(b.email || ""), role, b.name ? String(b.name) : undefined);
      const invitePath = out.inviteToken ? `/portal?invite=${out.inviteToken}` : null;
      const origin = `${req.protocol}://${req.get("host")}`;
      await audit({ clientKey: String(row.clientKey), actorType: isDeveloperRequest(req) ? "developer" : "admin",
        action: out.alreadyActive ? "portal.invite.already_active" : "portal.invite.created",
        entity: "portalUser", entityId: out.user?.id || null,
        metadata: { email: out.user?.email, role, alreadyActive: !!out.alreadyActive }, ip: ipOf(req) });
      res.status(out.alreadyActive ? 200 : 201).json({ success: true, data: {
        user: out.user, alreadyActive: !!out.alreadyActive,
        invitePath, inviteUrl: invitePath ? origin + invitePath : null,
        inviteExpiresAt: out.inviteExpiresAt || null,
      }});
    } catch (e: any) {
      const st = e instanceof PortalError ? e.status : 500; if (st >= 500) console.error("[admin] error:", e?.stack || e); res.status(st).json({ success: false, code: e?.code, message: st >= 500 ? "Something went wrong on the server. Please try again; the error has been logged." : e?.message || "Request failed.", messageBn: e?.messageBn });
    }
  },
  portalUserResetPassword: async (req: Request, res: Response) => {
    if (!checkKey(req, res)) return;
    try {
      const b = (req.body || {}) as any;
      const id = String(req.params.id || "");
      const row: any = await (prisma as any).clientConfig.findUnique({ where: { id } }).catch(() => null)
        || await (prisma as any).clientConfig.findUnique({ where: { clientKey: id } }).catch(() => null);
      if (!row) { res.status(404).json({ success: false, code: "CLIENT_NOT_FOUND", message: "Client not found." }); return; }
      const out = await resetPortalUserPassword(String(row.clientKey), String(req.params.userId),
        b.defaultPassword ?? b.password ?? b.newPassword,
        { actorType: isDeveloperRequest(req) ? "developer" : "admin", req });
      res.json({ success: true, data: out });
    } catch (e: any) {
      const st = e instanceof PortalError ? e.status : 500;
      if (st >= 500) console.error("[admin] error:", e?.stack || e);
      res.status(st).json({ success: false, code: e?.code, message: st >= 500 ? "Something went wrong on the server. Please try again; the error has been logged." : e?.message || "Request failed.", messageBn: e?.messageBn });
    }
  },
  portalUsers: async (req: Request, res: Response) => {
    if (!checkKey(req, res)) return;
    const id = String(req.params.id || "");
    const row: any = await (prisma as any).clientConfig.findUnique({ where: { id } }).catch(() => null)
      || await (prisma as any).clientConfig.findUnique({ where: { clientKey: id } }).catch(() => null);
    if (!row) { res.status(404).json({ success: false, message: "Client not found." }); return; }
    const rows = await (prisma as any).portalUser.findMany({ where: { clientKey: String(row.clientKey) }, orderBy: { createdAt: "asc" } });
    res.json({ success: true, data: rows.map(userView) });
  },
  portalUserUpdate: async (req: Request, res: Response) => {
    if (!checkKey(req, res)) return;
    const id = String(req.params.id || ""); const b = (req.body || {}) as any;
    const row: any = await (prisma as any).clientConfig.findUnique({ where: { id } }).catch(() => null)
      || await (prisma as any).clientConfig.findUnique({ where: { clientKey: id } }).catch(() => null);
    if (!row) { res.status(404).json({ success: false, message: "Client not found." }); return; }
    if (!["active", "disabled"].includes(b.status)) { res.status(400).json({ success: false, message: "status must be active or disabled." }); return; }
    const out = await (prisma as any).portalUser.updateMany({ where: { id: String(req.params.userId), clientKey: String(row.clientKey) }, data: { status: b.status } });
    if (!out.count) { res.status(404).json({ success: false, message: "Portal user not found for this client." }); return; }
    if (b.status === "disabled") await (prisma as any).portalSession.updateMany({ where: { userId: String(req.params.userId), revokedAt: null }, data: { revokedAt: new Date() } }).catch(() => undefined);
    await audit({ clientKey: String(row.clientKey), actorType: isDeveloperRequest(req) ? "developer" : "admin", action: "portal.user.update", entity: "portalUser", entityId: String(req.params.userId), metadata: { status: b.status }, ip: ipOf(req) });
    const user = await (prisma as any).portalUser.findFirst({ where: { id: String(req.params.userId), clientKey: String(row.clientKey) } });
    res.json({ success: true, data: userView(user) });
  },
  breakGlassResume: async (req: Request, res: Response) => {
    if (!checkKey(req, res)) return;
    try {
      res.json({ success: true, data: await clearBreakGlassPause(String(req.params.id), { actorType: isDeveloperRequest(req) ? "developer" : "admin", req }) });
    } catch (e: any) { const st = e instanceof PlatformError ? e.status : 500; if (st >= 500) console.error("[admin] error:", e?.stack || e); res.status(st).json({ success: false, message: st >= 500 ? "Something went wrong on the server. Please try again; the error has been logged." : e?.message || "Request failed." }); }
  },
};
