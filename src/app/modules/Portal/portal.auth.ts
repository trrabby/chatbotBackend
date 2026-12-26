/**
 * V6 P-01/P-02 — client portal authentication.
 *
 *  - Passwords: scrypt (same hash format as the developer login).
 *  - Sessions: opaque random token, only its SHA-256 hash stored; sent as
 *    `Authorization: Bearer …`, `x-portal-token`, or the httpOnly
 *    `portal_token` cookie (set on login for the same-origin portal page).
 *  - Roles: owner > staff > viewer. Viewer is read-only (test-bot allowed —
 *    it writes nothing); staff writes knowledge/settings/leads; owner also
 *    manages portal users.
 *  - SSO (P-02): WebCraft signs {clientKey,email,role,exp,nonce} with
 *    HMAC-SHA256 (PORTAL_SSO_SECRET) as base64url(payload).base64url(sig).
 *    Expiry enforced, nonce consumed once (sso_nonces replay guard).
 * Every authenticated request is bound to ONE clientKey (T-02): a portal
 * user can never name another client — a mismatched ?clientKey= is 403.
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { NextFunction, Request, Response } from "express";
import { prisma } from "../../../shared/prisma";
import { hashPassword, verifyPassword } from "../Developer/dev.auth";
import { audit, ipOf } from "../Platform/platform.audit";
import { loginLockedForDurable, noteLoginFailureDurable, noteLoginSuccessDurable } from "../../../shared/durable-state";
import { messageBnFor } from "../../../shared/errors";
import { config } from "../../../config";
import { notifyInviteEmail } from "../Email/email.service";
const inviteUrlFor = (token: string) =>
  `${(config.frontendUrl || "https://chatbot.webcraft.com.bd").replace(/\/+$/, "")}/portal?invite=${token}`;
const emailSummary = (r: any) => r ? { ok: !!r.ok, code: r.code, skipped: !!r.skipped, message: r.message } : null;

const db = prisma as any;
export { hashPassword, verifyPassword };
export const PORTAL_ROLES = ["owner", "staff", "viewer"] as const;
export type PortalRole = (typeof PORTAL_ROLES)[number];
export const sha256 = (s: string): string => createHash("sha256").update(String(s)).digest("hex");
export const newToken = (): string => randomBytes(32).toString("base64url");
export const normaliseEmail = (e: unknown): string => String(e || "").trim().toLowerCase();
export const isEmail = (e: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

export interface PortalPrincipal { userId: string; clientKey: string; email: string; username: string | null; name: string | null; role: PortalRole; status: string; mustChangePassword: boolean }
export const passwordMinLength = (): number => Math.min(64, Math.max(6, Number(process.env.PORTAL_PASSWORD_MIN_LENGTH || 8) || 8));
export const normaliseUsername = (u: unknown): string => String(u || "").trim().toLowerCase();
export const isUsername = (u: string): boolean => /^[a-z0-9][a-z0-9._-]{2,39}$/.test(u);
export const principalOf = (req: Request): PortalPrincipal => (req as any).portal as PortalPrincipal;
export const userView = (u: any) => ({
  id: String(u.id), clientKey: String(u.clientKey),
  email: u.email && !String(u.email).endsWith("@portal.local") ? u.email : null,
  username: u.username || null, name: u.name || null,
  role: u.role, status: u.status, mustChangePassword: !!u.mustChangePassword,
  lastLoginAt: u.lastLoginAt ? new Date(u.lastLoginAt).toISOString() : null,
  inviteExpiresAt: u.inviteExpiresAt ? new Date(u.inviteExpiresAt).toISOString() : null,
  createdAt: u.createdAt ? new Date(u.createdAt).toISOString() : undefined,
});

const sessionTtlMs = (): number =>
  Math.max(1, Number(process.env.PORTAL_SESSION_TTL_HOURS || 24) || 24) * 3600_000;

export async function createPortalSession(user: any): Promise<{ token: string; expiresAt: string }> {
  const token = newToken();
  const expiresAt = new Date(Date.now() + sessionTtlMs());
  await db.portalSession.create({
    data: { userId: user.id, clientKey: user.clientKey, tokenHash: sha256(token), expiresAt },
  });
  return { token, expiresAt: expiresAt.toISOString() };
}
export const setPortalCookie = (res: Response, token: string): void => {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `portal_token=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${Math.floor(sessionTtlMs() / 1000)}${secure}`);
};
const tokenOf = (req: Request): string => {
  const h = String(req.header("authorization") || "");
  if (h.toLowerCase().startsWith("bearer ")) return h.slice(7).trim();
  if (req.header("x-portal-token")) return String(req.header("x-portal-token"));
  const cookie = String(req.header("cookie") || "").split(";").map((s) => s.trim()).find((s) => s.startsWith("portal_token="));
  return cookie ? decodeURIComponent(cookie.slice("portal_token=".length)) : "";
};

export async function requirePortal(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = tokenOf(req);
  if (!token) { res.status(401).json({ success: false, code: "UNAUTHORIZED", message: "Portal sign-in required.", messageBn: messageBnFor("UNAUTHORIZED") }); return; }
  try {
    const session = await db.portalSession.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!session || session.revokedAt || new Date(session.expiresAt).getTime() <= Date.now() || !session.user || session.user.status !== "active") {
      res.status(401).json({ success: false, code: "UNAUTHORIZED", message: "Portal session expired. Please sign in again.", messageBn: messageBnFor("UNAUTHORIZED") });
      return;
    }
    const user = session.user;
    (req as any).portal = { userId: String(user.id), clientKey: String(user.clientKey), email: user.email, username: user.username || null, name: user.name || null, role: user.role, status: user.status, mustChangePassword: !!user.mustChangePassword } as PortalPrincipal;
    (req as any).portalSessionId = String(session.id);
    // T-02: a portal principal is bound to its own client, full stop.
    const named = String(req.query.clientKey || (req.body as any)?.clientKey || "");
    if (named && named !== user.clientKey) {
      res.status(403).json({ success: false, code: "FORBIDDEN", message: "This portal account can only access its own client's data.", messageBn: messageBnFor("FORBIDDEN") });
      return;
    }
    // Owner update: a preset/default password must be changed before any
    // portal API works — except me / change-password / logout.
    if (user.mustChangePassword) {
      const path = String((req as any).originalUrl || req.url || "").split("?")[0];
      const allowed = /(^|\/)portal\/(me|change-password|logout)$/.test(path) || /(^|\/)users\/me\/change-password$/.test(path);
      if (!allowed) {
        res.status(403).json({ success: false, code: "MUST_CHANGE_PASSWORD", mustChangePassword: true,
          message: "Change your preset password first, then the portal will open (POST /api/portal/change-password).",
          messageBn: messageBnFor("MUST_CHANGE_PASSWORD") });
        return;
      }
    }
    void db.portalSession.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
    next();
  } catch {
    res.status(503).json({ success: false, code: "SERVICE_UNAVAILABLE", message: "Portal is unavailable right now (database not ready).", messageBn: messageBnFor("SERVICE_UNAVAILABLE", "পোর্টাল এখন পাওয়া যাচ্ছে না — একটু পরে চেষ্টা করুন।") });
  }
}

const rank = (r: string): number => (r === "owner" ? 3 : r === "staff" ? 2 : 1);
export const requirePortalRole = (min: PortalRole) => (req: Request, res: Response, next: NextFunction): void => {
  const p = principalOf(req);
  if (!p || rank(p.role) < rank(min)) {
    res.status(403).json({ success: false, code: "FORBIDDEN", message: `This action needs the portal ${min} role (you are ${p?.role || "signed out"}).`, messageBn: messageBnFor("FORBIDDEN") });
    return;
  }
  next();
};

/* ── login / invite / SSO ───────────────────────────────────────────────── */
export class PortalError extends Error {
  public messageBn: string;
  constructor(public status: number, message: string, public code: string = "VALIDATION_ERROR", messageBn?: string) {
    super(message); this.messageBn = messageBn || messageBnFor(code);
  }
}

const loginAttempts = new Map<string, { n: number; first: number; lockedUntil: number }>();
export const __resetPortalLoginGuard = (): void => loginAttempts.clear();
// Phase 8: lockout is durable (rate_limit_buckets, scope portal-login) so
// it survives restart and is shared across instances; the map above is the
// DB-down fallback mirror.
const PORTAL_MAX_FAILS = 10, PORTAL_WINDOW_MS = 15 * 60_000;
export async function portalLogin(emailRaw: string, password: string, req?: Request, clientKeyHint?: string) {
  const identifier = String(emailRaw || "").trim().toLowerCase();
  const email = identifier;
  const guardKey = `${email}|${req ? ipOf(req) : ""}`;
  const attempt = loginAttempts.get(guardKey);
  const lockedSec = Math.max(
    attempt && attempt.lockedUntil > Date.now() ? Math.ceil((attempt.lockedUntil - Date.now()) / 1000) : 0,
    await loginLockedForDurable("portal-login", guardKey, PORTAL_MAX_FAILS).catch(() => 0));
  if (lockedSec > 0)
    throw new PortalError(429, `Too many sign-in attempts. Try again in ${Math.ceil(lockedSec / 60)} minute(s).`);
  if ((!isEmail(identifier) && !isUsername(identifier)) || !password)
    throw new PortalError(400, "Email and password are required (a username works instead of email).", "PORTAL_IDENTITY_REQUIRED");
  const rows = isEmail(identifier)
    ? await db.portalUser.findMany({ where: { email: identifier } }).catch(() => [])
    : await db.portalUser.findMany({ where: { username: identifier } }).catch(() => []);
  const matches = (rows || []).filter((u: any) => u.status === "active" && u.passwordHash && verifyPassword(String(password), u.passwordHash));
  const fail = async (): Promise<never> => {
    const now = Date.now();
    const a = !attempt || now - attempt.first > PORTAL_WINDOW_MS ? { n: 0, first: now, lockedUntil: 0 } : attempt;
    a.n++; if (a.n >= PORTAL_MAX_FAILS) a.lockedUntil = now + PORTAL_WINDOW_MS;
    loginAttempts.set(guardKey, a);
    await noteLoginFailureDurable("portal-login", guardKey, PORTAL_MAX_FAILS, PORTAL_WINDOW_MS).catch(() => undefined);
    throw new PortalError(401, "Wrong email/username or password. If you were invited but have not set a password yet, open your invite link first.", "INVALID_CREDENTIALS");
  };
  if (!matches.length) await fail();
  let user = clientKeyHint ? matches.find((u: any) => String(u.clientKey) === String(clientKeyHint)) : matches.length === 1 ? matches[0] : null;
  if (!user) {
    if (clientKeyHint) await fail();
    // Same email+password under several clients: password already verified,
    // so naming those clients leaks nothing new. No session yet.
    const keys = matches.map((u: any) => String(u.clientKey));
    const clients = await db.clientConfig.findMany({ where: { clientKey: { in: keys } } }).catch(() => []);
    const nameOf = (k: string) => (clients || []).find((c: any) => String(c.clientKey) === k)?.shopName || k;
    return { needsClientChoice: true, choices: matches.map((u: any) => ({ clientKey: String(u.clientKey), shopName: nameOf(String(u.clientKey)), role: u.role })) } as any;
  }
  loginAttempts.delete(guardKey);
  await noteLoginSuccessDurable("portal-login", guardKey).catch(() => undefined);
  await db.portalUser.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }).catch(() => undefined);
  const session = await createPortalSession(user);
  void audit({ clientKey: String(user.clientKey), actorType: "portal", actorId: String(user.id), action: "portal.login", ip: req ? ipOf(req) : null });
  return { user: userView(user), mustChangePassword: !!user.mustChangePassword, ...session };
}

/* ── owner update: preset-password portal users (no email dependency) ── */
/**
 * Verbal preset-password suggestion, e.g. Elite@Tiger4829! — Phase 0
 * truth/safety fix (26 Dec 2026): the old suggestion was DETERMINISTIC
 * (name/domain + date, reproducible by anyone who knew the shop and the
 * creation day). Now the shop word is only a verbal anchor; the rest is
 * crypto-random (random word + 4 digits + symbol, ~64 x 9000 x 4
 * combinations) and every call differs, so Regenerate really changes it.
 * Never derived from the licence key or any secret. Suggestion only:
 * the owner edits it before saving; the user must change it at first
 * login (mustChangePassword).
 */
const PRESET_WORDS = [
  "Tiger", "River", "Mango", "Falcon", "Lotus", "Harbor", "Cedar", "Comet",
  "Amber", "Breeze", "Copper", "Delta", "Ember", "Forest", "Garnet", "Haven",
  "Island", "Jasmine", "Kite", "Lagoon", "Meadow", "Nectar", "Ocean", "Palm",
  "Quartz", "Rain", "Saffron", "Tulip", "Umber", "Valley", "Willow", "Zephyr",
  "Anchor", "Bamboo", "Coral", "Dune", "Echo", "Flint", "Glacier", "Horizon",
  "Indigo", "Juniper", "Koel", "Lemon", "Monsoon", "Nimbus", "Onyx", "Pepper",
  "Quilt", "Ridge", "Sable", "Teak", "Urchin", "Velvet", "Walnut", "Yarrow",
  "Zeal", "Almond", "Birch", "Clover", "Dahlia", "Elm", "Fennel", "Ginger",
];
export function suggestPresetPassword(input: { domain?: string; name?: string; slug?: string; date?: Date } = {}): string {
  const raw = String(input.slug || input.domain || input.name || "client")
    .replace(/^https?:\/\//i, "").split("/")[0].split(".")[0]
    .replace(/[^a-zA-Z0-9]+/g, " ").trim().split(" ")[0] || "client";
  let word = raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
  if (word.length < 3) word = `${word}Shop`;
  const pick = PRESET_WORDS[randomInt(PRESET_WORDS.length)];
  const digits = String(randomInt(1000, 10000));
  const symbol = ["!", "#", "$", "%"][randomInt(4)];
  return `${word}@${pick}${digits}${symbol}`;
}
export function assertPresetPassword(password: unknown): string {
  const pw = String(password || "");
  if (!pw) throw new PortalError(400, "A preset defaultPassword is required (the owner sets it and tells the client verbally).", "PASSWORD_REQUIRED");
  if (pw.length < passwordMinLength())
    throw new PortalError(400, `Password must be at least ${passwordMinLength()} characters.`, "PASSWORD_TOO_SHORT");
  return pw;
}
export interface CreatePortalUserInput {
  email?: string; username?: string; name?: string; role?: string;
  defaultPassword?: string; password?: string; invite?: boolean;
}
/** Create (or, with invite:true, also invite) a portal user who can sign
 *  in immediately with the preset password and must change it first.
 *  Identity: email and/or username — email is NOT required. */
export async function createPortalUserWithPreset(clientKey: string, input: CreatePortalUserInput, actor?: { actorType: string; actorId?: string; req?: Request }) {
  const email = input.email ? normaliseEmail(input.email) : "";
  const username = input.username ? normaliseUsername(input.username) : "";
  const role = String(input.role || "owner");
  if (!email && !username) throw new PortalError(400, "Give an email and/or a username for the portal user.", "PORTAL_IDENTITY_REQUIRED");
  if (email && !isEmail(email)) throw new PortalError(400, "A valid email is required when email is given.", "PORTAL_EMAIL_INVALID");
  if (username && !isUsername(username)) throw new PortalError(400, "Username must be 3–40 chars: lowercase letters, digits, . _ - (starting with a letter/digit).", "PORTAL_USERNAME_INVALID");
  if (!(PORTAL_ROLES as readonly string[]).includes(role)) throw new PortalError(400, `role must be one of ${PORTAL_ROLES.join(", ")}.`, "VALIDATION_ERROR");
  const preset = assertPresetPassword(input.defaultPassword ?? input.password);
  const storedEmail = email || `${username}@portal.local`;
  const byEmail = await db.portalUser.findUnique({ where: { clientKey_email: { clientKey, email: storedEmail } } }).catch(() => null);
  const byUsername = username
    ? await db.portalUser.findFirst({ where: { clientKey, username } }).catch(() => null) : null;
  const existing = byEmail || byUsername;
  if (existing && existing.status === "active" && existing.passwordHash)
    throw new PortalError(409, "A portal user with this email/username already exists for this client. Use reset-password to set a new preset.", "PORTAL_USER_EXISTS");
  const inviteToken = input.invite ? newToken() : null;
  const inviteExpiresAt = inviteToken
    ? new Date(Date.now() + Math.max(1, Number(process.env.PORTAL_INVITE_TTL_HOURS || 168) || 168) * 3600_000) : null;
  const data: Record<string, unknown> = {
    email: storedEmail, username: username || existing?.username || null,
    name: input.name ? String(input.name).slice(0, 120) : existing?.name || null,
    role, status: "active", passwordHash: hashPassword(preset),
    mustChangePassword: true, passwordChangedAt: null,
    inviteTokenHash: inviteToken ? sha256(inviteToken) : null, inviteExpiresAt,
  };
  const user = existing
    ? await db.portalUser.update({ where: { id: existing.id }, data })
    : await db.portalUser.create({ data: { clientKey, ...data } });
  void audit({ clientKey, actorType: (actor?.actorType || "owner") as any, actorId: actor?.actorId || null,
    action: "portal.user.create_preset", entity: "PortalUser", entityId: String(user.id),
    metadata: { email: email || null, username: username || null, role, invite: !!inviteToken },
    ip: actor?.req ? ipOf(actor.req) : null });
  const inviteEmail = inviteToken && email
    ? emailSummary(await notifyInviteEmail({ clientKey, to: email, name: input.name, inviteUrl: inviteUrlFor(inviteToken),
        expiresAt: inviteExpiresAt?.toISOString() }, { actorType: actor?.actorType || "owner", actorId: actor?.actorId }).catch(() => null))
    : null;
  return { user: userView(user), mustChangePassword: true,
    inviteToken, invitePath: inviteToken ? `/portal?invite=${inviteToken}` : null,
    inviteUrl: inviteToken ? inviteUrlFor(inviteToken) : null, inviteEmail,
    inviteExpiresAt: inviteExpiresAt ? inviteExpiresAt.toISOString() : null };
}
/** Owner/portal-owner reset: new preset, must-change again, sessions revoked. */
export async function resetPortalUserPassword(clientKey: string, userId: string, presetRaw: unknown, actor?: { actorType: string; actorId?: string; req?: Request }) {
  const preset = assertPresetPassword(presetRaw);
  const user = await db.portalUser.findFirst({ where: { id: userId, clientKey } }).catch(() => null);
  if (!user) throw new PortalError(404, "Portal user not found for this client.", "PORTAL_USER_NOT_FOUND");
  const next = await db.portalUser.update({ where: { id: user.id }, data: {
    passwordHash: hashPassword(preset), mustChangePassword: true, passwordChangedAt: null, status: "active",
  } });
  await db.portalSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }).catch(() => undefined);
  void audit({ clientKey, actorType: (actor?.actorType || "owner") as any, actorId: actor?.actorId || null,
    action: "portal.user.password_reset_preset", entity: "PortalUser", entityId: String(user.id),
    ip: actor?.req ? ipOf(actor.req) : null });
  return { user: userView(next), mustChangePassword: true };
}
/** First-login change: validates current, clears the flag, revokes OTHER sessions. */
export async function changePortalPassword(userId: string, currentPassword: string, newPassword: string, keepSessionId?: string, req?: Request) {
  const user = await db.portalUser.findUnique({ where: { id: userId } }).catch(() => null)
    || await db.portalUser.findFirst({ where: { id: userId } }).catch(() => null);
  if (!user) throw new PortalError(404, "Portal user not found.", "PORTAL_USER_NOT_FOUND");
  if (!user.passwordHash || !verifyPassword(String(currentPassword || ""), user.passwordHash))
    throw new PortalError(401, "Current password did not match.", "CURRENT_PASSWORD_WRONG");
  const next = assertPresetPassword(newPassword);
  if (verifyPassword(next, user.passwordHash))
    throw new PortalError(400, "New password must be different from the preset/current password.", "PASSWORD_UNCHANGED");
  const updated = await db.portalUser.update({ where: { id: user.id }, data: {
    passwordHash: hashPassword(next), mustChangePassword: false, passwordChangedAt: new Date(),
    inviteTokenHash: null, inviteExpiresAt: null,
  } });
  const sessions = await db.portalSession.findMany({ where: { userId: user.id, revokedAt: null } }).catch(() => []);
  for (const s of sessions || []) {
    if (keepSessionId && String(s.id) === String(keepSessionId)) continue;
    await db.portalSession.update({ where: { id: s.id }, data: { revokedAt: new Date() } }).catch(() => undefined);
  }
  void audit({ clientKey: String(user.clientKey), actorType: "portal", actorId: String(user.id),
    action: "portal.password.changed", entity: "PortalUser", entityId: String(user.id), ip: req ? ipOf(req) : null });
  // Token contract (Phase 0): the CURRENT session is kept and NOT
  // rotated — the client must keep using the token it already has.
  // Other sessions are revoked above. token:null + sessionKept:true
  // say so explicitly so no client waits for a replacement token.
  return { user: userView(updated), mustChangePassword: false, changed: true,
    token: null as string | null, tokenRotated: false, sessionKept: true };
}

export async function createInvite(clientKey: string, emailRaw: string, role: string, name?: string) {
  const email = normaliseEmail(emailRaw);
  if (!isEmail(email)) throw new PortalError(400, "A valid email is required for the invite.");
  if (!(PORTAL_ROLES as readonly string[]).includes(role)) throw new PortalError(400, `role must be one of ${PORTAL_ROLES.join(", ")}.`);
  const token = newToken();
  const inviteExpiresAt = new Date(Date.now() + Math.max(1, Number(process.env.PORTAL_INVITE_TTL_HOURS || 168) || 168) * 3600_000);
  const existing = await db.portalUser.findUnique({ where: { clientKey_email: { clientKey, email } } }).catch(() => null);
  if (existing?.status === "active") return { user: userView(existing), inviteToken: null as string | null, alreadyActive: true };
  const data = { role, name: name ? String(name).slice(0, 120) : existing?.name || null, status: "invited", inviteTokenHash: sha256(token), inviteExpiresAt };
  const user = existing
    ? await db.portalUser.update({ where: { id: existing.id }, data })
    : await db.portalUser.create({ data: { clientKey, email, ...data } });
  const inviteEmail = emailSummary(await notifyInviteEmail({ clientKey, to: email, name, inviteUrl: inviteUrlFor(token),
    expiresAt: inviteExpiresAt.toISOString() }).catch(() => null));
  return { user: userView(user), inviteToken: token as string | null, invitePath: `/portal?invite=${token}`,
    inviteUrl: inviteUrlFor(token), inviteEmail, inviteExpiresAt: inviteExpiresAt.toISOString(), alreadyActive: false };
}

export async function acceptInvite(token: string, password: string, name?: string, req?: Request) {
  if (!token) throw new PortalError(400, "Invite token is required.");
  if (!password || String(password).length < passwordMinLength()) throw new PortalError(400, `Password must be at least ${passwordMinLength()} characters.`, "PASSWORD_TOO_SHORT");
  const user = await db.portalUser.findFirst({ where: { inviteTokenHash: sha256(token) } }).catch(() => null);
  if (!user || user.status === "disabled" || !user.inviteExpiresAt || new Date(user.inviteExpiresAt).getTime() <= Date.now())
    // Classified so the client can clear the stored invite and fall back
    // to normal login instead of hijacking it (Phase 0).
    throw new PortalError(401, "This invite link is invalid or has expired. Ask for a new invite.", "INVITE_INVALID_OR_EXPIRED");
  // Atomic single-use claim: only the request that still sees the token
  // hash wins; a replay/concurrent accept matches 0 rows and is refused.
  const claimed = await db.portalUser.updateMany({
    where: { id: user.id, inviteTokenHash: sha256(token) },
    data: {
      passwordHash: hashPassword(String(password)), status: "active", mustChangePassword: false, passwordChangedAt: new Date(),
      inviteTokenHash: null, inviteExpiresAt: null, lastLoginAt: new Date(),
      ...(name ? { name: String(name).slice(0, 120) } : {}),
    },
  }).catch(() => null);
  if (!claimed || claimed.count !== 1)
    throw new PortalError(401, "This invite link is invalid or has expired. Ask for a new invite.", "INVITE_INVALID_OR_EXPIRED");
  const next = await db.portalUser.findUnique({ where: { id: user.id } }).catch(() => null) || user;
  const session = await createPortalSession(next);
  void audit({ clientKey: next.clientKey, actorType: "portal", actorId: String(next.id), action: "portal.invite.accepted", ip: req ? ipOf(req) : null });
  return { user: userView(next), mustChangePassword: false, ...session };
}

/** P-02: verify a WebCraft-signed SSO token. Pure except the nonce insert. */
export function parseSsoToken(token: string): { payload: any } {
  const secret = process.env.PORTAL_SSO_SECRET || "";
  if (!secret) throw new PortalError(503, "SSO is not configured on this server. Set PORTAL_SSO_SECRET.", "SSO_NOT_CONFIGURED");
  const [body, sig] = String(token || "").split(".");
  if (!body || !sig) throw new PortalError(401, "Invalid SSO token.", "SSO_TOKEN_INVALID");
  const want = createHmac("sha256", secret).update(body).digest("base64url");
  if (sig.length !== want.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(want)))
    throw new PortalError(401, "Invalid SSO token signature.", "SSO_TOKEN_INVALID");
  let payload: any;
  try { payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); }
  catch { throw new PortalError(401, "Invalid SSO token payload.", "SSO_TOKEN_INVALID"); }
  const expMs = typeof payload.exp === "number" ? (payload.exp < 1e12 ? payload.exp * 1000 : payload.exp) : NaN;
  if (!Number.isFinite(expMs) || expMs <= Date.now()) throw new PortalError(401, "SSO token has expired.", "SSO_TOKEN_EXPIRED");
  if (expMs > Date.now() + 15 * 60_000) throw new PortalError(401, "SSO token expiry is too far in the future (max 15 minutes).", "SSO_TOKEN_INVALID");
  if (!payload.clientKey || !isEmail(normaliseEmail(payload.email)) || !payload.nonce)
    throw new PortalError(401, "SSO token must carry clientKey, email and nonce.");
  return { payload: { ...payload, email: normaliseEmail(payload.email), expMs } };
}
/** Helper for WebCraft/tests to mint a token exactly as verified above. */
export function signSsoToken(payload: Record<string, unknown>, secret = process.env.PORTAL_SSO_SECRET || ""): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}

export async function portalSso(token: string, req?: Request) {
  const { payload } = parseSsoToken(token);
  const clientKey = String(payload.clientKey);
  const role: PortalRole = (PORTAL_ROLES as readonly string[]).includes(payload.role) ? payload.role : "staff";
  // Replay guard: explicit check + the unique nonce insert (race-safe).
  const seen = await db.ssoNonce.findUnique({ where: { nonce: String(payload.nonce) } }).catch(() => null);
  if (seen) throw new PortalError(401, "SSO token has already been used.", "SSO_TOKEN_REPLAYED");
  try {
    await db.ssoNonce.create({ data: { nonce: String(payload.nonce), clientKey, email: payload.email, expiresAt: new Date(payload.expMs) } });
  } catch { throw new PortalError(401, "SSO token has already been used.", "SSO_TOKEN_REPLAYED"); }
  // A signed token from WebCraft is authority enough to ensure the tenant row
  // exists (licence still arrives by push; an unsynced client stays locked).
  try {
    const row = await prisma.clientConfig.findUnique({ where: { clientKey } });
    if (!row) await prisma.clientConfig.create({ data: { clientKey, shopName: payload.shopName ? String(payload.shopName).slice(0, 120) : clientKey, features: {}, licenseStatus: "TRIAL", config: { active: true, license: { managedBy: "webcraft" } } as any } });
  } catch { /* user creation below is the critical path */ }
  const existing = await db.portalUser.findUnique({ where: { clientKey_email: { clientKey, email: payload.email } } }).catch(() => null);
  if (existing?.status === "disabled") throw new PortalError(403, "This portal account is disabled.");
  const user = existing
    ? await db.portalUser.update({ where: { id: existing.id }, data: { status: "active", role, lastLoginAt: new Date(), ...(payload.name ? { name: String(payload.name).slice(0, 120) } : {}) } })
    : await db.portalUser.create({ data: { clientKey, email: payload.email, role, status: "active", name: payload.name ? String(payload.name).slice(0, 120) : null, lastLoginAt: new Date() } });
  const session = await createPortalSession(user);
  void audit({ clientKey, actorType: "webcraft", actorId: payload.email, action: "portal.sso", ip: req ? ipOf(req) : null });
  return { user: userView(user), ...session };
}
