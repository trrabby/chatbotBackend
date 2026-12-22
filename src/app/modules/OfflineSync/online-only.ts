/**
 * §18.10 online-only guard.
 *
 * The PWA offline queue may only ever replay DRAFT writes through the
 * offline-sync endpoints (or the registry-draft autosave). Anything
 * else that arrives flagged as offline-queued — header
 * `x-offline-queued: 1` or body `offlineQueued`/`queuedOffline: true`
 * — is explicitly rejected 409 OFFLINE_QUEUED_NOT_ALLOWED, so a queued
 * licence/billing/channel/client/test action can never silently apply
 * late against changed server state. The category names which
 * online-only family the endpoint belongs to. Reads (GET/HEAD/OPTIONS)
 * are unaffected; unflagged requests pass through untouched.
 */
import { NextFunction, Request, Response } from "express";
import { messageBnFor } from "../../../shared/errors";
import { audit, ipOf } from "../Platform/platform.audit";

const truthy = (v: unknown): boolean =>
  v === true || v === 1 || ["1", "true", "yes"].includes(String(v ?? "").trim().toLowerCase());

export const isOfflineQueued = (req: Request): boolean =>
  truthy(req.header("x-offline-queued")) ||
  truthy((req.body as any)?.offlineQueued) ||
  truthy((req.body as any)?.queuedOffline) ||
  truthy((req.body as any)?.offline_queued);

const ALLOWED = [
  /\/offline-sync$/, // POST /api/portal|dev/offline-sync — the queue's door
  /\/settings-registry\/draft$/, // registry draft autosave (non-secret)
];

export type OnlineOnlyCategory = "licence" | "billing" | "channel" | "client" | "test" | "other";
export function onlineOnlyCategory(path: string, body: any): OnlineOnlyCategory {
  const p = path.toLowerCase();
  if (/license-sync|licence|license|break-glass/.test(p)) return "licence";
  if (/test-bot|\/test(-|\/|$)|test-email|test-ai|test-channel|test-webhook/.test(p)) return "test";
  if (/\/channels\/|channel|connector|whatsapp|facebook\/(oauth|manual-token)/.test(p)) return "channel";
  const keys = body && typeof body === "object" ? Object.keys(body).join(" ") : "";
  const values = body?.values && typeof body.values === "object" ? Object.keys(body.values).join(" ") : "";
  if (/billing|payment|subscription|monthly_?cap|rate_?limit/.test(`${p} ${keys} ${values}`.toLowerCase())) return "billing";
  if (/\/clients(\/|$)|portal\/users|portal-invite|own-client|provision/.test(p)) return "client";
  return "other";
}

export function onlineOnlyGuard(req: Request, res: Response, next: NextFunction): void {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) || !isOfflineQueued(req)) { next(); return; }
  const path = String(req.path || req.url || "").split("?")[0];
  if (ALLOWED.some((re) => re.test(path))) { next(); return; }
  const category = onlineOnlyCategory(path, req.body);
  void audit({
    clientKey: null, actorType: "system", actorId: null,
    action: "offline_sync.online_only_rejected", entity: "OnlineOnlyEndpoint", entityId: path,
    metadata: { category, method: req.method }, ip: ipOf(req),
  });
  res.status(409).json({
    success: false, code: "OFFLINE_QUEUED_NOT_ALLOWED", category, onlineOnly: true,
    message: `This ${category} action is online-only and cannot be queued offline. Reconnect and do it live.`,
    messageBn: messageBnFor("OFFLINE_QUEUED_NOT_ALLOWED"),
  });
}
