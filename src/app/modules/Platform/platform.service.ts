/**
 * V6 W-01/W-03/W-04 — WebCraft ↔ chatbot platform contract.
 *
 * WebCraft is OPTIONAL. This contract serves WebCraft-commanded clients
 * only (embedded product project or standalone chatbot project): WebCraft
 * provisions them (idempotently), pushes licences (/internal/license-sync)
 * and reads reports back. Admin-only clients never touch this contract.
 * Auth per commander: embedded = PARENT product project licence key (no
 * separate chatbot key/project), standalone = own chatbot project licence
 * key, both stored hashed per client. Admin-only = no key, refused here.
 * WEBCRAFT_LICENSE_KEY env is a deprecated legacy shared fallback only.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { NextFunction, Request, Response } from "express";
import { prisma } from "../../../shared/prisma";
import { commanderOf, hashLicenceKey, licenceKeySourceOf } from "../License/license.sync";
import { applyLicenseSync } from "../License/license.sync";
import { parseSyncBody, bookkeepingOf } from "../License/license.effective";
import { invalidateLicenseCache, LicenseService } from "../License/license.service";
import { monthlyUsed } from "../License/license.usage";
import { invalidateClientOverrides } from "../Settings/client.overrides";
import { createInvite } from "../Portal/portal.auth";
import { channelsStatus, licenceSummary } from "../Portal/portal.service";
import { KnowledgeBaseService } from "../KnowledgeBase/knowledgebase.service";
import { audit, ipOf } from "./platform.audit";
import { invalidateAllowedDomains, normaliseDomain } from "./public.guard";

const db = prisma as any;
export class PlatformError extends Error { constructor(public status: number, message: string, public code: string = "PLATFORM_ERROR") { super(message); } }
const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => { try { return await fn(); } catch { return fallback; } };
const safeEq = (a: string, b: string): boolean => {
  const x = createHash("sha256").update(a).digest(); const y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y);
};

/** Per-client bound key primary (parent/own project), legacy shared fallback
 *  only when unbound; admin-only refused; first-bind provision allowed when
 *  declared commander + presented key equals the key being bound. */
export const verifyPlatformKey = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const provided = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "").trim()
    || String(req.header("x-webcraft-licence-key") || req.header("x-webcraft-license-key") || "");
  const clientKey = String(req.params.clientKey || (req.body as any)?.clientKey || req.header("x-chatbot-client-key") || "");
  const projectId = String((req.body as any)?.webcraftProjectId || "");
  let row: any = null;
  if (clientKey) row = await safe(() => prisma.clientConfig.findUnique({ where: { clientKey } }), null);
  if (!row && projectId) row = await safe(() => db.clientConfig.findUnique({ where: { webcraftProjectId: projectId } }), null);
  if (row && commanderOf(row) === "admin-only") {
    res.status(403).json({ success: false, code: "ADMIN_ONLY_CLIENT", message: "Admin-only client — no licence key, managed in the Owner Console." }); return;
  }
  const hash = row?.config?.license?.webcraftKeyHash;
  if (hash) {
    if (provided && safeEq(hashLicenceKey(provided), String(hash))) { next(); return; }
    res.status(401).json({ success: false, code: "INVALID_LICENCE_KEY", message: "Invalid licence key for this client." }); return;
  }
  const legacy = process.env.WEBCRAFT_LICENSE_KEY || "";
  if (provided && legacy && safeEq(provided, legacy)) { next(); return; }
  // First bind: new embedded/standalone client, presented key is the parent/own
  // project key being bound (stored hashed). Owner can pre-bind in console instead.
  const declared = String((req.body as any)?.licenceCommander || "");
  const bindKey = String((req.body as any)?.webcraftLicenceKey || (req.body as any)?.parentLicenceKey || (req.body as any)?.licenceKey || "");
  if (!row && provided && bindKey && safeEq(provided, bindKey) && (declared === "embedded" || declared === "webcraft-standalone")) { next(); return; }
  if (!provided) { res.status(401).json({ success: false, code: "LICENCE_KEY_REQUIRED", message: "Licence key required: embedded = parent project key, standalone = own project key. WEBCRAFT_LICENSE_KEY env is only a deprecated legacy fallback." }); return; }
  res.status(401).json({ success: false, code: "INVALID_LICENCE_KEY", message: "Invalid licence key." });
};

const CLIENT_KEY_RE = /^[A-Za-z0-9_\-]{8,120}$/;
export const generateClientKey = (): string => `ck_${randomBytes(18).toString("base64url")}`;

export interface ProvisionInput {
  clientKey?: string; webcraftProjectId?: string; shopName?: string;
  shopApiBaseUrl?: string; allowedDomains?: string[]; connector?: Record<string, unknown>;
  ownerEmail?: string; ownerName?: string; owner?: { email?: string; name?: string };
  webcraftLicenceKey?: string; parentLicenceKey?: string; licenceKey?: string; licenceCommander?: string; licence?: Record<string, unknown>; license?: Record<string, unknown>;
  notes?: string;
}

/** W-01: idempotent provisioning. Identity resolution order:
 *  webcraftProjectId → clientKey → create. Re-calling with the same
 *  project id never creates a second client and never resets the licence
 *  (unless a licence payload is included, which is applied as a push). */
export async function provision(input: ProvisionInput, req?: Request) {
  const projectId = input.webcraftProjectId ? String(input.webcraftProjectId).slice(0, 120) : null;
  let row: any = null;
  if (projectId) row = await safe(() => db.clientConfig.findUnique({ where: { webcraftProjectId: projectId } }), null);
  if (!row && input.clientKey) {
    if (!CLIENT_KEY_RE.test(String(input.clientKey))) throw new PlatformError(400, "clientKey must be 8–120 letters, digits, - or _.", "CLIENT_KEY_INVALID");
    row = await safe(() => prisma.clientConfig.findUnique({ where: { clientKey: String(input.clientKey) } }), null);
  }
  const created = !row;
  const clientKey = row ? String(row.clientKey) : String(input.clientKey || generateClientKey());
  const allowedDomains = Array.isArray(input.allowedDomains)
    ? [...new Set(input.allowedDomains.map(normaliseDomain).filter(Boolean))]
    : undefined;
  const prevCfg = (row?.config && typeof row.config === "object" ? row.config : {}) as Record<string, any>;
  const commander = ["embedded", "webcraft-standalone"].includes(String(input.licenceCommander || ""))
    ? String(input.licenceCommander) : (row ? commanderOf(row) : "webcraft-standalone");
  const bindKey = input.webcraftLicenceKey || input.parentLicenceKey || input.licenceKey;
  const licenseCfg: Record<string, any> = {
    ...bookkeepingOf(row), managedBy: "webcraft",
    licenceKeySource: bindKey || row?.config?.license?.webcraftKeyHash ? (commander === "embedded" ? "parent-project" : "own-project") : "legacy-shared",
    ...(bindKey ? { webcraftKeyHash: hashLicenceKey(String(bindKey)) } : {}),
  };
  // Commander change or a different bound key invalidates the captured parent
  // snapshot (it described the previous parent licence).
  if ((row && commander !== commanderOf(row))
    || (bindKey && licenseCfg.webcraftKeyHash !== row?.config?.license?.webcraftKeyHash)) {
    delete licenseCfg.parentFeatures; delete licenseCfg.parentSource;
  }
  const ownerManaged = !!prevCfg.ownerManaged;
  const data: Record<string, any> = {
    ...(projectId ? { webcraftProjectId: projectId } : {}),
    // Owner-managed split: provision/push never overwrites owner identity/domain.
    ...(input.shopName && !ownerManaged ? { shopName: String(input.shopName).slice(0, 120) } : {}),
    ...(input.shopApiBaseUrl !== undefined && !ownerManaged ? { shopApiBaseUrl: input.shopApiBaseUrl ? String(input.shopApiBaseUrl).replace(/\/+$/, "") : null } : {}),
    ...(allowedDomains !== undefined && !ownerManaged ? { allowedDomains } : {}),
    ...(input.connector && typeof input.connector === "object" ? { connector: input.connector } : {}),
    licenceCommander: commander, config: { ...prevCfg, active: prevCfg.active !== false, license: licenseCfg, ...(input.connector && typeof input.connector === "object" ? { connector: input.connector } : {}), ...(input.notes ? { notes: String(input.notes).slice(0, 1000) } : {}) },
  };
  if (created) {
    row = await db.clientConfig.create({
      data: {
        clientKey, shopName: data.shopName || clientKey, shopApiBaseUrl: data.shopApiBaseUrl ?? null,
        features: {}, licenseStatus: "TRIAL", validUntil: null,
        allowedDomains: data.allowedDomains ?? [], connector: data.connector ?? null,
        webcraftProjectId: projectId, licenceCommander: commander, config: data.config,
      },
    });
  } else {
    row = await db.clientConfig.update({ where: { id: row.id }, data });
  }
  // Optional licence payload rides along as a normal WebCraft push.
  const licencePayload = input.licence || input.license;
  let licenceApplied = false;
  if (licencePayload && typeof licencePayload === "object") {
    const parsed = parseSyncBody({ ...licencePayload, clientKey });
    await applyLicenseSync(clientKey, parsed, "PUSH");
    licenceApplied = true;
    row = await safe(() => prisma.clientConfig.findUnique({ where: { clientKey } }), row);
  }
  // Owner invite (rotated on re-provision while still invited; an active
  // owner is left untouched and no token is returned).
  const ownerEmail = input.ownerEmail || input.owner?.email;
  let owner: any = null;
  if (ownerEmail) {
    const invite = await createInvite(clientKey, String(ownerEmail), "owner", input.ownerName || input.owner?.name);
    owner = {
      email: invite.user.email, status: invite.user.status, alreadyActive: invite.alreadyActive,
      inviteToken: invite.inviteToken,
      invitePath: invite.inviteToken ? `/portal?invite=${invite.inviteToken}` : null,
      inviteExpiresAt: (invite as any).inviteExpiresAt || null,
    };
  }
  invalidateLicenseCache(clientKey); invalidateClientOverrides(clientKey); invalidateAllowedDomains(clientKey);
  void audit({
    clientKey, actorType: "webcraft", action: created ? "platform.provision.create" : "platform.provision.update",
    entity: "ClientConfig", entityId: String(row.id),
    metadata: { webcraftProjectId: projectId, licenceApplied, ownerInvited: !!owner?.inviteToken },
    ip: req ? ipOf(req) : null,
  });
  return {
    clientKey, created, webcraftProjectId: row.webcraftProjectId || projectId,
    shopName: row.shopName || null, shopApiBaseUrl: row.shopApiBaseUrl || null,
    allowedDomains: row.allowedDomains ?? [], connector: row.connector ?? row.config?.connector ?? null,
    licenceApplied, licenceCommander: commander, licenceKeySource: licenseCfg.licenceKeySource, licence: await licenceSummary(clientKey),
    owner, portalPath: "/portal",
  };
}

/** W-03: report back to WebCraft — usage, health, leads, conversations,
 *  channels, knowledge. Read-only; contains no secrets or message bodies. */
export async function report(clientKey: string) {
  const row: any = await safe(() => prisma.clientConfig.findUnique({ where: { clientKey } }), null);
  if (!row) throw new PlatformError(404, "Unknown client.", "CLIENT_NOT_FOUND");
  const [used, cap, sessions, messages, leadsTotal, leadsByStatus, unansweredOpen, kb, channels, portalUsers, licence, dbOk] = await Promise.all([
    monthlyUsed(clientKey).catch(() => 0),
    LicenseService.getMessageCap(clientKey).catch(() => null),
    safe(() => prisma.chatSession.count({ where: { clientKey } }), 0),
    safe(() => prisma.chatMessage.count({ where: { session: { clientKey } } }), 0),
    safe(() => db.lead.count({ where: { clientKey } }), 0),
    safe(async () => Object.fromEntries((await db.lead.groupBy({ by: ["status"], where: { clientKey }, _count: { _all: true } })).map((g: any) => [g.status, g._count._all])), {} as Record<string, number>),
    safe(() => prisma.unansweredQuestion.count({ where: { clientKey, resolved: false } }), 0),
    KnowledgeBaseService.stats(clientKey),
    channelsStatus(clientKey),
    safe(() => db.portalUser.count({ where: { clientKey, status: "active" } }), 0),
    licenceSummary(clientKey),
    safe(async () => { await prisma.$queryRaw`SELECT 1`; return true; }, false),
  ]);
  const bk = bookkeepingOf(row);
  return {
    clientKey, webcraftProjectId: row.webcraftProjectId || null,
    shopName: row.shopName || null, shopApiBaseUrl: row.shopApiBaseUrl || null,
    allowedDomains: row.allowedDomains ?? [],
    generatedAt: new Date().toISOString(),
    health: {
      database: dbOk ? "ok" : "down",
      breakGlassUntil: row.breakGlassUntil ? new Date(row.breakGlassUntil).toISOString() : null,
      breakGlassActive: !!(row.breakGlassUntil && new Date(row.breakGlassUntil).getTime() > Date.now()),
      lastLicenceSyncAt: bk.lastSyncedAt || null, licenceSyncError: bk.syncError || null,
    },
    licence,
    usage: { messagesThisMonth: used, monthlyMessageCap: cap, sessions, messages },
    leads: { total: leadsTotal, byStatus: leadsByStatus },
    conversations: { sessions, messages, unansweredOpen },
    knowledge: kb, channels: channels.channels, channelsLicensed: channels.licensed,
    portalUsersActive: portalUsers,
  };
}

/* ── W-04 break-glass pause ─────────────────────────────────────────────── */
/** Emergency pause despite licence read-only: stops chat for the client for
 *  at most 24 hours, then auto-expires. Audited. Licence itself untouched —
 *  WebCraft's next push does not clear the pause; resume or expiry does. */
export async function setBreakGlassPause(idOrClientKey: string, opts: { hours?: number; reason?: string; actorType: "developer" | "admin"; actorId?: string; req?: Request }) {
  const row: any = await safe(() => prisma.clientConfig.findUnique({ where: { id: idOrClientKey } }), null)
    || await safe(() => prisma.clientConfig.findUnique({ where: { clientKey: idOrClientKey } }), null);
  if (!row) throw new PlatformError(404, "Client not found.", "CLIENT_NOT_FOUND");
  const requested = Number(opts.hours ?? 1);
  const hours = Math.min(24, Math.max(0.05, Number.isFinite(requested) ? requested : 1));
  const until = new Date(Date.now() + hours * 3600_000);
  const next = await db.clientConfig.update({ where: { id: row.id }, data: { breakGlassUntil: until } });
  invalidateLicenseCache(String(row.clientKey));
  void audit({
    clientKey: String(row.clientKey), actorType: opts.actorType, actorId: opts.actorId || null,
    action: "break_glass.pause", entity: "ClientConfig", entityId: String(row.id),
    metadata: { hours, clamped: requested > 24, until: until.toISOString(), reason: String(opts.reason || "").slice(0, 300) },
    ip: opts.req ? ipOf(opts.req) : null,
  });
  return { clientKey: String(row.clientKey), breakGlassUntil: until.toISOString(), hours, clampedToMax24h: requested > 24, reason: String(opts.reason || "") || null, row: next };
}
export async function clearBreakGlassPause(idOrClientKey: string, opts: { actorType: "developer" | "admin"; actorId?: string; req?: Request }) {
  const row: any = await safe(() => prisma.clientConfig.findUnique({ where: { id: idOrClientKey } }), null)
    || await safe(() => prisma.clientConfig.findUnique({ where: { clientKey: idOrClientKey } }), null);
  if (!row) throw new PlatformError(404, "Client not found.", "CLIENT_NOT_FOUND");
  await db.clientConfig.update({ where: { id: row.id }, data: { breakGlassUntil: null } });
  invalidateLicenseCache(String(row.clientKey));
  void audit({
    clientKey: String(row.clientKey), actorType: opts.actorType, actorId: opts.actorId || null,
    action: "break_glass.resume", entity: "ClientConfig", entityId: String(row.id),
    ip: opts.req ? ipOf(opts.req) : null,
  });
  return { clientKey: String(row.clientKey), breakGlassUntil: null };
}
