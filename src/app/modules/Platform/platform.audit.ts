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

export const ipOf = (req: any): string =>
  String(req?.header?.("x-forwarded-for") || req?.ip || "").split(",")[0].trim() || "unknown";
