/** V6 — audit trail writer (W-04). Best-effort: an audit failure must never
 *  break the action it records, but every sensitive platform action calls it.
 *  Phase 8: metadata is secret-redacted before storage AND on read (rows
 *  written before redaction stay safe to display), ipOf uses the trusted
 *  req.ip only, and the owner read paginates + filters server-side. */
import { prisma } from "../../../shared/prisma";
import { clientIp, redactSecrets } from "../../../shared/durable-state";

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
        metadata: redactSecrets(input.metadata || {}) as any,
        ip: input.ip || null,
        requestId: input.requestId || null,
      },
    });
  } catch { /* DB not migrated / down: the action itself already succeeded */ }
}

export interface AuditListQuery {
  clientKey?: string; actorType?: string; action?: string; actionPrefix?: string;
  entity?: string; search?: string; from?: string; to?: string;
  page?: number; limit?: number;
}
export interface AuditPage<T> { items: T[]; page: number; limit: number; total: number; totalPages: number; hasMore: boolean }

const auditView = (r: any) => ({
  id: String(r.id), clientKey: r.clientKey || null, actorType: r.actorType, actorId: r.actorId || null,
  action: r.action, entity: r.entity || null, entityId: r.entityId || null,
  metadata: redactSecrets(r.metadata || {}), ip: r.ip || null, requestId: r.requestId || null,
  createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
});

/** Owner audit read (GET /api/dev/audit): UNFILTERED by default — every
 *  action (client.*, licence.*, owner.*, portal.*, knowledge.*, memory.*,
 *  …), newest first. Phase 8 filters narrow it: clientKey / actorType /
 *  action (exact) / actionPrefix / entity / search (action, entity,
 *  entityId, actorType, actorId, clientKey) / from / to, with page+limit pagination (limit
 *  default 50, max 200). The memory-only view stays at
 *  GET /api/dev/memory/audit. */
export async function listAuditPage(q: AuditListQuery = {}): Promise<AuditPage<ReturnType<typeof auditView>>> {
  const limit = Math.min(200, Math.max(1, Math.floor(q.limit || 50)));
  const page = Math.max(1, Math.floor(q.page || 1));
  const where: Record<string, unknown> = {};
  if (q.clientKey) where.clientKey = q.clientKey;
  const actorType = String(q.actorType || "").trim().toLowerCase();
  if (actorType && actorType !== "all") where.actorType = actorType;
  const action = String(q.action || "").trim();
  if (action && action.toLowerCase() !== "all") where.action = action;
  else if (q.actionPrefix) where.action = { startsWith: q.actionPrefix };
  if (q.entity) where.entity = q.entity;
  const from = q.from ? new Date(q.from) : null;
  const to = q.to ? new Date(q.to) : null;
  if ((from && !Number.isNaN(from.getTime())) || (to && !Number.isNaN(to.getTime()))) {
    where.createdAt = {
      ...(from && !Number.isNaN(from.getTime()) ? { gte: from } : {}),
      ...(to && !Number.isNaN(to.getTime()) ? { lte: to } : {}),
    };
  }
  const search = String(q.search || "").trim();
  if (search) {
    where.OR = ["action", "entity", "entityId", "actorType", "actorId", "clientKey"].map((f) => ({
      [f]: { contains: search, mode: "insensitive" },
    }));
  }
  const delegate = (prisma as any).auditLog;
  const [rows, total] = await Promise.all([
    delegate.findMany({
      where, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit, take: limit,
    }),
    typeof delegate.count === "function"
      ? delegate.count({ where }).catch(() => null)
      : Promise.resolve(null),
  ]);
  const items = (rows || []).slice(0, limit).map(auditView);
  const totalN = typeof total === "number" ? total : (page - 1) * limit + items.length;
  return {
    items, page, limit, total: totalN,
    totalPages: Math.max(1, Math.ceil(totalN / limit)),
    hasMore: page * limit < totalN,
  };
}

/** Back-compat array form (existing callers/tests). */
export async function listAudit(q: AuditListQuery = {}) {
  return (await listAuditPage(q)).items;
}

/** Trusted client IP (Phase 8): Express req.ip under the trust-proxy
 *  setting, never the raw x-forwarded-for header (spoofable). */
export const ipOf = (req: any): string => clientIp(req);
