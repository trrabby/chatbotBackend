/** V6 — audit trail writer (W-04). Best-effort: an audit failure must never
 *  break the action it records, but every sensitive platform action calls it. */
import { prisma } from "../../../shared/prisma";

export interface AuditInput {
  clientKey?: string | null;
  actorType: "webcraft" | "owner" | "developer" | "admin" | "portal" | "system";
  actorId?: string | null;
  action: string;
  entity?: string | null;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  ip?: string | null;
  requestId?: string | null; // V7 correlation id
}

export async function audit(input: AuditInput): Promise<void> {
  try {
    await (prisma as any).auditLog.create({
      data: {
        clientKey: input.clientKey || null,
        actorType: input.actorType,
        actorId: input.actorId || null,
        action: input.action,
        entity: input.entity || null,
        entityId: input.entityId || null,
        metadata: (input.metadata || {}) as any,
        ip: input.ip || null,
        requestId: input.requestId || null,
      },
    });
  } catch { /* DB not migrated / down: the action itself already succeeded */ }
}

export interface AuditListQuery { clientKey?: string; limit?: number }

/** Owner audit read (GET /api/dev/audit): UNFILTERED — every action
 *  (client.*, licence.*, owner.*, portal.*, knowledge.*, memory.*, …),
 *  newest first. Optional clientKey narrows to one client; without it,
 *  owner-level rows with no clientKey (e.g. owner.login) are included.
 *  The memory-only view stays at GET /api/dev/memory/audit. */
export async function listAudit(q: AuditListQuery = {}) {
  const limit = Math.min(200, Math.max(1, Math.floor(q.limit || 50)));
  const rows = await (prisma as any).auditLog.findMany({
    where: q.clientKey ? { clientKey: q.clientKey } : {},
    orderBy: { createdAt: "desc" }, take: limit,
  });
  return rows.slice(0, limit).map((r: any) => ({
    id: String(r.id), clientKey: r.clientKey || null, actorType: r.actorType, actorId: r.actorId || null,
    action: r.action, entity: r.entity || null, entityId: r.entityId || null,
    metadata: r.metadata || {}, ip: r.ip || null, requestId: r.requestId || null,
    createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
  }));
}

export const ipOf = (req: any): string =>
  String(req?.header?.("x-forwarded-for") || req?.ip || "").split(",")[0].trim() || "unknown";
