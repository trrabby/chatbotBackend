/**
 * §18.10 PWA offline queue sync — server half.
 *
 * The frontend PWA queues DRAFT writes while offline (IndexedDB) and
 * replays them on reconnect. This module makes that replay safe:
 *
 *  - Every operation carries a CLIENT-GENERATED idempotency key. The
 *    processed key + request hash + result are stored
 *    (offline_sync_operations, 30-day retention). Replaying the same
 *    key with the same payload returns the stored result verbatim
 *    (status "replayed") and applies NO second write — a memory/reply
 *    draft is never duplicated, a settings draft never re-saved.
 *  - The same key with a DIFFERENT payload is 409
 *    IDEMPOTENCY_KEY_REUSED; a key still being processed is 409
 *    IDEMPOTENCY_IN_PROGRESS (retry shortly).
 *  - Draft kinds map to existing stores and can only ever create
 *    drafts: settings-draft = settings-registry draft autosave
 *    (secrets stripped, never stored), reply-draft = FAQ entry forced
 *    to "candidate" (approval stays online), memory-draft =
 *    KnowledgeEntry forced to "draft" (publishing stays online).
 *  - Optimistic concurrency: an update may carry baseVersion (the
 *    version token the client last saw). If the server row has moved
 *    on, the op is 409 VERSION_CONFLICT with serverVersion + the
 *    current server draft, and nothing is overwritten. The client
 *    resolves and retries with a NEW idempotency key.
 *  - Every outcome is audit-logged (offline_sync.*) without payload
 *    values (settings key NAMES only, never values/secrets).
 *
 * Storage pattern matches the rest of the codebase: Prisma/PostgreSQL
 * first; if the table is missing (migration not deployed yet) an
 * in-process store keeps dedupe working within the process.
 */
import { createHash, randomUUID } from "node:crypto";
import { prisma } from "../../../shared/prisma";
import { ClassifiedError, messageBnFor } from "../../../shared/errors";
import { audit } from "../Platform/platform.audit";
import { getRegistryDraft, saveRegistryDraft, type RegistryScope } from "../Settings/settings.registry";
import { KnowledgeBaseService, entryView } from "../KnowledgeBase/knowledgebase.service";
import { FaqStore, faqView } from "../Answering/answering.store";
import { getAnsweringSettings } from "../Answering/answering.settings";

const db = prisma as any;
export const OFFLINE_SYNC_KINDS = ["settings-draft", "reply-draft", "memory-draft"] as const;
export type OfflineSyncKind = (typeof OFFLINE_SYNC_KINDS)[number];
export const OFFLINE_SYNC_MAX_BATCH = 50;
const RETENTION_MS = 30 * 86400_000;

export interface OfflineSyncActor {
  actorType: "portal" | "owner";
  actorId: string;
  /** Portal: the bound client. Owner: null (per-op clientKey/scope). */
  clientKey: string | null;
  ip?: string | null;
}
export interface OfflineSyncOperationInput {
  idempotencyKey?: unknown;
  kind?: unknown;
  baseVersion?: unknown;
  payload?: unknown;
  queuedAt?: unknown;
  offlineQueued?: unknown;
}
export interface OfflineSyncOpResult {
  idempotencyKey: string;
  kind: string;
  status: "applied" | "replayed" | "conflict" | "rejected" | "error";
  httpStatus: number;
  version?: string | null;
  entityId?: string | null;
  result?: unknown;
  error?: { code: string; message: string; messageBn: string; serverVersion?: string | null; serverState?: unknown };
}

const actorScopeOf = (a: OfflineSyncActor): string =>
  a.actorType === "portal" ? `portal:${a.clientKey}:${a.actorId}` : `owner:${a.actorId}`;

/* ── canonical request hash ──────────────────────────────────────────── */
function stableStringify(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(",")}}`;
}
export const offlineRequestHash = (parts: unknown): string =>
  createHash("sha256").update(stableStringify(parts)).digest("hex");

/* ── processed-key store (Prisma first, in-memory fallback) ─────────── */
interface StoredOp {
  id: string; actorScope: string; idempotencyKey: string; requestHash: string;
  status: string; httpStatus: number | null; result: any; expiresAt: Date | string;
  [k: string]: unknown;
}
const memOps = new Map<string, StoredOp>();
export const __resetOfflineSyncForTests = (): void => { memOps.clear(); };
const memKey = (scope: string, key: string) => `${scope}\n${key}`;

async function findStored(scope: string, key: string): Promise<StoredOp | null> {
  const d = db?.offlineSyncOperation;
  if (d && typeof d.findUnique === "function") {
    try {
      const row = await d.findUnique({ where: { actorScope_idempotencyKey: { actorScope: scope, idempotencyKey: key } } });
      if (row) return row as StoredOp;
    } catch { /* table missing / DB down: memory below */ }
  }
  return memOps.get(memKey(scope, key)) || null;
}
/** Claim the key before applying. Returns the claim, or the existing row. */
async function claimStored(data: Record<string, unknown>): Promise<{ claim: StoredOp | null; existing: StoredOp | null }> {
  const scope = String(data.actorScope), key = String(data.idempotencyKey);
  const d = db?.offlineSyncOperation;
  if (d && typeof d.create === "function") {
    try {
      const row = await d.create({ data });
      return { claim: row as StoredOp, existing: null };
    } catch (e: any) {
      if (String(e?.code || "") === "P2002") {
        const existing = await findStored(scope, key);
        if (existing) return { claim: null, existing };
      }
      // DB/table unavailable: fall through to the in-process store.
    }
  }
  const k = memKey(scope, key);
  const existing = memOps.get(k);
  if (existing) return { claim: null, existing };
  const row: StoredOp = { id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...(data as any) };
  memOps.set(k, row);
  return { claim: row, existing: null };
}
async function finishStored(claim: StoredOp, patch: Record<string, unknown>): Promise<void> {
  Object.assign(claim, patch, { updatedAt: new Date() });
  const d = db?.offlineSyncOperation;
  if (d && typeof d.update === "function") {
    try { await d.update({ where: { id: claim.id }, data: patch }); return; } catch { /* memory copy already updated */ }
  }
  memOps.set(memKey(String(claim.actorScope), String(claim.idempotencyKey)), claim);
}
async function dropStored(claim: StoredOp): Promise<void> {
  memOps.delete(memKey(String(claim.actorScope), String(claim.idempotencyKey)));
  const d = db?.offlineSyncOperation;
  if (d && typeof d.delete === "function") {
    try { await d.delete({ where: { id: claim.id } }); } catch { /* best effort */ }
  }
}

/* ── version tokens ──────────────────────────────────────────────────── */
/** updatedAt#offlineVersion — offlineVersion guarantees the token moves
 *  even when two writes land in the same millisecond. */
export const versionTokenOf = (row: any): string =>
  `${row?.updatedAt ? new Date(row.updatedAt).toISOString() : ""}#${Number(row?.metadata?.offlineVersion) || 0}`;
const versionMatches = (base: string, row: any): boolean =>
  base === versionTokenOf(row) || base === (row?.updatedAt ? new Date(row.updatedAt).toISOString() : "");

class ConflictSignal extends Error {
  constructor(public serverVersion: string | null, public serverState: unknown) { super("version conflict"); }
}

/* ── per-kind appliers (drafts only — publish/approve stay online) ──── */
async function resolveClientKey(actor: OfflineSyncActor, payload: any): Promise<string> {
  if (actor.actorType === "portal") {
    const named = String(payload?.clientKey || "");
    if (named && named !== actor.clientKey)
      throw new ClassifiedError(403, "This portal account can only sync its own client's drafts.", "FORBIDDEN");
    return String(actor.clientKey);
  }
  const idOrKey = String(payload?.clientKey || payload?.clientId || "");
  if (!idOrKey) throw new ClassifiedError(400, "payload.clientKey is required for owner offline sync.", "OFFLINE_SYNC_INVALID");
  const row = await db.clientConfig.findUnique({ where: { id: idOrKey } }).catch(() => null)
    || await db.clientConfig.findUnique({ where: { clientKey: idOrKey } }).catch(() => null);
  if (!row) throw new ClassifiedError(404, "Client not found.", "CLIENT_NOT_FOUND");
  return String(row.clientKey);
}

async function applySettingsDraft(actor: OfflineSyncActor, baseVersion: string | null, payload: any) {
  const values = payload?.values;
  if (!values || typeof values !== "object" || Array.isArray(values))
    throw new ClassifiedError(400, "settings-draft payload.values must be an object of setting values.", "OFFLINE_SYNC_INVALID");
  let scope: RegistryScope = "client";
  let clientKey: string | undefined;
  if (actor.actorType === "owner" && String(payload?.scope || "").toLowerCase() === "platform") {
    scope = "platform";
  } else {
    clientKey = await resolveClientKey(actor, payload);
  }
  const current: any = await getRegistryDraft(scope, clientKey).catch(() => null);
  const currentVersion = Number(current?.version) || 0;
  if (baseVersion !== null && baseVersion !== "" && Number(baseVersion) !== currentVersion)
    throw new ConflictSignal(String(currentVersion), current);
  const saved = await saveRegistryDraft(scope, clientKey, values, {
    actorType: actor.actorType, actorId: actor.actorId, ip: actor.ip,
  });
  return {
    entityId: null, clientKey: clientKey || null, version: String(saved.version),
    result: { scope, clientKey: clientKey || null, savedKeys: saved.savedKeys, strippedSecretKeys: saved.strippedSecretKeys, savedAt: saved.savedAt, version: saved.version },
    auditMeta: { scope, savedKeys: saved.savedKeys, strippedSecretKeys: saved.strippedSecretKeys },
  };
}

async function applyMemoryDraft(actor: OfflineSyncActor, baseVersion: string | null, payload: any) {
  const clientKey = await resolveClientKey(actor, payload);
  const entryId = String(payload?.entryId || payload?.id || "");
  const input: any = {
    title: payload?.title, body: payload?.body ?? payload?.content,
    category: payload?.category, language: payload?.language, visibility: payload?.visibility,
    status: "draft", // forced: publishing is online-only
  };
  for (const k of Object.keys(input)) if (input[k] === undefined) delete input[k];
  if (!entryId) {
    const out = await KnowledgeBaseService.create(clientKey, { ...input, metadata: { offlineVersion: 1 } }, actor.actorId);
    return { entityId: out.entry.id, clientKey, version: out.entry.version, result: out, auditMeta: { created: true } };
  }
  const row = await db.knowledgeEntry.findFirst({ where: { id: entryId, clientKey } }).catch(() => null);
  if (!row) throw new ClassifiedError(404, "Memory entry not found for this client.", "MEMORY_ENTRY_NOT_FOUND");
  if (baseVersion !== null && baseVersion !== "" && !versionMatches(baseVersion, row))
    throw new ConflictSignal(versionTokenOf(row), entryView(row));
  const prevMeta = (row.metadata && typeof row.metadata === "object") ? row.metadata : {};
  const out = await KnowledgeBaseService.update(clientKey, entryId, {
    ...input, metadata: { ...prevMeta, offlineVersion: (Number(prevMeta.offlineVersion) || 0) + 1 },
  });
  if (!out) throw new ClassifiedError(404, "Memory entry not found for this client.", "MEMORY_ENTRY_NOT_FOUND");
  return { entityId: out.entry.id, clientKey, version: out.entry.version, result: out, auditMeta: { created: false } };
}

async function applyReplyDraft(actor: OfflineSyncActor, baseVersion: string | null, payload: any) {
  const clientKey = await resolveClientKey(actor, payload);
  const faqId = String(payload?.faqId || payload?.id || "");
  const settings = await getAnsweringSettings(clientKey);
  const input: any = {
    question: payload?.question, answer: payload?.answer, language: payload?.language,
    status: "candidate", // forced: approval is online-only
  };
  for (const k of Object.keys(input)) if (input[k] === undefined) delete input[k];
  if (!faqId) {
    const row = await FaqStore.create(clientKey, { ...input, metadata: { offlineVersion: 1 } }, actor.actorId, settings);
    const view = faqView(row, settings);
    return { entityId: view.id, clientKey, version: view.version, result: view, auditMeta: { created: true } };
  }
  const row = await FaqStore.get(clientKey, faqId);
  if (!row) throw new ClassifiedError(404, "FAQ entry not found for this client.", "NOT_FOUND");
  if (baseVersion !== null && baseVersion !== "" && !versionMatches(baseVersion, row))
    throw new ConflictSignal(versionTokenOf(row), faqView(row, settings));
  const prevMeta = (row.metadata && typeof row.metadata === "object") ? row.metadata : {};
  const updated = await FaqStore.update(clientKey, faqId, {
    ...input, metadata: { ...prevMeta, offlineVersion: (Number(prevMeta.offlineVersion) || 0) + 1 },
  }, actor.actorId, settings);
  if (!updated) throw new ClassifiedError(404, "FAQ entry not found for this client.", "NOT_FOUND");
  const view = faqView(updated, settings);
  return { entityId: view.id, clientKey, version: view.version, result: view, auditMeta: { created: false } };
}

interface AppliedDraft { entityId: string | null; clientKey: string | null; version: string; result: unknown; auditMeta: Record<string, unknown> }
const APPLIERS: Record<OfflineSyncKind, (a: OfflineSyncActor, b: string | null, p: any) => Promise<AppliedDraft>> = {
  "settings-draft": applySettingsDraft,
  "reply-draft": applyReplyDraft,
  "memory-draft": applyMemoryDraft,
};

/* ── one operation: dedupe → apply → store result → audit ───────────── */
export async function syncOfflineOperation(
  actor: OfflineSyncActor, raw: OfflineSyncOperationInput,
): Promise<OfflineSyncOpResult> {
  const idempotencyKey = String(raw?.idempotencyKey || "").trim();
  const kind = String(raw?.kind || "").trim();
  const baseVersion = raw?.baseVersion === undefined || raw?.baseVersion === null ? null : String(raw.baseVersion);
  const payload = (raw?.payload && typeof raw.payload === "object" && !Array.isArray(raw.payload))
    ? raw.payload as Record<string, unknown> : null;
  const rejected = (httpStatus: number, code: string, message: string): OfflineSyncOpResult => ({
    idempotencyKey, kind, status: "rejected", httpStatus,
    error: { code, message, messageBn: messageBnFor(code) },
  });
  if (!idempotencyKey || idempotencyKey.length > 200)
    return rejected(400, "IDEMPOTENCY_KEY_REQUIRED", "Each offline operation needs a client-generated idempotencyKey (max 200 chars).");
  if (!(OFFLINE_SYNC_KINDS as readonly string[]).includes(kind))
    return rejected(400, "OFFLINE_SYNC_INVALID", `kind must be one of ${OFFLINE_SYNC_KINDS.join(", ")}.`);
  if (!payload)
    return rejected(400, "OFFLINE_SYNC_INVALID", "payload must be an object.");

  const scope = actorScopeOf(actor);
  const requestHash = offlineRequestHash({ kind, baseVersion, payload });
  const auditBase = {
    clientKey: actor.clientKey, actorType: actor.actorType, actorId: actor.actorId,
    entity: "OfflineSyncOperation", ip: actor.ip || null,
  };
  const queuedAt = raw?.queuedAt ? new Date(String(raw.queuedAt)) : null;

  const { claim, existing } = await claimStored({
    actorScope: scope, actorType: actor.actorType, actorId: actor.actorId,
    clientKey: actor.clientKey, idempotencyKey, kind, requestHash,
    status: "processing", result: {}, baseVersion,
    queuedAt: queuedAt && !Number.isNaN(+queuedAt) ? queuedAt : null,
    expiresAt: new Date(Date.now() + RETENTION_MS),
  });

  if (existing) {
    const expired = existing.expiresAt && +new Date(existing.expiresAt) <= Date.now();
    if (!expired) {
      if (existing.requestHash !== requestHash) {
        void audit({ ...auditBase, action: "offline_sync.key_reused", entityId: idempotencyKey, metadata: { kind } });
        return { idempotencyKey, kind, status: "rejected", httpStatus: 409,
          error: { code: "IDEMPOTENCY_KEY_REUSED", message: "This idempotencyKey was already used with a different payload. Generate a new key for a new operation.", messageBn: messageBnFor("IDEMPOTENCY_KEY_REUSED") } };
      }
      if (existing.status === "processing") {
        return { idempotencyKey, kind, status: "error", httpStatus: 409,
          error: { code: "IDEMPOTENCY_IN_PROGRESS", message: "This operation is still being processed. Retry shortly with the same idempotencyKey.", messageBn: messageBnFor("IDEMPOTENCY_IN_PROGRESS") } };
      }
      const stored = (existing.result || {}) as OfflineSyncOpResult;
      void audit({ ...auditBase, action: "offline_sync.replayed", entityId: stored.entityId || idempotencyKey,
        metadata: { kind, idempotencyKey, originalStatus: stored.status, version: stored.version || null } });
      return { ...stored, status: stored.status === "applied" ? "replayed" : stored.status };
    }
    await dropStored(existing); // retention passed: key may be reused as new
    return syncOfflineOperation(actor, raw);
  }

  try {
    const applied = await APPLIERS[kind as OfflineSyncKind](actor, baseVersion, payload);
    const result: OfflineSyncOpResult = {
      idempotencyKey, kind, status: "applied", httpStatus: 200,
      version: applied.version, entityId: applied.entityId, result: applied.result,
    };
    await finishStored(claim!, {
      status: "completed", httpStatus: 200, result: result as any,
      entityId: applied.entityId, clientKey: applied.clientKey, resultVersion: applied.version,
    });
    void audit({ ...auditBase, clientKey: applied.clientKey, action: "offline_sync.applied",
      entityId: applied.entityId || idempotencyKey,
      metadata: { kind, idempotencyKey, version: applied.version, baseVersion, ...applied.auditMeta } });
    return result;
  } catch (e: any) {
    if (e instanceof ConflictSignal) {
      const result: OfflineSyncOpResult = {
        idempotencyKey, kind, status: "conflict", httpStatus: 409,
        error: { code: "VERSION_CONFLICT",
          message: "The server has a newer version of this draft. Review the server version, then retry with a new idempotencyKey.",
          messageBn: messageBnFor("VERSION_CONFLICT"),
          serverVersion: e.serverVersion, serverState: e.serverState ?? null },
      };
      await finishStored(claim!, { status: "conflict", httpStatus: 409, result: result as any, resultVersion: e.serverVersion });
      void audit({ ...auditBase, action: "offline_sync.conflict", entityId: idempotencyKey,
        metadata: { kind, idempotencyKey, baseVersion, serverVersion: e.serverVersion } });
      return result;
    }
    const status = typeof e?.status === "number" ? e.status : 500;
    if (status < 500) {
      // Deterministic rejection: store it so a replay returns the same
      // answer instead of re-running validation against changed state.
      const result = rejected(status, String(e?.code || "OFFLINE_SYNC_INVALID"), String(e?.message || "Offline operation rejected."));
      if (e?.messageBn) result.error!.messageBn = e.messageBn;
      await finishStored(claim!, { status: "rejected", httpStatus: status, result: result as any });
      void audit({ ...auditBase, action: "offline_sync.rejected", entityId: idempotencyKey,
        metadata: { kind, idempotencyKey, code: result.error!.code } });
      return result;
    }
    // Transient failure: release the claim so the client can retry the
    // same key once connectivity/server recovers.
    await dropStored(claim!);
    console.error("[offline-sync] operation failed:", e?.stack || e);
    return { idempotencyKey, kind, status: "error", httpStatus: 500,
      error: { code: "INTERNAL_ERROR", message: "Something went wrong on the server. Retry with the same idempotencyKey.", messageBn: messageBnFor("INTERNAL_ERROR") } };
  }
}

export async function syncOfflineBatch(
  actor: OfflineSyncActor, operations: OfflineSyncOperationInput[],
): Promise<OfflineSyncOpResult[]> {
  const out: OfflineSyncOpResult[] = [];
  for (const op of operations) out.push(await syncOfflineOperation(actor, op)); // sequential: queue order preserved
  return out;
}
