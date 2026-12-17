/**
 * V6 (C-01..C-03, A-01) — auth for channel/connector management endpoints.
 *
 * Two accepted callers (fail closed — neither configured nor presented = 401/503):
 *  A) Operator: header `x-admin-key` (or the existing `x-chatbot-admin-key`)
 *     equal to the server service key CHATBOT_ADMIN_KEY, or a valid developer session token.
 *     Operator may act for any clientKey; only the operator may use the
 *     manual Facebook token fallback.
 *  B) Portal: `Authorization: Bearer <portal session token>`. The raw token
 *     is never stored — we look up its SHA-256 hash in the PortalSession
 *     table (Worker A) and bind the request to that session's clientKey.
 *     Column names are probed defensively (tokenHash | sessionTokenHash |
 *     hash | token) so this module does not hard-depend on Worker A's exact
 *     schema; an expired/revoked session is refused.
 */
import crypto from "node:crypto";
import type { Request, Response } from "express";
import { prisma } from "../../../shared/prisma";
import { isDeveloperRequest } from "../Developer/dev.auth";

export interface ChannelAuth { via: "operator" | "portal"; clientKey?: string; role?: string }
export const channelAuthOf = (req: Request): ChannelAuth | undefined => (req as any).channelAuth;

const eq = (a: string, b: string): boolean => {
  const x = crypto.createHash("sha256").update(a).digest();
  const y = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(x, y);
};

export const sha256Hex = (s: string): string => crypto.createHash("sha256").update(s, "utf8").digest("hex");

async function portalSessionFor(token: string): Promise<any | null> {
  const table = (prisma as any).portalSession;
  if (!table?.findFirst) return null;
  const hash = sha256Hex(token);
  for (const field of ["tokenHash", "sessionTokenHash", "hash", "token"]) {
    try {
      const row = await table.findFirst({ where: { [field]: hash } });
      if (row) return row;
    } catch { /* column may not exist in Worker A's schema — try the next */ }
  }
  return null;
}

/** Returns the auth on success; on failure the error response is already sent and null is returned. */
export async function requireChannelAuth(req: Request, res: Response): Promise<ChannelAuth | null> {
  const adminKey = process.env.CHATBOT_ADMIN_KEY || "";
  const presented = String(req.header("x-admin-key") || req.header("x-chatbot-admin-key") || "");
  if (adminKey && presented && eq(presented, adminKey)) {
    const auth: ChannelAuth = { via: "operator" };
    (req as any).channelAuth = auth;
    return auth;
  }
  if (isDeveloperRequest(req)) {
    const auth: ChannelAuth = { via: "operator" };
    (req as any).channelAuth = auth;
    return auth;
  }
  const bearer = String(req.header("authorization") || "");
  if (bearer.toLowerCase().startsWith("bearer ")) {
    const token = bearer.slice(7).trim();
    if (token) {
      const session = await portalSessionFor(token).catch(() => null);
      if (session) {
        const expiresAt = session.expiresAt ? new Date(session.expiresAt).getTime() : 0;
        if (session.revokedAt || (expiresAt && expiresAt < Date.now())) {
          res.status(401).json({ success: false, message: "Portal session has expired. Please sign in again." });
          return null;
        }
        const auth: ChannelAuth = {
          via: "portal",
          clientKey: session.clientKey ? String(session.clientKey) : undefined,
          role: session.role ? String(session.role) : undefined,
        };
        (req as any).channelAuth = auth;
        return auth;
      }
    }
    res.status(401).json({ success: false, message: "Portal session could not be verified. Please sign in again." });
    return null;
  }
  if (!adminKey) {
    res.status(503).json({ success: false, message: "Channel management is not configured on this server. Set the server service key CHATBOT_ADMIN_KEY, or sign in through the client portal." });
    return null;
  }
  res.status(401).json({ success: false, message: "Provide the server service key (x-admin-key) or a portal session (Authorization: Bearer …)." });
  return null;
}

/**
 * Resolve the clientKey a management call may act on. Portal callers are
 * bound to their own client (a different requested key = 403); the operator
 * must name one. Returns null after sending the error response.
 */
export function boundChannelClientKey(req: Request, res: Response, requested?: unknown): string | null {
  const auth = channelAuthOf(req);
  const want = String(requested || "").trim();
  if (auth?.via === "portal") {
    if (!auth.clientKey) {
      res.status(403).json({ success: false, message: "This portal session is not bound to a client." });
      return null;
    }
    if (want && want !== auth.clientKey) {
      res.status(403).json({ success: false, message: "This portal session can only manage its own client's channels." });
      return null;
    }
    return auth.clientKey;
  }
  if (!want) {
    res.status(400).json({ success: false, message: "clientKey is required." });
    return null;
  }
  return want;
}
