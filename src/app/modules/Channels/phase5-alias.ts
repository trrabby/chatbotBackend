/**
 * Phase 5 finisher (26 Dec 2026) — dashboard alias endpoints reconciling
 * the frontend contract (chatbot-frontend lib/phase5-logic.ts) with the
 * backend canonical model (Channels/moderation.ts, Push, StockAlerts).
 * Licence keys: none.
 *
 * Frontend model: one global mode (off|approval|auto) + 5 rules
 * (spam|abuse|external-link|phone-number|competitor-mention), each
 * enabled + action (hide|delete) + keywords; queue approve = execute
 * the chosen action, reject = keep; audit + restore; stock status.
 * Backend model: per-rule mode (off|approval|hide|delete) for
 * spam|abuse|link|phone|competitor + word lists; decide approve = keep
 * visible, hide/delete/restore execute. This module translates both
 * ways — the canonical endpoints (/api/channels/facebook/moderation/*)
 * keep working unchanged.
 *
 * The dashboard shape is snapshotted (chatbot_settings
 * fb_moderation_dashboard_config) so turning the global mode off, or
 * approval mode, does not lose each rule's chosen hide/delete action.
 * If the canonical per-rule modes/words were changed elsewhere
 * (registry/canonical endpoint) and no longer match the snapshot, the
 * view is derived from the canonical state instead — never stale.
 *
 * Scopes: portal = bound client only (requirePortal + staff for
 * writes); owner = /api/dev/clients/:id (id or clientKey) behind
 * requireDeveloper. Cross-client ids resolve to 404 in decideModeration.
 */
import { Request, Response } from "express";
import { prisma } from "../../../shared/prisma";
import { ClassifiedError, errorBody } from "../../../shared/errors";
import { LicenseService } from "../License/license.service";
import { resolveSmtpConfig } from "../Email/email.service";
import { portalChannels } from "../Portal/portal-phase4";
import { listChannelsForClient } from "./store";
import {
  decideModeration, getModerationSettings, saveModerationSettings,
  type ModerationMode as BackendMode, type ModerationRule as BackendRule,
  type ModerationSettings,
} from "./moderation";

const db = prisma as any;
const iso = (v: any): string | null => (v ? new Date(v).toISOString() : null);

export type DashboardMode = "off" | "approval" | "auto";
export type DashboardAction = "hide" | "delete";
export interface DashboardRule {
  key: string; enabled: boolean; action: DashboardAction; keywords: string[];
}
export interface DashboardConfig { mode: DashboardMode; rules: DashboardRule[] }

const RULE_MAP: { key: string; backend: BackendRule; words?: "spamWords" | "abuseWords" | "competitorWords" }[] = [
  { key: "spam", backend: "spam", words: "spamWords" },
  { key: "abuse", backend: "abuse", words: "abuseWords" },
  { key: "external-link", backend: "link" },
  { key: "phone-number", backend: "phone" },
  { key: "competitor-mention", backend: "competitor", words: "competitorWords" },
];
const frontendKey = (backend: string): string =>
  RULE_MAP.find((r) => r.backend === backend)?.key || backend;
const SNAPSHOT_KEY = "fb_moderation_dashboard_config";

const cleanKeywords = (v: unknown): string[] => {
  const seen = new Set<string>(); const out: string[] = [];
  for (const part of Array.isArray(v) ? v : String(v ?? "").split(/[,\n;]+/)) {
    const w = String(part).trim().slice(0, 80);
    if (!w || seen.has(w.toLowerCase())) continue;
    seen.add(w.toLowerCase()); out.push(w);
    if (out.length >= 50) break;
  }
  return out;
};

function parseSnapshot(raw: unknown): DashboardConfig | null {
  try {
    const d = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!d || !["off", "approval", "auto"].includes(d.mode) || !Array.isArray(d.rules)) return null;
    const rules = RULE_MAP.map(({ key }) => {
      const r = d.rules.find((x: any) => x?.key === key) || {};
      return { key, enabled: r.enabled === true,
        action: (r.action === "delete" ? "delete" : "hide") as DashboardAction,
        keywords: cleanKeywords(r.keywords) };
    });
    return { mode: d.mode, rules };
  } catch { return null; }
}

async function loadSnapshot(clientKey: string): Promise<DashboardConfig | null> {
  const row = await db.chatbotSetting.findFirst({
    where: { clientKey, key: SNAPSHOT_KEY },
  }).catch(() => null);
  return row ? parseSnapshot(row.value) : null;
}

/** Canonical per-rule modes a dashboard config must produce. */
export function expectedBackendModes(cfg: DashboardConfig): Record<BackendRule, BackendMode> {
  const modes = {} as Record<BackendRule, BackendMode>;
  for (const { key, backend } of RULE_MAP) {
    const rule = cfg.rules.find((r) => r.key === key);
    modes[backend] = cfg.mode === "off" || !rule?.enabled ? "off"
      : cfg.mode === "approval" ? "approval" : rule.action;
  }
  return modes;
}

const sameWords = (a: string[], b: string[]): boolean => {
  const norm = (xs: string[]) => xs.map((x) => x.toLowerCase()).sort().join("\n");
  return norm(a) === norm(b);
};

/** Dashboard view of canonical settings (+ snapshot when it still matches). */
export function dashboardConfigFrom(
  settings: ModerationSettings, snapshot: DashboardConfig | null,
): DashboardConfig {
  if (snapshot) {
    const expected = expectedBackendModes(snapshot);
    const modesMatch = RULE_MAP.every(({ backend }) => expected[backend] === settings.modes[backend]);
    const wordsMatch = RULE_MAP.every(({ key, words }) => !words
      || sameWords(snapshot.rules.find((r) => r.key === key)?.keywords || [], settings[words]));
    if (modesMatch && wordsMatch) return snapshot;
  }
  const backendModes = RULE_MAP.map(({ backend }) => settings.modes[backend]);
  const mode: DashboardMode = backendModes.some((m) => m === "hide" || m === "delete") ? "auto"
    : backendModes.some((m) => m === "approval") ? "approval" : "off";
  return {
    mode,
    rules: RULE_MAP.map(({ key, backend, words }) => {
      const m = settings.modes[backend];
      const snap = snapshot?.rules.find((r) => r.key === key);
      return {
        key,
        enabled: m !== "off",
        action: (m === "hide" || m === "delete" ? m : snap?.action || "hide") as DashboardAction,
        keywords: words ? [...settings[words]] : [],
      };
    }),
  };
}

async function moderationCounts(clientKey: string) {
  const count = (status: string) =>
    db.fbCommentModeration.count({ where: { clientKey, status } }).catch(() => 0);
  const [pendingApproval, hidden, deleted, restored] = await Promise.all(
    ["pending", "hidden", "deleted", "restored"].map(count));
  return { pendingApproval, hidden, deleted, restored };
}

export async function dashboardModeration(clientKey: string) {
  const [settings, snapshot, counts, fbRows, licensed] = await Promise.all([
    getModerationSettings(clientKey),
    loadSnapshot(clientKey),
    moderationCounts(clientKey),
    listChannelsForClient(clientKey, "facebook").catch(() => []),
    LicenseService.isFeatureEnabled(clientKey, "chatbotMessenger")
      .catch(() => ({ enabled: false, reason: "licence check failed" })),
  ]);
  const cfg = dashboardConfigFrom(settings, snapshot);
  const fb = [...fbRows].sort((a, b) =>
    String(b.updatedAt).localeCompare(String(a.updatedAt)))[0] || null;
  return {
    ...cfg,
    pageConnected: !!fb && String(fb.status).toUpperCase() === "CONNECTED" && !!fb.tokenEncrypted,
    /* Honest unknown: pages_manage_engagement is requested at OAuth but
       Meta App Review decides it; only a real Graph hide/delete proves
       it, and its error lands in the audit. null = not proven either way. */
    moderationPermission: null as boolean | null,
    moderationPermissionNote:
      "Needs pages_manage_engagement + Meta App Review; proven only by a real hide/delete (failures appear in the audit).",
    licensed: licensed.enabled,
    licenceReason: licensed.enabled ? null : licensed.reason,
    counts,
    lastCheckedAt: iso((fb as any)?.updatedAt),
    checkedAt: new Date().toISOString(),
  };
}

export async function saveDashboardModeration(
  clientKey: string, body: any,
  actor: { actorType: "owner" | "portal"; actorId?: string | null },
) {
  const mode = String(body?.mode || "").toLowerCase();
  if (!["off", "approval", "auto"].includes(mode))
    throw new ClassifiedError(400, "mode must be off, approval or auto.", "MODERATION_MODE_INVALID");
  if (!Array.isArray(body?.rules))
    throw new ClassifiedError(400, "rules must be an array of the five moderation rules.", "MODERATION_RULES_INVALID");
  for (const r of body.rules) {
    if (!RULE_MAP.some(({ key }) => key === r?.key))
      throw new ClassifiedError(400,
        `Unknown moderation rule "${String(r?.key || "")}". Rules: ${RULE_MAP.map((x) => x.key).join(", ")}.`,
        "MODERATION_RULE_INVALID");
    if (r.action !== undefined && !["hide", "delete"].includes(String(r.action).toLowerCase()))
      throw new ClassifiedError(400, `Rule ${r.key}: action must be hide or delete.`, "MODERATION_ACTION_INVALID");
  }
  const cfg: DashboardConfig = {
    mode: mode as DashboardMode,
    rules: RULE_MAP.map(({ key }) => {
      const r = body.rules.find((x: any) => x?.key === key) || {};
      return { key, enabled: r.enabled === true,
        action: (String(r.action || "hide").toLowerCase() === "delete" ? "delete" : "hide") as DashboardAction,
        keywords: cleanKeywords(r.keywords) };
    }),
  };
  const competitor = cfg.rules.find((r) => r.key === "competitor-mention");
  if (cfg.mode !== "off" && competitor?.enabled && !competitor.keywords.length)
    throw new ClassifiedError(400,
      "The competitor rule is on but no competitor names are listed — add names, or it catches nothing.",
      "MODERATION_COMPETITOR_WORDS_REQUIRED");
  const wordsOf = (key: string) => cfg.rules.find((r) => r.key === key)?.keywords || [];
  await saveModerationSettings(clientKey, {
    modes: expectedBackendModes(cfg),
    spamWords: wordsOf("spam"), abuseWords: wordsOf("abuse"),
    competitorWords: wordsOf("competitor-mention"),
  }, actor);
  await db.chatbotSetting.upsert({
    where: { clientKey_key: { clientKey, key: SNAPSHOT_KEY } },
    create: { clientKey, key: SNAPSHOT_KEY, value: JSON.stringify(cfg),
      source: "moderation", updatedBy: actor.actorId || actor.actorType },
    update: { value: JSON.stringify(cfg), source: "moderation",
      updatedBy: actor.actorId || actor.actorType },
  }).catch(() => null);
  return dashboardModeration(clientKey);
}

/* ── queue / audit views ─────────────────────────────────────────────── */
const permalinkOf = (commentId: string): string =>
  /^[A-Za-z0-9_.-]+$/.test(commentId) ? `https://www.facebook.com/${commentId}` : "";

function queueView(r: any, snapshot: DashboardConfig | null) {
  const matched = Array.isArray(r.matchedRules) ? r.matchedRules : [];
  const firstRule = String(matched[0]?.rule || "");
  const snapAction = snapshot?.rules.find((x) => x.key === frontendKey(firstRule))?.action;
  return {
    id: String(r.id), commentId: r.commentId, message: r.message || "",
    authorName: r.senderName || "", postId: r.postId || null, postTitle: "",
    permalink: permalinkOf(String(r.commentId || "")),
    ruleKey: frontendKey(firstRule),
    matchedRules: matched.map((m: any) => frontendKey(String(m?.rule || ""))),
    proposedAction: (r.mode === "hide" || r.mode === "delete" ? r.mode : snapAction || "hide") as DashboardAction,
    status: r.status, createdAt: iso(r.createdAt),
  };
}

function auditView(r: any) {
  const matched = Array.isArray(r.matchedRules) ? r.matchedRules : [];
  const action = r.status === "approved" ? "keep"
    : r.status === "restored" ? "restore"
    : r.status === "hidden" ? "hide"
    : r.status === "deleted" ? "delete"
    : String(r.action || r.mode || "");
  return {
    id: String(r.id), commentId: r.commentId, message: r.message || "",
    authorName: r.senderName || "", postId: r.postId || null,
    permalink: permalinkOf(String(r.commentId || "")),
    ruleKey: frontendKey(String(matched[0]?.rule || "")),
    matchedRules: matched.map((m: any) => frontendKey(String(m?.rule || ""))),
    action, actor: r.actorType || "system", status: r.status,
    restorable: r.status === "hidden",
    error: r.error || "", createdAt: iso(r.decidedAt || r.updatedAt || r.createdAt),
  };
}

const pageArgs = (q: any) => {
  const page = Math.max(1, Math.floor(Number(q?.page) || 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(q?.pageSize || q?.limit) || 20)));
  return { page, pageSize, skip: (page - 1) * pageSize };
};

export async function dashboardQueue(clientKey: string, query: any) {
  const { page, pageSize, skip } = pageArgs(query);
  const [rows, total, snapshot] = await Promise.all([
    db.fbCommentModeration.findMany({
      where: { clientKey, status: "pending" },
      orderBy: { createdAt: "desc" }, skip, take: pageSize,
    }),
    db.fbCommentModeration.count({ where: { clientKey, status: "pending" } }).catch(() => 0),
    loadSnapshot(clientKey),
  ]);
  return { items: rows.map((r: any) => queueView(r, snapshot)), total, page, pageSize };
}

export async function dashboardAudit(clientKey: string, query: any) {
  const { page, pageSize, skip } = pageArgs(query);
  /* Audit = every decided/failed row (pending lives in the queue).
     Bounded scan, newest first — same bound as the canonical list. */
  const rows = await db.fbCommentModeration.findMany({
    where: { clientKey }, orderBy: { createdAt: "desc" }, take: 500,
  });
  const decided = rows.filter((r: any) => r.status !== "pending");
  return {
    items: decided.slice(skip, skip + pageSize).map(auditView),
    total: decided.length, page, pageSize,
  };
}

/* decideModeration throws AppError; reclassify so a Graph 502 keeps its
   honest message (errorBody masks unclassified 5xx) and 404/409 carry codes. */
async function decideClassified(
  clientKey: string, id: string, decision: "approve" | "hide" | "delete" | "restore",
  actor: { actorType: "owner" | "portal"; actorId?: string | null },
) {
  try { return await decideModeration(clientKey, id, decision, actor); }
  catch (e: any) {
    const status = Number(e?.statusCode || e?.status || 500);
    const code = status === 404 ? "MODERATION_ITEM_NOT_FOUND"
      : status === 409 ? "MODERATION_STATE_CONFLICT" : "MODERATION_GRAPH_FAILED";
    throw new ClassifiedError(status, String(e?.message || "Moderation decision failed."), code);
  }
}

/** Frontend approve = execute hide/delete; reject = keep (canonical approve). */
export async function decideDashboardQueue(
  clientKey: string, id: string, decision: "approve" | "reject", action: unknown,
  actor: { actorType: "owner" | "portal"; actorId?: string | null },
) {
  if (decision === "reject") {
    const row = await decideClassified(clientKey, id, "approve", actor);
    return { ...auditView(row), kept: true };
  }
  const act = String(action || "").toLowerCase();
  if (act && !["hide", "delete"].includes(act))
    throw new ClassifiedError(400, "action must be hide or delete.", "MODERATION_ACTION_INVALID");
  let chosen: DashboardAction = (act || "hide") as DashboardAction;
  if (!act) {
    const { items } = await dashboardQueue(clientKey, { page: 1, pageSize: 100 });
    chosen = items.find((i: any) => i.id === id)?.proposedAction || "hide";
  }
  const row = await decideClassified(clientKey, id, chosen, actor);
  return auditView(row);
}

export async function restoreDashboardAudit(
  clientKey: string, id: string,
  actor: { actorType: "owner" | "portal"; actorId?: string | null },
) {
  const row = await decideClassified(clientKey, id, "restore", actor);
  return auditView(row);
}

/* ── stock-alert status ──────────────────────────────────────────────── */
export async function stockAlertsStatus(clientKey: string) {
  const [rows, licensed, fbRows, waRows, smtp] = await Promise.all([
    db.stockAlertSubscription.findMany({
      where: { clientKey, deletedAt: null }, orderBy: { createdAt: "desc" }, take: 1000,
    }).catch(() => []),
    LicenseService.isFeatureEnabled(clientKey, "chatbotStockAlerts")
      .catch(() => ({ enabled: false, reason: "licence check failed" })),
    listChannelsForClient(clientKey, "facebook").catch(() => []),
    listChannelsForClient(clientKey, "whatsapp").catch(() => []),
    resolveSmtpConfig().catch(() => null),
  ]);
  const connected = (rs: any[]) => rs.some((r) =>
    String(r.status).toUpperCase() === "CONNECTED" && !!r.tokenEncrypted);
  const preferred = String(process.env.STOCK_ALERT_NOTIFY_CHANNEL || "auto").toLowerCase();
  const available = {
    email: !!smtp?.configured && smtp.enabled !== false,
    whatsapp: connected(waRows),
    messenger: connected(fbRows),
  };
  const delivery = {
    email: (preferred === "auto" || preferred === "log" || preferred === "email") && available.email,
    whatsapp: (preferred === "auto" || preferred === "log" || preferred === "whatsapp") && available.whatsapp,
    messenger: (preferred === "auto" || preferred === "log" || preferred === "messenger") && available.messenger,
  };
  const pendingRows = rows.filter((r: any) => !r.notified);
  const failedRows = pendingRows.filter((r: any) => r.lastError && (r.attemptCount || 0) > 0);
  const attempts = rows.map((r: any) => r.lastAttemptAt).filter(Boolean)
    .sort((a: any, b: any) => +new Date(b) - +new Date(a));
  const lastFailure = [...failedRows].sort((a: any, b: any) =>
    +new Date(b.lastAttemptAt || b.updatedAt || 0) - +new Date(a.lastAttemptAt || a.updatedAt || 0))[0];
  return {
    licensed: licensed.enabled,
    licenceReason: licensed.enabled ? null : licensed.reason,
    enabled: String(process.env.STOCK_ALERT_NOTIFY_ENABLED ?? "true").toLowerCase() !== "false",
    /* Failed sends stay pending (never false-notified), so pending
       includes failed; failed is the subset with a recorded error. */
    pending: pendingRows.length,
    sent: rows.filter((r: any) => r.notified).length,
    failed: failedRows.length,
    total: rows.length,
    lastRunAt: iso(attempts[0]),
    lastError: lastFailure?.lastError || "",
    delivery,
    recentFailures: failedRows.slice(0, 5).map((r: any) => ({
      productName: r.productName || r.productRef || "",
      channel: r.lastChannel || "", error: r.lastError || "",
      at: iso(r.lastAttemptAt || r.updatedAt),
    })),
    checkedAt: new Date().toISOString(),
  };
}

/* ── channel live status (owner mirror of the portal shape) ──────────── */
export async function channelsStatus(clientKey: string, base: string) {
  const data = await portalChannels(clientKey, base);
  return { ...data, checkedAt: new Date().toISOString() };
}

export const baseUrlOf = (req: Request): string =>
  (String(process.env.BACKEND_PUBLIC_URL || process.env.PUBLIC_BASE_URL || "")
    || `${req.protocol}://${req.get("host")}`)
    .replace(/\/+$/, "");

/** Owner :id may be the ClientConfig id or the clientKey (existing convention). */
export async function resolveClientKey(idOrKey: string): Promise<string> {
  const row = await db.clientConfig.findUnique({ where: { id: idOrKey } }).catch(() => null)
    || await db.clientConfig.findUnique({ where: { clientKey: idOrKey } }).catch(() => null);
  if (!row) throw new ClassifiedError(404, "Client not found.", "CLIENT_NOT_FOUND");
  return String(row.clientKey);
}

/** Route wrapper: classified errors, {success,data} envelope. */
export const phase5Wrap = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response) => {
    try {
      const data = await fn(req, res);
      if (!res.headersSent) res.json({ success: true, data });
    } catch (e: any) {
      if (!((e?.status || e?.statusCode || 500) < 500))
        console.error("[phase5] error:", e?.stack || e);
      const { status, body } = errorBody(e);
      res.status(status).json(body);
    }
  };
