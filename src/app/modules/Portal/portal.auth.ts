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
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { NextFunction, Request, Response } from "express";
import { prisma } from "../../../shared/prisma";
import { hashPassword, verifyPassword } from "../Developer/dev.auth";
import { audit, ipOf } from "../Platform/platform.audit";

const db = prisma as any;
export { hashPassword, verifyPassword };
export const PORTAL_ROLES = ["owner", "staff", "viewer"] as const;
export type PortalRole = (typeof PORTAL_ROLES)[number];
export const sha256 = (s: string): string => createHash("sha256").update(String(s)).digest("hex");
export const newToken = (): string => randomBytes(32).toString("base64url");
export const normaliseEmail = (e: unknown): string => String(e || "").trim().toLowerCase();
export const isEmail = (e: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

export interface PortalPrincipal { userId: string; clientKey: string; email: string; name: string | null; role: PortalRole; status: string }
export const principalOf = (req: Request): PortalPrincipal => (req as any).portal as PortalPrincipal;
export const userView = (u: any) => ({
  id: String(u.id), clientKey: String(u.clientKey), email: u.email, name: u.name || null,
  role: u.role, status: u.status,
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
  if (!token) { res.status(401).json({ success: false, message: "Portal sign-in required." }); return; }
  try {
    const session = await db.portalSession.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!session || session.revokedAt || new Date(session.expiresAt).getTime() <= Date.now() || !session.user || session.user.status !== "active") {
      res.status(401).json({ success: false, message: "Portal session expired. Please sign in again." });
      return;
    }
    const user = session.user;
    (req as any).portal = { userId: String(user.id), clientKey: String(user.clientKey), email: user.email, name: user.name || null, role: user.role, status: user.status } as PortalPrincipal;
    (req as any).portalSessionId = String(session.id);
    // T-02: a portal principal is bound to its own client, full stop.
    const named = String(req.query.clientKey || (req.body as any)?.clientKey || "");
    if (named && named !== user.clientKey) {
      res.status(403).json({ success: false, message: "This portal account can only access its own client's data." });
      return;
    }
    void db.portalSession.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
    next();
  } catch {
    res.status(503).json({ success: false, message: "Portal is unavailable right now (database not ready)." });
  }
}

const rank = (r: string): number => (r === "owner" ? 3 : r === "staff" ? 2 : 1);
export const requirePortalRole = (min: PortalRole) => (req: Request, res: Response, next: NextFunction): void => {
  const p = principalOf(req);
  if (!p || rank(p.role) < rank(min)) {
    res.status(403).json({ success: false, message: `This action needs the portal ${min} role (you are ${p?.role || "signed out"}).` });
    return;
  }
  next();
};

/* ── login / invite / SSO ───────────────────────────────────────────────── */
export class PortalError extends Error { constructor(public status: number, message: string) { super(message); } }

const loginAttempts = new Map<string, { n: number; first: number; lockedUntil: number }>();
export const __resetPortalLoginGuard = (): void => loginAttempts.clear();
export async function portalLogin(emailRaw: string, password: string, req?: Request, clientKeyHint?: string) {
  const email = normaliseEmail(emailRaw);
  const guardKey = `${email}|${req ? ipOf(req) : ""}`;
  const attempt = loginAttempts.get(guardKey);
  if (attempt && attempt.lockedUntil > Date.now())
    throw new PortalError(429, `Too many sign-in attempts. Try again in ${Math.ceil((attempt.lockedUntil - Date.now()) / 60000)} minute(s).`);
  if (!isEmail(email) || !password) throw new PortalError(400, "Email and password are required.");
  const rows = await db.portalUser.findMany({ where: { email } }).catch(() => []);
  const matches = (rows || []).filter((u: any) => u.status === "active" && u.passwordHash && verifyPassword(String(password), u.passwordHash));
  const fail = () => {
    const now = Date.now();
    const a = !attempt || now - attempt.first > 15 * 60_000 ? { n: 0, first: now, lockedUntil: 0 } : attempt;
    a.n++; if (a.n >= 10) a.lockedUntil = now + 15 * 60_000;
    loginAttempts.set(guardKey, a);
    throw new PortalError(401, "Wrong email or password. If you were invited but have not set a password yet, open your invite link first.");
  };
  if (!matches.length) fail();
  let user = clientKeyHint ? matches.find((u: any) => String(u.clientKey) === String(clientKeyHint)) : matches.length === 1 ? matches[0] : null;
  if (!user) {
    if (clientKeyHint) fail();
    // Same email+password under several clients: password already verified,
    // so naming those clients leaks nothing new. No session yet.
    const keys = matches.map((u: any) => String(u.clientKey));
    const clients = await db.clientConfig.findMany({ where: { clientKey: { in: keys } } }).catch(() => []);
    const nameOf = (k: string) => (clients || []).find((c: any) => String(c.clientKey) === k)?.shopName || k;
    return { needsClientChoice: true, choices: matches.map((u: any) => ({ clientKey: String(u.clientKey), shopName: nameOf(String(u.clientKey)), role: u.role })) } as any;
  }
  loginAttempts.delete(guardKey);
  await db.portalUser.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }).catch(() => undefined);
  const session = await createPortalSession(user);
  void audit({ clientKey: String(user.clientKey), actorType: "portal", actorId: String(user.id), action: "portal.login", ip: req ? ipOf(req) : null });
  return { user: userView(user), ...session };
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
  return { user: userView(user), inviteToken: token as string | null, inviteExpiresAt: inviteExpiresAt.toISOString(), alreadyActive: false };
}

export async function acceptInvite(token: string, password: string, name?: string, req?: Request) {
  if (!token) throw new PortalError(400, "Invite token is required.");
  if (!password || String(password).length < 8) throw new PortalError(400, "Password must be at least 8 characters.");
  const user = await db.portalUser.findFirst({ where: { inviteTokenHash: sha256(token) } }).catch(() => null);
  if (!user || user.status === "disabled" || !user.inviteExpiresAt || new Date(user.inviteExpiresAt).getTime() <= Date.now())
    throw new PortalError(401, "This invite link is invalid or has expired. Ask for a new invite.");
  const next = await db.portalUser.update({
    where: { id: user.id },
    data: {
      passwordHash: hashPassword(String(password)), status: "active",
      inviteTokenHash: null, inviteExpiresAt: null, lastLoginAt: new Date(),
      ...(name ? { name: String(name).slice(0, 120) } : {}),
    },
  });
  const session = await createPortalSession(next);
  void audit({ clientKey: next.clientKey, actorType: "portal", actorId: String(next.id), action: "portal.invite.accepted", ip: req ? ipOf(req) : null });
  return { user: userView(next), ...session };
}

/** P-02: verify a WebCraft-signed SSO token. Pure except the nonce insert. */
export function parseSsoToken(token: string): { payload: any } {
  const secret = process.env.PORTAL_SSO_SECRET || "";
  if (!secret) throw new PortalError(503, "SSO is not configured on this server. Set PORTAL_SSO_SECRET.");
  const [body, sig] = String(token || "").split(".");
  if (!body || !sig) throw new PortalError(401, "Invalid SSO token.");
  const want = createHmac("sha256", secret).update(body).digest("base64url");
  if (sig.length !== want.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(want)))
    throw new PortalError(401, "Invalid SSO token signature.");
  let payload: any;
  try { payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); }
  catch { throw new PortalError(401, "Invalid SSO token payload."); }
  const expMs = typeof payload.exp === "number" ? (payload.exp < 1e12 ? payload.exp * 1000 : payload.exp) : NaN;
  if (!Number.isFinite(expMs) || expMs <= Date.now()) throw new PortalError(401, "SSO token has expired.");
  if (expMs > Date.now() + 15 * 60_000) throw new PortalError(401, "SSO token expiry is too far in the future (max 15 minutes).");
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
  if (seen) throw new PortalError(401, "SSO token has already been used.");
  try {
    await db.ssoNonce.create({ data: { nonce: String(payload.nonce), clientKey, email: payload.email, expiresAt: new Date(payload.expMs) } });
  } catch { throw new PortalError(401, "SSO token has already been used."); }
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
