/**
 * §18.10 offline-sync endpoints.
 *   POST /api/portal/offline-sync  (portal staff+; own client only)
 *   POST /api/dev/offline-sync     (owner; per-op clientKey/scope)
 * Body: { operations: [op, …] } (max 50, applied in order) or one op
 * { idempotencyKey, kind, baseVersion?, payload, queuedAt?,
 *   offlineQueued: true }.
 * Batch replies 200 with per-op results; a single-op request mirrors
 * the op's httpStatus (200 applied/replayed, 409 conflict/reused…).
 */
import { Request, Response } from "express";
import { errorBody, messageBnFor } from "../../../shared/errors";
import { principalOf } from "../Portal/portal.auth";
import { developerTokenOf, verifyDeveloperToken } from "../Developer/dev.auth";
import { ipOf } from "../Platform/platform.audit";
import {
  OFFLINE_SYNC_MAX_BATCH, syncOfflineBatch, type OfflineSyncActor,
} from "./offline-sync.service";

const handler = (actorOf: (req: Request) => OfflineSyncActor) =>
  async (req: Request, res: Response): Promise<void> => {
    try {
      const body = (req.body || {}) as any;
      const single = !Array.isArray(body.operations);
      const operations = single ? [body] : body.operations;
      if (!operations.length || operations.length > OFFLINE_SYNC_MAX_BATCH) {
        res.status(400).json({ success: false, code: "OFFLINE_SYNC_INVALID",
          message: `Send 1–${OFFLINE_SYNC_MAX_BATCH} operations per offline-sync request.`,
          messageBn: messageBnFor("OFFLINE_SYNC_INVALID") });
        return;
      }
      const results = await syncOfflineBatch(actorOf(req), operations);
      const summary = {
        applied: results.filter((r) => r.status === "applied").length,
        replayed: results.filter((r) => r.status === "replayed").length,
        conflict: results.filter((r) => r.status === "conflict").length,
        rejected: results.filter((r) => r.status === "rejected").length,
        error: results.filter((r) => r.status === "error").length,
      };
      if (single) {
        const r = results[0];
        res.status(r.httpStatus).json({ success: r.httpStatus < 400, data: r, ...(r.error ? { code: r.error.code, message: r.error.message, messageBn: r.error.messageBn } : {}) });
        return;
      }
      res.json({ success: true, data: { results, summary } });
    } catch (e: any) {
      if (!((e?.status || 500) < 500)) console.error("[offline-sync] error:", e?.stack || e);
      const { status, body } = errorBody(e); res.status(status).json(body);
    }
  };

export const portalOfflineSync = handler((req) => {
  const p = principalOf(req);
  return { actorType: "portal", actorId: p.userId, clientKey: p.clientKey, ip: ipOf(req) };
});
export const ownerOfflineSync = handler((req) => ({
  actorType: "owner",
  actorId: verifyDeveloperToken(developerTokenOf(req))?.sub || "owner",
  clientKey: null, ip: ipOf(req),
}));
