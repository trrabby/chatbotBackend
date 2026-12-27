/**
 * Phase 4 — Portal completeness (checklist rows 21, 40, 51, 52, 53, 6, 22):
 * inbox tabs + lead detail/status/assign/note/export + conversation thread +
 * unanswered→FAQ candidate, portal channel connect/disconnect/test
 * (Facebook Page + WhatsApp number), memory document upload/list/delete/
 * reindex + website-source manager, paginated memory lists.
 *
 * Everything is bound to the portal session's clientKey (requirePortal);
 * no handler accepts a clientKey from the request. Errors are classified
 * ({success:false, code, message, messageBn}); writes are audited.
 * Channel tokens are encrypted at rest via Channels/crypto (existing
 * mechanism) and are NEVER returned — page/number ids are masked.
 */
import { Request, Response } from "express";
import multer from "multer";
import { config } from "../../../config";
import { prisma } from "../../../shared/prisma";
import { ClassifiedError, errorBody } from "../../../shared/errors";
import { audit, ipOf } from "../Platform/platform.audit";
import { principalOf } from "./portal.auth";
import { LicenseService } from "../License/license.service";
import { monthlyUsed } from "../License/license.usage";
import { facebookGate, whatsappGate } from "../Channels/channels.service";
import { channelActivityLog } from "../Channels/activity";
import { isChannelEncryptionConfigured } from "../Channels/crypto";
import { graphRequest } from "../Channels/graph";
import { ChannelKind, ChannelRow, channelToken, listChannelsForClient, upsertChannel } from "../Channels/store";
import {
  entryView, extractUploadText, indexEntry, KbError, KnowledgeBaseService,
  retrieveKnowledge, setConversionStatus,
} from "../KnowledgeBase/knowledgebase.service";
import { MemorySourceService, refreshSource, runWebsiteImport, assertApprovedDomain, assertUrlSafe } from "../KnowledgeBase/website.crawl";
import { FaqStore, faqView, normalizeQuestion } from "../Answering/answering.store";
import { getAnsweringSettings } from "../Answering/answering.settings";
import { answerUnansweredQuestion, deleteUnansweredQuestion } from "../Answering/unanswered-learn";

const db = prisma as any;
const iso = (v: any): string | null => (v ? new Date(v).toISOString() : null);
const baseUrlOf = (req: Request): string =>
  (config.backendPublicUrl || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");

export const parsePage = (q: any): { page: number; pageSize: number; skip: number } => {
  const page = Math.max(1, Math.floor(Number(q?.page) || 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(q?.pageSize || q?.limit) || 20)));
  return { page, pageSize, skip: (page - 1) * pageSize };
};
const contains = (search: string) => ({ contains: search, mode: "insensitive" });

/* ── inbox: leads / conversations / unanswered ─────────────────────────── */
export const LEAD_STATUSES = ["NEW", "CONTACTED", "CONVERTED", "CLOSED"] as const;
export const leadView = (r: any) => ({
  id: String(r.id), type: "lead" as const, clientKey: String(r.clientKey),
  name: r.name || "", phone: r.phone || "", email: r.email || "",
  address: r.address || null, channel: r.channel || "web", source: r.source || null,
  productInterest: r.productInterest || null, optIn: r.optIn !== false,
  status: String(r.status || "NEW"), assignedTo: r.assignedTo || null,
  note: r.note || null, linkedOrderRef: r.linkedOrderRef || null,
  lastContactedAt: iso(r.lastContactedAt),
  createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt),
});
const leadWhere = (clientKey: string, search: string, status: string) => ({
  clientKey, deletedAt: null,
  ...(status ? { status } : {}),
  ...(search ? { OR: ["name", "phone", "email", "productInterest", "source", "assignedTo", "note"].map((f) => ({ [f]: contains(search) })) } : {}),
});
const convWhere = (clientKey: string, search: string, status: string) => ({
  clientKey, deletedAt: null,
  ...(status ? { status } : {}),
  ...(search ? { OR: [
    { visitorId: contains(search) }, { userId: contains(search) }, { channel: contains(search) },
    { messages: { some: { content: contains(search) } } },
  ] } : {}),
});
const unansweredWhere = (clientKey: string, search: string, status: string) => ({
  clientKey, deletedAt: null,
  ...(status === "open" ? { resolved: false } : status ? { resolved: true } : {}),
  ...(search ? { OR: [{ question: contains(search) }, { intent: contains(search) }] } : {}),
});
export const unansweredView = (r: any) => ({
  id: String(r.id), type: "unanswered" as const, clientKey: String(r.clientKey),
  sessionId: r.sessionId || null, question: r.question, intent: r.intent || null,
  resolved: !!r.resolved, handled: !!r.resolved,
  status: r.status || (r.resolved ? "resolved" : "open"),
  occurrenceCount: r.occurrenceCount ?? 1,
  lastSeenAt: iso(r.lastSeenAt), resolvedAt: iso(r.resolvedAt), resolvedBy: r.resolvedBy || null,
  createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt),
});
const conversationSummary = (r: any) => ({
  id: String(r.id), sessionId: String(r.id), type: "conversation" as const,
  channel: r.channel, status: r.status || "active",
  visitorId: r.visitorId || null, userId: r.userId || null,
  messageCount: r._count?.messages ?? r.messageCount ?? 0,
  lastMessage: r.messages?.[0]
    ? { role: r.messages[0].role, content: String(r.messages[0].content).slice(0, 300), at: iso(r.messages[0].createdAt) }
    : null,
  lastMessageAt: iso(r.lastMessageAt) || (r.messages?.[0] ? iso(r.messages[0].createdAt) : null),
  createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt),
});

export async function inbox(clientKey: string, q: any) {
  const tab = String(q?.tab || "leads").toLowerCase();
  if (!["leads", "conversations", "unanswered"].includes(tab))
    throw new ClassifiedError(400, "tab must be leads, conversations or unanswered.", "INBOX_TAB_INVALID");
  const search = String(q?.search || "").trim().slice(0, 200);
  const statusRaw = String(q?.status || "").trim();
  const { page, pageSize, skip } = parsePage(q);
  // Tab-badge counts are tenant totals (unanswered = still open), stable
  // across search/status; `total` below is the filtered count for this tab.
  const [leadsCount, convCount, unansweredCount] = await Promise.all([
    db.lead.count({ where: { clientKey, deletedAt: null } }),
    db.chatSession.count({ where: { clientKey, deletedAt: null } }),
    db.unansweredQuestion.count({ where: { clientKey, deletedAt: null, resolved: false } }),
  ]);
  const counts = { leads: leadsCount, conversations: convCount, unanswered: unansweredCount };
  let items: any[] = []; let total = 0;
  if (tab === "leads") {
    const status = statusRaw.toUpperCase();
    if (status && !(LEAD_STATUSES as readonly string[]).includes(status))
      throw new ClassifiedError(400, `status must be one of ${LEAD_STATUSES.join(", ")}.`, "LEAD_STATUS_INVALID");
    const where = leadWhere(clientKey, search, status);
    [total, items] = await Promise.all([
      db.lead.count({ where }),
      db.lead.findMany({ where, orderBy: { createdAt: "desc" }, skip, take: pageSize }),
    ]);
    items = items.map(leadView);
  } else if (tab === "conversations") {
    const status = statusRaw.toLowerCase();
    if (status && !["active", "closed", "archived"].includes(status))
      throw new ClassifiedError(400, "status must be active, closed or archived.", "VALIDATION_ERROR");
    const where = convWhere(clientKey, search, status);
    const [t, rows] = await Promise.all([
      db.chatSession.count({ where }),
      db.chatSession.findMany({
        where, orderBy: { updatedAt: "desc" }, skip, take: pageSize,
        include: { _count: { select: { messages: true } },
          messages: { orderBy: { createdAt: "desc" }, take: 1, select: { role: true, content: true, createdAt: true } } },
      }),
    ]);
    total = t; items = rows.map(conversationSummary);
  } else {
    const status = statusRaw.toLowerCase();
    if (status && !["open", "resolved", "handled", "ignored"].includes(status))
      throw new ClassifiedError(400, "status must be open, resolved, handled or ignored.", "VALIDATION_ERROR");
    const where = unansweredWhere(clientKey, search, status === "handled" ? "resolved" : status);
    const [t, rows] = await Promise.all([
      db.unansweredQuestion.count({ where }),
      db.unansweredQuestion.findMany({ where, orderBy: { createdAt: "desc" }, skip, take: pageSize }),
    ]);
    total = t; items = rows.map(unansweredView);
  }
  return { tab, items, total, page, pageSize, counts };
}

export async function getLead(clientKey: string, id: string) {
  const row = await db.lead.findFirst({ where: { id, clientKey, deletedAt: null } });
  if (!row) throw new ClassifiedError(404, "Lead not found for this client.", "LEAD_NOT_FOUND");
  return leadView(row);
}

export async function patchLead(clientKey: string, id: string, body: any, actor: { userId: string; ip?: string }) {
  const b = body || {};
  const data: Record<string, unknown> = {};
  if (b.status !== undefined) {
    const s = String(b.status || "").toUpperCase();
    if (!(LEAD_STATUSES as readonly string[]).includes(s))
      throw new ClassifiedError(400, `status must be one of ${LEAD_STATUSES.join(", ")}.`, "LEAD_STATUS_INVALID");
    data.status = s;
    if (s === "CONTACTED") data.lastContactedAt = new Date();
  }
  if (b.assignedTo !== undefined) {
    if (b.assignedTo !== null && typeof b.assignedTo !== "string")
      throw new ClassifiedError(400, "assignedTo must be a string or null.", "LEAD_UPDATE_INVALID");
    const v = b.assignedTo === null ? null : String(b.assignedTo).trim().slice(0, 120) || null;
    data.assignedTo = v;
  }
  if (b.note !== undefined) {
    if (b.note !== null && typeof b.note !== "string")
      throw new ClassifiedError(400, "note must be a string or null.", "LEAD_UPDATE_INVALID");
    if (typeof b.note === "string" && b.note.length > 2000)
      throw new ClassifiedError(400, "note must be at most 2000 characters.", "LEAD_UPDATE_INVALID");
    data.note = b.note === null ? null : String(b.note).trim() || null;
  }
  if (!Object.keys(data).length)
    throw new ClassifiedError(400, "Give at least one of status, assignedTo or note.", "LEAD_UPDATE_INVALID");
  const out = await db.lead.updateMany({ where: { id, clientKey, deletedAt: null }, data });
  if (!out.count) throw new ClassifiedError(404, "Lead not found for this client.", "LEAD_NOT_FOUND");
  void audit({ clientKey, actorType: "portal", actorId: actor.userId, action: "portal.lead.update",
    entity: "Lead", entityId: id, ip: actor.ip,
    metadata: { fields: Object.keys(data), status: data.status ?? undefined,
      assignedTo: data.assignedTo ?? undefined, noteLength: typeof data.note === "string" ? data.note.length : undefined } });
  return getLead(clientKey, id);
}

const csvCell = (v: unknown): string => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // spreadsheet formula-injection guard
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const LEAD_CSV_COLUMNS = ["id", "name", "phone", "email", "address", "channel", "source",
  "productInterest", "status", "assignedTo", "note", "optIn", "linkedOrderRef", "createdAt", "updatedAt"] as const;
export async function leadsCsv(clientKey: string, q: any): Promise<{ csv: string; rows: number }> {
  const status = String(q?.status || "").trim().toUpperCase();
  if (status && !(LEAD_STATUSES as readonly string[]).includes(status))
    throw new ClassifiedError(400, `status must be one of ${LEAD_STATUSES.join(", ")}.`, "LEAD_STATUS_INVALID");
  const rows = await db.lead.findMany({
    where: leadWhere(clientKey, String(q?.search || "").trim().slice(0, 200), status),
    orderBy: { createdAt: "desc" }, take: 10_000,
  });
  const lines = [LEAD_CSV_COLUMNS.join(",")];
  for (const r of rows) {
    const v: any = leadView(r);
    lines.push(LEAD_CSV_COLUMNS.map((c) => csvCell(v[c])).join(","));
  }
  return { csv: lines.join("\r\n") + "\r\n", rows: rows.length };
}

export async function conversationThread(clientKey: string, sessionId: string) {
  const row = await db.chatSession.findFirst({
    where: { id: sessionId, clientKey, deletedAt: null },
    include: { _count: { select: { messages: true } },
      messages: { where: { deletedAt: null }, orderBy: { createdAt: "asc" }, take: 1000,
        select: { id: true, role: true, content: true, intent: true, createdAt: true } } },
  });
  if (!row) throw new ClassifiedError(404, "Conversation not found for this client.", "CONVERSATION_NOT_FOUND");
  const messages = (row.messages || []).map((m: any) => ({
    id: String(m.id), role: m.role, content: m.content, intent: m.intent || null, createdAt: iso(m.createdAt),
  }));
  return {
    id: String(row.id), sessionId: String(row.id), channel: row.channel,
    status: row.status || "active", visitorId: row.visitorId || null, userId: row.userId || null,
    messageCount: row._count?.messages ?? messages.length,
    truncated: (row._count?.messages ?? messages.length) > messages.length,
    createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt), messages,
  };
}

/** Unanswered → FAQ candidate (approval flow: candidate → approved in the
 *  answering FAQ review). Idempotent per normalised question; the
 *  unanswered row is marked handled either way. */
export async function unansweredToFaq(clientKey: string, id: string, body: any, actor: { userId: string; email?: string; ip?: string }) {
  const q = await db.unansweredQuestion.findFirst({ where: { id, clientKey, deletedAt: null } });
  if (!q) throw new ClassifiedError(404, "Unanswered question not found for this client.", "UNANSWERED_NOT_FOUND");
  const answer = String(body?.answer || "").trim();
  const approveNow = body?.approve === true && !!answer;
  if (answer.length > 8000) throw new ClassifiedError(400, "answer must be at most 8000 characters.", "FAQ_INVALID");
  const settings = await getAnsweringSettings(clientKey);
  const normalized = normalizeQuestion(String(q.question));
  const existing = (await FaqStore.list(clientKey, { limit: 500 }))
    .find((r: any) => r.normalizedQuestion === normalized && ["candidate", "approved"].includes(r.status));
  let faq: any; let created = false;
  if (existing) {
    faq = existing;
    if (answer && existing.status === "candidate" && (existing.metadata?.needsAnswer || !String(existing.answer || "").trim() || /^TODO:/.test(String(existing.answer)) || approveNow))
      faq = await FaqStore.update(clientKey, String(existing.id),
        { answer, ...(approveNow ? { status: "approved" } : {}),
          metadata: { ...(existing.metadata || {}), needsAnswer: false, unansweredId: String(q.id) } },
        actor.email || actor.userId, settings);
  } else {
    faq = await FaqStore.create(clientKey, {
      question: String(q.question).slice(0, 1000),
      answer: answer || "TODO: write the approved answer for this question.",
      language: /[\u0980-\u09FF]/.test(String(q.question)) ? "bn" : "en",
      status: approveNow ? "approved" : "candidate", source: "unanswered",
      metadata: { unansweredId: String(q.id), sessionId: q.sessionId || null, intent: q.intent || null, needsAnswer: !answer },
    }, actor.email || actor.userId, settings);
    created = true;
  }
  await db.unansweredQuestion.updateMany({
    where: { id, clientKey },
    data: { resolved: true, status: "resolved", resolvedAt: new Date(), resolvedBy: actor.email || actor.userId },
  });
  void audit({ clientKey, actorType: "portal", actorId: actor.userId, action: "portal.unanswered.to-faq",
    entity: "FaqEntry", entityId: String(faq.id), ip: actor.ip,
    metadata: { unansweredId: String(q.id), created, needsAnswer: !answer && !!faq.metadata?.needsAnswer } });
  const handled = await db.unansweredQuestion.findFirst({ where: { id, clientKey } });
  return {
    faq: faqView(faq, settings), candidate: faqView(faq, settings), created,
    needsAnswer: !answer && faq.status === "candidate" && !!faq.metadata?.needsAnswer,
    unanswered: handled ? unansweredView(handled) : null,
    note: faq.status === "approved"
      ? "Approved FAQ saved — the chatbot will use this answer next time this question is asked."
      : "FAQ candidate created for approval — approve it in Answering → FAQ before the bot uses it.",
  };
}

/* ── channels: connect / disconnect / test ─────────────────────────────── */
const maskTail = (v: unknown): string | null => {
  const s = String(v || "").trim();
  return s ? `••••${s.slice(-4)}` : null;
};
const maskPhone = (v: unknown): string | null => {
  const s = String(v || "").trim();
  if (!s) return null;
  const digits = s.replace(/\D/g, "");
  return digits.length > 6 ? `${s.startsWith("+") ? "+" : ""}${digits.slice(0, 3)}••••${digits.slice(-3)}` : maskTail(s);
};
const CHANNEL_FEATURE: Record<ChannelKind, string> = { facebook: "chatbotMessenger", whatsapp: "whatsappChannel" };

async function assertChannelFeature(clientKey: string, channel: ChannelKind): Promise<void> {
  const feature = CHANNEL_FEATURE[channel];
  const decision = await LicenseService.isFeatureEnabled(clientKey, feature);
  if (!decision.enabled)
    throw new ClassifiedError(403,
      `The "${feature}" licence feature is not granted for this client (${decision.reason}). Ask WebCraft to enable it, then connect again.`,
      "CHANNEL_FEATURE_NOT_GRANTED");
}

function channelView(row: ChannelRow | null, channel: ChannelKind, base: string, extra: Record<string, unknown> = {}) {
  const cfg = (row?.config && typeof row.config === "object" ? row.config : {}) as Record<string, any>;
  const verifyConfigured = channel === "facebook"
    ? !!process.env.FB_WEBHOOK_VERIFY_TOKEN
    : !!(process.env.WHATSAPP_VERIFY_TOKEN || process.env.FB_WEBHOOK_VERIFY_TOKEN);
  const lastActivity = [...channelActivityLog].reverse()
    .find((a) => a.channel === channel && (!a.clientKey || a.clientKey === row?.clientKey));
  const connected = !!row && String(row.status).toUpperCase() === "CONNECTED" && !!row.tokenEncrypted;
  return {
    channel,
    id: row ? String(row.id) : null,
    connected,
    status: row ? (connected ? "connected" : String(row.status || "disconnected").toLowerCase()) : "disconnected",
    hasToken: !!row?.tokenEncrypted,
    pageIdMasked: channel === "facebook" && row ? maskTail(row.externalId) : null,
    pageName: channel === "facebook" ? cfg.pageName || null : null,
    phoneNumberIdMasked: channel === "whatsapp" && row ? maskTail(row.externalId) : null,
    displayPhoneNumberMasked: channel === "whatsapp" ? maskPhone(cfg.displayPhoneNumber) : null,
    verifiedName: channel === "whatsapp" ? cfg.verifiedName || null : null,
    connectedVia: cfg.connectedVia || null,
    connectedAt: cfg.connectedAt || null,
    webhookUrl: `${base}/api/channels/${channel}/webhook`,
    webhookStatus: verifyConfigured ? "configured" : "verify-token-not-configured",
    webhookSubscribed: typeof cfg.webhookSubscribed === "boolean" ? cfg.webhookSubscribed : null,
    lastTest: cfg.lastTest || null,
    lastTestAt: cfg.lastTest?.at || iso((row as any)?.lastCheckedAt),
    lastError: (row as any)?.lastError || cfg.lastTest?.message || null,
    lastEventAt: cfg.lastEventAt || cfg.lastInboundAt || (lastActivity ? new Date(lastActivity.at).toISOString() : null),
    updatedAt: row ? iso(row.updatedAt) : null,
    ...extra,
  };
}

export async function portalChannels(clientKey: string, base: string) {
  const rows = await listChannelsForClient(clientKey).catch(() => [] as ChannelRow[]);
  const pick = (ch: ChannelKind) => rows.filter((r) => r.channel === ch)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0] || null;
  const [fbLicensed, waLicensed, fbGate, waGate, cap, used] = await Promise.all([
    LicenseService.isFeatureEnabled(clientKey, "chatbotMessenger").catch(() => ({ enabled: false, reason: "licence check failed" })),
    LicenseService.isFeatureEnabled(clientKey, "whatsappChannel").catch(() => ({ enabled: false, reason: "licence check failed" })),
    facebookGate(clientKey).catch((e: any) => ({ ok: false, reason: String(e?.message || e) })),
    whatsappGate(clientKey).catch((e: any) => ({ ok: false, reason: String(e?.message || e) })),
    LicenseService.getMessageCap(clientKey).catch(() => null),
    monthlyUsed(clientKey).catch(() => 0),
  ]);
  const facebook = channelView(pick("facebook"), "facebook", base,
    { licensed: fbLicensed.enabled, licenceReason: fbLicensed.enabled ? null : fbLicensed.reason, gate: fbGate });
  const whatsapp = channelView(pick("whatsapp"), "whatsapp", base,
    { licensed: waLicensed.enabled, licenceReason: waLicensed.enabled ? null : waLicensed.reason, gate: waGate });
  return {
    facebook, whatsapp,
    // Compat list form: one entry per stored row (old portal shape);
    // facebook/whatsapp above always carry both channels' status.
    channels: rows.map((row) => channelView(row, row.channel as ChannelKind, base)),
    licensed: { facebook: fbLicensed.enabled, whatsapp: waLicensed.enabled },
    cap: { monthlyMessageCap: cap, messagesThisMonth: used, capReached: cap !== null && used >= cap },
    note: "Tokens are encrypted at rest and never returned. The monthly cap and channel toggles gate message handling (see gate.reason); connecting is gated by the licence feature.",
  };
}

async function connectChannel(clientKey: string, channel: ChannelKind, input: {
  externalId: string; token: string; config: Record<string, unknown>;
}, base: string, actor: { userId: string; ip?: string }) {
  await assertChannelFeature(clientKey, channel);
  if (!isChannelEncryptionConfigured())
    throw new ClassifiedError(503,
      "Channel token encryption is not configured on this server (set CHANNEL_ENCRYPTION_KEY or SETTINGS_ENCRYPTION_KEY). Tokens are never stored in plaintext.",
      "CHANNEL_ENCRYPTION_NOT_CONFIGURED");
  let row: ChannelRow;
  try {
    /* Null/undefined config values mean "not provided" (e.g. blank page
       name on reconnect) — they must not wipe the saved values that
       upsertChannel merges from the existing row. */
    const provided = Object.fromEntries(Object.entries(input.config)
      .filter(([, v]) => v !== null && v !== undefined && v !== ""));
    row = await upsertChannel({ clientKey, channel, externalId: input.externalId, token: input.token,
      config: { ...provided, connectedVia: "portal-manual", connectedAt: new Date().toISOString(), disconnectedAt: null },
      status: "CONNECTED" });
  } catch (e: any) {
    if (e?.statusCode === 409 || e?.status === 409)
      throw new ClassifiedError(409, `This ${channel === "facebook" ? "Page" : "WhatsApp number"} is already connected to another client. Disconnect it there first.`, "CHANNEL_ALREADY_CONNECTED");
    throw e;
  }
  await db.channelConfig.update({ where: { id: row.id }, data: { lastError: null } }).catch(() => undefined);
  let webhookSubscribed: boolean | null = null;
  if (channel === "facebook") {
    // Best-effort Page subscription so events flow; failure is reported,
    // never hidden — the token itself is stored either way.
    const sub = await graphRequest("POST", `/${input.externalId}/subscribed_apps`,
      { token: input.token, body: { subscribed_fields: "feed,messages,messaging_postbacks" } }).catch(() => ({ ok: false } as any));
    webhookSubscribed = !!sub.ok;
    const cfg = { ...((row.config as object) || {}), webhookSubscribed };
    await db.channelConfig.update({ where: { id: row.id }, data: { config: cfg } }).catch(() => undefined);
    row = { ...row, config: cfg };
  }
  void audit({ clientKey, actorType: "portal", actorId: actor.userId, action: `portal.channel.${channel}.connect`,
    entity: "ChannelConfig", entityId: String(row.id), ip: actor.ip,
    metadata: { externalIdMasked: maskTail(input.externalId), webhookSubscribed } });
  return { ...channelView(row, channel, base), webhookSubscribed,
    ...(webhookSubscribed === false ? { warning: "Connected, but subscribing the Page to the webhook failed — check the token's permissions, then use Test." } : {}) };
}

const validExternalId = (v: unknown): string => {
  const s = String(v || "").trim();
  return /^[A-Za-z0-9_-]{3,64}$/.test(s) ? s : "";
};
const validToken = (v: unknown): string => {
  const s = String(v || "").trim();
  return s.length >= 20 && !/\s/.test(s) ? s : "";
};

export async function disconnectChannel(clientKey: string, channel: ChannelKind, base: string, actor: { userId: string; ip?: string }) {
  const rows = (await listChannelsForClient(clientKey, channel).catch(() => [] as ChannelRow[]))
    .filter((r) => String(r.status).toUpperCase() === "CONNECTED" || r.tokenEncrypted);
  if (!rows.length)
    throw new ClassifiedError(404, `No ${channel} channel is connected for this client.`, "CHANNEL_NOT_CONNECTED");
  for (const row of rows) {
    const cfg = { ...((row.config as object) || {}), disconnectedAt: new Date().toISOString(), webhookSubscribed: null };
    await db.channelConfig.update({ where: { id: row.id },
      data: { status: "DISCONNECTED", tokenEncrypted: null, config: cfg } });
  }
  void audit({ clientKey, actorType: "portal", actorId: actor.userId, action: `portal.channel.${channel}.disconnect`,
    entity: "ChannelConfig", entityId: String(rows[0].id), ip: actor.ip, metadata: { disconnected: rows.length } });
  const after = (await listChannelsForClient(clientKey, channel).catch(() => [] as ChannelRow[]))[0] || null;
  return { ...channelView(after, channel, base), disconnected: true };
}

/** Real Graph identity call with the stored token. No fake success:
 *  unreachable/invalid Graph answers are classified errors, persisted as
 *  lastTest/lastError, and audited. */
export async function testChannel(clientKey: string, channel: ChannelKind, base: string, actor: { userId: string; ip?: string }) {
  await assertChannelFeature(clientKey, channel);
  const rows = await listChannelsForClient(clientKey, channel).catch(() => [] as ChannelRow[]);
  const row = rows.find((r) => String(r.status).toUpperCase() === "CONNECTED" && r.tokenEncrypted) || rows[0] || null;
  if (!row || String(row.status).toUpperCase() !== "CONNECTED" || !row.tokenEncrypted)
    throw new ClassifiedError(404, `No ${channel} channel is connected for this client. Connect it first, then test.`, "CHANNEL_NOT_CONNECTED");
  const token = channelToken(row);
  const testedAt = new Date().toISOString();
  const record = async (ok: boolean, code: string, message: string, identity?: Record<string, unknown>) => {
    const cfg = { ...((row.config as object) || {}),
      ...(identity?.pageName ? { pageName: identity.pageName } : {}),
      ...(identity?.displayPhoneNumber ? { displayPhoneNumber: identity.displayPhoneNumber } : {}),
      ...(identity?.verifiedName ? { verifiedName: identity.verifiedName } : {}),
      lastTest: { at: testedAt, ok, code, message } };
    await db.channelConfig.update({ where: { id: row.id },
      data: { config: cfg, lastCheckedAt: new Date(), lastError: ok ? null : message } }).catch(() => undefined);
    void audit({ clientKey, actorType: "portal", actorId: actor.userId, action: `portal.channel.${channel}.test`,
      entity: "ChannelConfig", entityId: String(row.id), ip: actor.ip, metadata: { ok, code } });
    return { ...row, config: cfg, lastCheckedAt: new Date(), lastError: ok ? null : message } as ChannelRow;
  };
  if (!token) {
    await record(false, "CHANNEL_TOKEN_INVALID", "Stored token cannot be decrypted — reconnect the channel.");
    throw new ClassifiedError(422, "Stored token cannot be decrypted. Reconnect the channel.", "CHANNEL_TOKEN_INVALID");
  }
  const r = channel === "facebook"
    ? await graphRequest("GET", "/me", { token, query: { fields: "id,name" } })
    : await graphRequest("GET", `/${row.externalId}`, { token, query: { fields: "display_phone_number,verified_name,quality_rating" } });
  if (!r.ok) {
    const graphMsg = String(r.json?.error?.message || "").slice(0, 300);
    const graphCode = Number(r.json?.error?.code || 0);
    if (r.status === 0) {
      await record(false, "CHANNEL_GRAPH_UNREACHABLE", "Meta Graph could not be reached.");
      throw new ClassifiedError(502, "Meta Graph could not be reached. Check the server's internet connection and test again.", "CHANNEL_GRAPH_UNREACHABLE");
    }
    if (r.status === 401 || r.status === 403 || graphCode === 190) {
      await record(false, "CHANNEL_TOKEN_INVALID", graphMsg || "Token rejected by Meta.");
      throw new ClassifiedError(422, `Meta rejected this token${graphMsg ? `: ${graphMsg}` : ""}. Reconnect with a fresh token.`, "CHANNEL_TOKEN_INVALID");
    }
    await record(false, "CHANNEL_GRAPH_ERROR", graphMsg || `Graph HTTP ${r.status}`);
    throw new ClassifiedError(502, `Meta Graph test failed (HTTP ${r.status})${graphMsg ? `: ${graphMsg}` : ""}.`, "CHANNEL_GRAPH_ERROR");
  }
  const identity: Record<string, unknown> = channel === "facebook"
    ? { pageIdMasked: maskTail(r.json?.id || row.externalId), pageName: r.json?.name || null }
    : { phoneNumberIdMasked: maskTail(row.externalId),
        displayPhoneNumberMasked: maskPhone(r.json?.display_phone_number),
        displayPhoneNumber: r.json?.display_phone_number || undefined,
        verifiedName: r.json?.verified_name || null, qualityRating: r.json?.quality_rating || null };
  if (channel === "facebook" && r.json?.id && String(r.json.id) !== String(row.externalId)) {
    await record(false, "CHANNEL_TOKEN_INVALID", "Token belongs to a different Page than the connected Page id.");
    throw new ClassifiedError(422, "This token belongs to a different Facebook Page than the connected Page id. Reconnect with the matching Page token.", "CHANNEL_TOKEN_INVALID");
  }
  const updated = await record(true, "CHANNEL_TEST_OK", "Channel connection verified with Meta Graph.", identity);
  const { displayPhoneNumber: _raw, ...safeIdentity } = identity as any;
  return { ...channelView(updated, channel, base), ok: true, testedAt, identity: safeIdentity };
}

/* ── memory documents + website sources ────────────────────────────────── */
export const DOCUMENT_EXTENSIONS = ["txt", "md", "markdown", "csv", "json", "pdf", "docx"] as const;
const documentView = (r: any) => {
  const v: any = entryView(r);
  const { body, ...rest } = v;
  return { ...rest, filename: r.sourceName || null, format: r.metadata?.format || null,
    bytes: r.metadata?.bytes ?? null, bodyPreview: String(body || "").slice(0, 300),
    searchable: r.status === "published" && (v.chunkCount ?? 0) > 0 };
};

export async function listDocuments(clientKey: string, q: any) {
  const { page, pageSize, skip } = parsePage(q);
  const search = String(q?.search || "").trim().slice(0, 200);
  const where: any = { clientKey, sourceType: "upload", deletedAt: null,
    ...(search ? { OR: [{ title: contains(search) }, { body: contains(search) }, { sourceName: contains(search) }] } : {}) };
  const [total, rows, documents, published, draft, chunks] = await Promise.all([
    db.knowledgeEntry.count({ where }),
    db.knowledgeEntry.findMany({ where, orderBy: { updatedAt: "desc" }, skip, take: pageSize,
      include: { _count: { select: { chunks: true } } } }),
    db.knowledgeEntry.count({ where: { clientKey, sourceType: "upload", deletedAt: null } }),
    db.knowledgeEntry.count({ where: { clientKey, sourceType: "upload", deletedAt: null, status: "published" } }),
    db.knowledgeEntry.count({ where: { clientKey, sourceType: "upload", deletedAt: null, status: "draft" } }),
    db.knowledgeChunk.count({ where: { clientKey, entry: { sourceType: "upload" } } }).catch(() => 0),
  ]);
  return { items: rows.map(documentView), total, page, pageSize,
    counts: { documents, published, draft, chunks } };
}

/** Paginated memory-entry list (all sources) — backend totals, correct
 *  above the old 500-row portal load (row 53). */
export async function listMemoryPaged(clientKey: string, q: any) {
  const { page, pageSize, skip } = parsePage(q);
  const search = String(q?.search || "").trim().slice(0, 200);
  const where: any = { clientKey, deletedAt: null };
  if (["draft", "published", "archived"].includes(String(q?.status || ""))) where.status = String(q.status);
  const sourceType = String(q?.sourceType || q?.source || "").trim();
  if (sourceType) where.sourceType = sourceType.slice(0, 40);
  if (search) where.OR = [{ title: contains(search) }, { body: contains(search) }, { sourceName: contains(search) }];
  const [total, rows, entries, published, draft, documents, websiteEntries, chunks] = await Promise.all([
    db.knowledgeEntry.count({ where }),
    db.knowledgeEntry.findMany({ where, orderBy: { updatedAt: "desc" }, skip, take: pageSize,
      include: { _count: { select: { chunks: true } } } }),
    db.knowledgeEntry.count({ where: { clientKey, deletedAt: null } }),
    db.knowledgeEntry.count({ where: { clientKey, deletedAt: null, status: "published" } }),
    db.knowledgeEntry.count({ where: { clientKey, deletedAt: null, status: "draft" } }),
    db.knowledgeEntry.count({ where: { clientKey, deletedAt: null, sourceType: "upload" } }),
    db.knowledgeEntry.count({ where: { clientKey, deletedAt: null, sourceType: { startsWith: "website" } } }).catch(() => 0),
    db.knowledgeChunk.count({ where: { clientKey } }),
  ]);
  return { items: rows.map((r: any) => documentView(r)), entries: rows.map((r: any) => entryView(r)),
    total, page, pageSize, counts: { entries, published, draft, documents, websiteEntries, chunks } };
}

async function getDocument(clientKey: string, id: string) {
  const row = await db.knowledgeEntry.findFirst({
    where: { id, clientKey, sourceType: "upload", deletedAt: null },
    include: { _count: { select: { chunks: true } } },
  });
  if (!row) throw new ClassifiedError(404, "Document not found for this client.", "DOCUMENT_NOT_FOUND");
  return row;
}

export async function uploadDocument(clientKey: string, file: Express.Multer.File | undefined, fields: any,
  actor: { userId: string; email?: string; ip?: string; actorType?: "portal" | "owner" }) {
  if (!file) throw new ClassifiedError(400, 'Attach a file as form field "file" (.txt, .md, .csv, .json, .pdf or .docx).', "DOCUMENT_REQUIRED");
  const ext = String(file.originalname || "").toLowerCase().split(".").pop() || "";
  if (!(DOCUMENT_EXTENSIONS as readonly string[]).includes(ext))
    throw new ClassifiedError(400, `Unsupported file type ".${ext}". Upload .txt, .md, .csv, .json, .pdf or .docx.`, "DOCUMENT_TYPE_UNSUPPORTED");
  let extracted;
  try { extracted = extractUploadText(file.originalname, file.buffer); }
  catch (e: any) {
    if (e instanceof KbError && e.code === "VALIDATION_ERROR")
      throw new ClassifiedError(e.status, e.message, e.status === 422 ? "DOCUMENT_NO_TEXT" : "DOCUMENT_TYPE_UNSUPPORTED");
    throw e;
  }
  if (!extracted.text.trim())
    throw new ClassifiedError(422, "No text could be extracted from this file.", "DOCUMENT_NO_TEXT");
  const status = fields?.status === "draft" ? "draft" : "published"; // searchable by default
  const out = await KnowledgeBaseService.create(clientKey, {
    title: String(fields?.title || file.originalname.replace(/\.[^.]+$/, "")).slice(0, 200),
    body: extracted.text, language: fields?.language, visibility: fields?.visibility,
    status, category: fields?.category,
    sourceType: "upload", sourceName: file.originalname,
    metadata: { format: extracted.format, bytes: file.size, ...(extracted.partial ? { extractionNote: extracted.partial } : {}) },
  }, actor.email);
  void audit({ clientKey, actorType: actor.actorType || "portal", actorId: actor.userId, action: "portal.memory.document.upload",
    entity: "KnowledgeEntry", entityId: out.entry.id, ip: actor.ip,
    metadata: { format: extracted.format, bytes: file.size, chunks: out.index.chunks, status } });
  const row = await getDocument(clientKey, out.entry.id).catch(() => null);
  return { document: row ? documentView(row) : out.entry, entry: out.entry, index: out.index,
    extraction: { format: extracted.format, chars: extracted.text.length, partial: extracted.partial || null } };
}

export async function deleteDocument(clientKey: string, id: string, actor: { userId: string; ip?: string; actorType?: "portal" | "owner" }) {
  await getDocument(clientKey, id);
  await KnowledgeBaseService.remove(clientKey, id);
  void audit({ clientKey, actorType: actor.actorType || "portal", actorId: actor.userId, action: "portal.memory.document.delete",
    entity: "KnowledgeEntry", entityId: id, ip: actor.ip });
  return { id, deleted: true };
}

export async function reindexDocument(clientKey: string, id: string, actor: { userId: string; ip?: string; actorType?: "portal" | "owner" }) {
  const row = await getDocument(clientKey, id);
  await setConversionStatus(row, "processing");
  try {
    const index = await indexEntry(row);
    const ready = await setConversionStatus(row, "ready", { indexedAt: new Date().toISOString(), chunkCount: index.chunks });
    void audit({ clientKey, actorType: actor.actorType || "portal", actorId: actor.userId, action: "portal.memory.document.reindex",
      entity: "KnowledgeEntry", entityId: id, ip: actor.ip, metadata: { chunks: index.chunks } });
    const fresh = await getDocument(clientKey, id).catch(() => ready);
    return { document: documentView(fresh), entry: entryView(fresh, index.chunks), index };
  } catch (e: any) {
    await setConversionStatus(row, "failed", { conversionError: String(e?.message || e).slice(0, 500) });
    throw e;
  }
}

/** Website sources with crawl progress: latest run + entry/chunk counts. */
export async function listSourcesEnriched(clientKey: string) {
  const [sources, runs] = await Promise.all([
    MemorySourceService.listSources(clientKey),
    MemorySourceService.listRuns(clientKey, 100),
  ]);
  const items = [];
  for (const s of sources as any[]) {
    const latest = (runs as any[]).find((r) => r.sourceId === s.id)
      || (runs as any[]).find((r) => r.domain === s.domain && r.startUrl === s.startUrl) || null;
    // Entries link by metadata.sourceId (and the sourceId column for new rows).
    let entryIds: string[] = [];
    try {
      const byColumn = await db.knowledgeEntry.findMany({
        where: { clientKey, sourceId: s.id }, select: { id: true } });
      entryIds = byColumn.map((r: any) => String(r.id));
    } catch { /* column absent on very old DBs */ }
    if (!entryIds.length) {
      const rows = await db.knowledgeEntry.findMany({
        where: { clientKey, sourceType: { startsWith: "website" } },
        select: { id: true, metadata: true }, take: 5000 }).catch(() => []);
      entryIds = rows.filter((r: any) => r.metadata?.sourceId === s.id
        || (!r.metadata?.sourceId && r.metadata?.sourceDomain === s.domain)).map((r: any) => String(r.id));
    }
    const chunks = entryIds.length
      ? await db.knowledgeChunk.count({ where: { clientKey, entryId: { in: entryIds } } }).catch(() => 0) : 0;
    const progressStatus = latest && ["queued", "processing"].includes(latest.status) ? latest.status : s.status;
    items.push({
      ...s, url: s.startUrl,
      status: progressStatus, sourceStatus: s.status,
      progress: latest ? {
        status: latest.status, pagesFetched: latest.pagesFetched, pages: latest.pagesFetched,
        skipped: latest.skipped, created: latest.created, updated: latest.updated,
        unchanged: latest.unchanged, errors: latest.errors || [],
        startedAt: latest.startedAt, finishedAt: latest.finishedAt,
      } : null,
      pages: latest?.pagesFetched ?? 0, entries: entryIds.length, chunks,
      errors: latest?.errors || [], lastError: (s as any).lastError || latest?.errors?.[0]?.error || null,
      lastFetch: s.lastRunAt || latest?.finishedAt || null, lastRunAt: s.lastRunAt || latest?.finishedAt || null,
      latestRun: latest,
    });
  }
  return { items, sources: items, total: items.length };
}

async function startCrawl(clientKey: string, url: string, body: any,
  actor: { userId: string; email?: string; ip?: string }) {
  const raw = String(url || "").trim();
  // No URL typed: sync from the defined connector routes (unified
  // botPublicAll first) — runWebsiteImport raises the classified
  // MEMORY_ROUTES_NOT_DEFINED / MEMORY_KNOWLEDGE_ONLY error when
  // there is nothing to sync from.
  if (!raw) {
    const run = () => runWebsiteImport(clientKey, {
      maxPages: body?.maxPages !== undefined ? Number(body.maxPages) : undefined,
      status: body?.status === "draft" || body?.publish === false ? "draft" : "published",
      scheduleHours: body?.scheduleHours !== undefined ? Number(body.scheduleHours) : undefined,
      createdBy: actor.email, actorType: "portal",
    });
    if (body?.wait === true) {
      const out = await run();
      return { statusCode: out.run.status === "failed" ? 422 : 201,
        data: { started: true, status: out.run.status, run: out.run, source: out.source } };
    }
    void run().catch(() => undefined);
    return { statusCode: 202, data: { started: true, status: "queued",
      note: "Sync started — poll GET /api/portal/memory/sources for progress (pages/chunks/errors)." } };
  }
  let parsed: URL;
  try { parsed = new URL(raw); } catch {
    throw new ClassifiedError(400, `Not a valid URL: ${raw}`, "MEMORY_SOURCE_URL_INVALID");
  }
  if (!/^https?:$/.test(parsed.protocol))
    throw new ClassifiedError(400, "Website URL must start with https:// or http://.", "MEMORY_SOURCE_URL_INVALID");
  const client = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  if (!client) throw new ClassifiedError(404, "Client not found.", "CLIENT_NOT_FOUND");
  assertApprovedDomain(parsed, client); // classified refusal before any fetch
  await assertUrlSafe(parsed.toString());
  const run = () => runWebsiteImport(clientKey, {
    url: raw, maxPages: body?.maxPages !== undefined ? Number(body.maxPages) : undefined,
    status: body?.status === "draft" || body?.publish === false ? "draft" : "published",
    scheduleHours: body?.scheduleHours !== undefined ? Number(body.scheduleHours) : undefined,
    createdBy: actor.email, actorType: "portal",
  });
  if (body?.wait === true) {
    const out = await run();
    void audit({ clientKey, actorType: "portal", actorId: actor.userId, action: "portal.memory.source.crawl",
      entity: "MemoryRun", entityId: out.run.id, ip: actor.ip,
      metadata: { domain: out.run.domain, status: out.run.status, pagesFetched: out.run.pagesFetched } });
    return { statusCode: 201, data: { started: true, status: out.run.status, run: out.run, source: out.source } };
  }
  void run().then((out) => audit({ clientKey, actorType: "portal", actorId: actor.userId,
    action: "portal.memory.source.crawl", entity: "MemoryRun", entityId: out.run.id, ip: actor.ip,
    metadata: { domain: out.run.domain, status: out.run.status, pagesFetched: out.run.pagesFetched } }))
    .catch((e: any) => audit({ clientKey, actorType: "portal", actorId: actor.userId,
      action: "portal.memory.source.crawl.failed", ip: actor.ip,
      metadata: { url: raw, error: String(e?.message || e).slice(0, 300) } }));
  return { statusCode: 202, data: { started: true, status: "queued", url: raw,
    note: "Crawl started — poll GET /api/portal/memory/sources for progress (pages/chunks/errors)." } };
}

/* ── HTTP handlers ─────────────────────────────────────────────────────── */
const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try { await fn(req, res); }
  catch (e) {
    if (!((e as any)?.status < 500)) console.error("[portal-phase4] error:", (e as Error)?.stack || e);
    const { status, body } = errorBody(e); res.status(status).json(body);
  }
};
const actorOf = (req: Request) => {
  const p = principalOf(req);
  return { userId: p.userId, email: p.email, ip: ipOf(req) };
};
const uploadMw = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

/** Reconnect with a blank token keeps the saved token — but only for the
 *  SAME Page/number it was saved for. A different id with no token is a
 *  classified refusal, never a silent reuse of another Page's token. */
async function resolveConnectToken(clientKey: string, channel: ChannelKind,
  externalId: string, provided: unknown): Promise<string> {
  const token = validToken(provided);
  if (token) return token;
  if (String(provided || "").trim())
    throw new ClassifiedError(400, "That token looks invalid (too short or contains spaces). Paste the full token from Meta.", "CHANNEL_CONNECT_INVALID");
  const rows = await listChannelsForClient(clientKey, channel).catch(() => [] as ChannelRow[]);
  const existing = rows.find((r) => String(r.externalId) === externalId && r.tokenEncrypted);
  const saved = existing ? channelToken(existing) : null;
  if (saved) return saved;
  throw new ClassifiedError(400,
    channel === "facebook"
      ? "Give pageAccessToken (the Page access token from Meta). Leaving it blank only works when reconnecting the same Page that already has a saved token."
      : "Give accessToken (from Meta WhatsApp setup). Leaving it blank only works when reconnecting the same number that already has a saved token.",
    "CHANNEL_CONNECT_INVALID");
}

export const Phase4Controller = {
  inbox: wrap(async (req, res) => {
    res.json({ success: true, data: await inbox(principalOf(req).clientKey, req.query) });
  }),
  lead: wrap(async (req, res) => {
    res.json({ success: true, data: await getLead(principalOf(req).clientKey, String(req.params.id)) });
  }),
  patchLead: wrap(async (req, res) => {
    res.json({ success: true, data: await patchLead(principalOf(req).clientKey, String(req.params.id), req.body || {}, actorOf(req)) });
  }),
  leadsCsv: wrap(async (req, res) => {
    const p = principalOf(req);
    const { csv, rows } = await leadsCsv(p.clientKey, req.query);
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "portal.leads.export",
      ip: ipOf(req), metadata: { rows, status: String(req.query.status || "") || null } });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.status(200).send(csv);
  }),
  conversation: wrap(async (req, res) => {
    res.json({ success: true, data: await conversationThread(principalOf(req).clientKey, String(req.params.sessionId || req.params.id)) });
  }),
  unansweredFaq: wrap(async (req, res) => {
    const out = await unansweredToFaq(principalOf(req).clientKey, String(req.params.id), req.body || {}, actorOf(req));
    res.status(out.created ? 201 : 200).json({ success: true, data: out });
  }),
  /* Answer-and-learn: typed answer → approved FAQ + published indexed
     memory + queue resolved, in one step (no second approval). */
  unansweredAnswer: wrap(async (req, res) => {
    const p = principalOf(req);
    const out = await answerUnansweredQuestion(p.clientKey, String(req.params.id), req.body || {},
      { actorId: p.userId, actorType: "portal", label: p.email || p.userId, ip: ipOf(req) });
    res.status(out.created ? 201 : 200).json({ success: true, data: out });
  }),
  /* Delete a queue row: soft delete, tenant-scoped, audited (staff+). */
  unansweredDelete: wrap(async (req, res) => {
    const p = principalOf(req);
    const out = await deleteUnansweredQuestion(p.clientKey, String(req.params.id),
      { actorId: p.userId, actorType: "portal", label: p.email || p.userId, ip: ipOf(req) });
    res.json({ success: true, data: out });
  }),

  channels: wrap(async (req, res) => {
    res.json({ success: true, data: await portalChannels(principalOf(req).clientKey, baseUrlOf(req)) });
  }),
  facebookConnect: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    const pageId = validExternalId(b.pageId);
    if (!pageId)
      throw new ClassifiedError(400, "Give pageId (the numeric Facebook Page id).", "CHANNEL_CONNECT_INVALID");
    const token = await resolveConnectToken(p.clientKey, "facebook", pageId, b.pageAccessToken || b.token);
    const out = await connectChannel(p.clientKey, "facebook",
      { externalId: pageId, token, config: { pageName: b.pageName ? String(b.pageName).slice(0, 120) : null } },
      baseUrlOf(req), actorOf(req));
    res.status(201).json({ success: true, data: out });
  }),
  whatsappConnect: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    const phoneNumberId = validExternalId(b.phoneNumberId);
    if (!phoneNumberId)
      throw new ClassifiedError(400, "Give phoneNumberId (from Meta WhatsApp setup).", "CHANNEL_CONNECT_INVALID");
    const token = await resolveConnectToken(p.clientKey, "whatsapp", phoneNumberId, b.accessToken || b.token);
    const out = await connectChannel(p.clientKey, "whatsapp",
      { externalId: phoneNumberId, token,
        config: { displayPhoneNumber: b.displayPhoneNumber ? String(b.displayPhoneNumber).slice(0, 32) : null } },
      baseUrlOf(req), actorOf(req));
    res.status(201).json({ success: true, data: out });
  }),
  facebookDisconnect: wrap(async (req, res) => {
    res.json({ success: true, data: await disconnectChannel(principalOf(req).clientKey, "facebook", baseUrlOf(req), actorOf(req)) });
  }),
  whatsappDisconnect: wrap(async (req, res) => {
    res.json({ success: true, data: await disconnectChannel(principalOf(req).clientKey, "whatsapp", baseUrlOf(req), actorOf(req)) });
  }),
  facebookTest: wrap(async (req, res) => {
    res.json({ success: true, data: await testChannel(principalOf(req).clientKey, "facebook", baseUrlOf(req), actorOf(req)) });
  }),
  whatsappTest: wrap(async (req, res) => {
    res.json({ success: true, data: await testChannel(principalOf(req).clientKey, "whatsapp", baseUrlOf(req), actorOf(req)) });
  }),

  memoryList: wrap(async (req, res) => {
    res.json({ success: true, data: await listMemoryPaged(principalOf(req).clientKey, req.query) });
  }),
  documents: wrap(async (req, res) => {
    res.json({ success: true, data: await listDocuments(principalOf(req).clientKey, req.query) });
  }),
  uploadDocument: [
    (req: Request, res: Response, next: any) => uploadMw.single("file")(req, res, (err: any) => {
      if (!err) return next();
      const tooLarge = err.code === "LIMIT_FILE_SIZE";
      const { body } = errorBody(new ClassifiedError(tooLarge ? 413 : 400,
        tooLarge ? "File is too large (max 5 MB)." : `Upload failed: ${err.message}`,
        tooLarge ? "DOCUMENT_TOO_LARGE" : "DOCUMENT_REQUIRED"));
      res.status(tooLarge ? 413 : 400).json(body);
    }),
    wrap(async (req, res) => {
      const p = principalOf(req);
      const out = await uploadDocument(p.clientKey, (req as any).file, req.body || {}, actorOf(req));
      res.status(201).json({ success: true, data: out });
    }),
  ] as any,
  deleteDocument: wrap(async (req, res) => {
    res.json({ success: true, data: await deleteDocument(principalOf(req).clientKey, String(req.params.id), actorOf(req)) });
  }),
  reindexDocument: wrap(async (req, res) => {
    res.json({ success: true, data: await reindexDocument(principalOf(req).clientKey, String(req.params.id), actorOf(req)) });
  }),
  sources: wrap(async (req, res) => {
    res.json({ success: true, data: await listSourcesEnriched(principalOf(req).clientKey) });
  }),
  createSource: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    const out = await startCrawl(p.clientKey, String(b.url || b.startUrl || ""), b, actorOf(req));
    res.status(out.statusCode).json({ success: true, data: out.data });
  }),
  refreshSource: wrap(async (req, res) => {
    const p = principalOf(req); const b = (req.body || {}) as any;
    const source = await MemorySourceService.getSource(p.clientKey, String(req.params.id));
    if (!source) throw new ClassifiedError(404, "Website source not found for this client.", "MEMORY_SOURCE_NOT_FOUND");
    if (b.wait === true) {
      const out = await refreshSource(p.clientKey, String(req.params.id), {}, p.email);
      void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "portal.memory.source.refresh",
        entity: "MemoryRun", entityId: out.run.id, ip: ipOf(req), metadata: { status: out.run.status } });
      res.json({ success: true, data: { started: true, status: out.run.status, run: out.run, source: out.source } });
      return;
    }
    void refreshSource(p.clientKey, String(req.params.id), {}, p.email)
      .then((out) => audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId,
        action: "portal.memory.source.refresh", entity: "MemoryRun", entityId: out.run.id, ip: ipOf(req),
        metadata: { status: out.run.status } }))
      .catch((e: any) => audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId,
        action: "portal.memory.source.refresh.failed", entity: "MemorySource", entityId: String(req.params.id),
        ip: ipOf(req), metadata: { error: String(e?.message || e).slice(0, 300) } }));
    res.status(202).json({ success: true, data: { started: true, status: "queued", sourceId: String(req.params.id),
      note: "Refresh started — poll GET /api/portal/memory/sources for progress." } });
  }),
  deleteSource: wrap(async (req, res) => {
    const p = principalOf(req);
    const out = await MemorySourceService.deleteSource(p.clientKey, String(req.params.id));
    if (!out) throw new ClassifiedError(404, "Website source not found for this client.", "MEMORY_SOURCE_NOT_FOUND");
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "portal.memory.source.delete",
      entity: "MemorySource", entityId: String(req.params.id), ip: ipOf(req), metadata: out });
    res.json({ success: true, data: { id: String(req.params.id), deleted: true, ...out } });
  }),
};

export { retrieveKnowledge }; // re-export for tests proving searchability
