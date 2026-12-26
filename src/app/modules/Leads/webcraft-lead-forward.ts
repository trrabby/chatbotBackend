/**
 * WebCraft own-client lead forwarding (26 Dec 2026, no licence keys).
 *
 * Leads captured by the platform's OWN chatbot client only
 * (`webcraft-chatbot`, i.e. OWN_CLIENT_KEY() — env
 * CHATBOT_OWN_CLIENT_KEY / OWN_CLIENT_KEY, default `webcraft-chatbot`)
 * are ALSO forwarded to the WebCraft website contact endpoint so they
 * land in WebCraft's own Leads Center, not only in this platform's
 * portal inbox (the portal lead is always saved first, unchanged).
 * Every other client's leads are NEVER forwarded — their leads belong
 * to that client alone.
 *
 * Endpoint: POST https://api.webcraft.com.bd/api/contact
 * (override: WEBCRAFT_LEAD_API_URL). Payload:
 *   { name, email, phone, projectType, message, utmSource: "chatbot",
 *     landingPage }
 * `projectType` carries the interest (product/package the visitor asked
 * about); `message` carries a proper lead summary: interest, contact,
 * language, source page/domain/channel, cautiously inferred intent +
 * urgency, and the recent sanitised conversation turns.
 *
 * The endpoint requires a valid email and a name of >= 2 characters.
 * A phone-only lead (or a too-short/missing name) is therefore NOT
 * sent and NO email is ever invented for it: it waits in the durable
 * BackgroundJob queue (type `webcraft.lead.forward`, one job per lead
 * via dedupeKey) with status/error stored in the job payload. When a
 * later lead update brings a valid email + name, the same job sends.
 * Send failures retry with backoff (processor/scheduler below, same
 * single-instance timer pattern as the mirror/memory schedulers);
 * success marks the job done. A lead update re-forwards ONLY when the
 * contact info (name/email/phone) actually changed — never a duplicate
 * for the same contact.
 *
 * Enablement (safety): forwarding runs when
 * WEBCRAFT_LEAD_FORWARD_ENABLED=true, or WEBCRAFT_LEAD_API_URL is set
 * (an explicit target was chosen), or NODE_ENV=production. Explicit
 * WEBCRAFT_LEAD_FORWARD_ENABLED=false always disables. This keeps dev
 * machines and the test suite from posting real leads to the live
 * WebCraft endpoint by accident; production forwards by default.
 */
import { createHash } from "node:crypto";
import { prisma } from "../../../shared/prisma";
import { OWN_CLIENT_KEY } from "../Platform/own-client";
import { normalisePhone } from "./leads";

const db = (): any => prisma as any;

export const WEBCRAFT_LEAD_JOB_TYPE = "webcraft.lead.forward";
export const WEBCRAFT_LEAD_DEFAULT_URL = "https://api.webcraft.com.bd/api/contact";
const MAX_ATTEMPTS_DEFAULT = 5;
/** Retry delays after attempt 1, 2, 3, 4 (attempt 5 exhausts -> failed). */
const BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 6 * 60 * 60_000];
/** How often a not-yet-sendable (awaiting email/name) job is re-checked
 *  against the fresh lead row. A lead update sends immediately anyway. */
const AWAITING_RECHECK_MS = 60 * 60_000;
/** Awaiting-contact jobs older than this are closed as failed (the
 *  visitor never gave an email; the portal lead remains). */
const AWAITING_MAX_MS = 90 * 24 * 60 * 60_000;
const STALE_RUNNING_MS = 10 * 60_000;

export const webcraftLeadApiUrl = (env: NodeJS.ProcessEnv = process.env): string =>
  String(env.WEBCRAFT_LEAD_API_URL || "").trim() || WEBCRAFT_LEAD_DEFAULT_URL;

export function webcraftLeadForwardEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = String(env.WEBCRAFT_LEAD_FORWARD_ENABLED || "").trim().toLowerCase();
  if (flag === "false" || flag === "0" || flag === "off") return false;
  if (flag === "true" || flag === "1" || flag === "on") return true;
  if (String(env.WEBCRAFT_LEAD_API_URL || "").trim()) return true;
  return env.NODE_ENV === "production";
}

export const isOwnClientKey = (clientKey: string): boolean =>
  String(clientKey || "") === OWN_CLIENT_KEY();

/* ── lead + context shapes ─────────────────────────────────────────────── */

export interface LeadForwardLead {
  id: string; clientKey: string; name?: string; phone?: string; email?: string;
  productInterest?: string; source?: string; channel?: string; address?: string;
}
export interface LeadForwardTurn { role: "user" | "assistant"; content: string }
export interface LeadForwardContext {
  /** Interest/product/package in focus (wins over lead.productInterest). */
  interest?: string;
  /** Reply language/script: en | bn | banglish (or a free label). */
  language?: string;
  channel?: string;
  /** Lead source tag (buy_intent, offer_followup, preset:callback, …). */
  source?: string;
  /** Page the visitor was on (landing page); query/hash are stripped. */
  landingPage?: string;
  pageUrl?: string;
  domain?: string;
  /** Chat intent at capture (buy, human, …), for cautious inference. */
  intent?: string;
  /** Explicit urgency label from the caller; inferred when absent. */
  urgency?: string;
  /** Recent conversation turns (sanitised + capped before storage). */
  conversation?: LeadForwardTurn[];
}

export interface WebcraftLeadSummary {
  interest: string;
  contact: { name: string; phone: string; email: string };
  language: string;
  sourcePage: string;
  domain: string;
  channel: string;
  source: string;
  intent: string;
  urgency: string;
  conversation: LeadForwardTurn[];
}

/* ── sanitising helpers ────────────────────────────────────────────────── */

const clean = (v: unknown, cap: number): string =>
  String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, cap);

/** One conversation turn, safe to store/forward: whitespace collapsed,
 *  secret-shaped tokens redacted, and the visitor's own phone/email
 *  replaced by markers (the real values ride in the contact fields). */
export function sanitiseLeadTurn(content: unknown, cap = 300): string {
  return clean(content, cap * 2)
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]")
    .replace(/\b(sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|EAAB[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,})\b/g, "[redacted]")
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[email]")
    .replace(/\+?\d[\d\s-]{8,16}\d/g, "[phone]")
    .slice(0, cap)
    .trim();
}

export function sanitiseConversation(turns?: LeadForwardTurn[], maxTurns = 8): LeadForwardTurn[] {
  if (!Array.isArray(turns)) return [];
  return turns
    .filter((t) => t && (t.role === "user" || t.role === "assistant") && String(t.content || "").trim())
    .slice(-maxTurns)
    .map((t) => ({ role: t.role, content: sanitiseLeadTurn(t.content) }))
    .filter((t) => t.content.length > 0);
}

/** Landing page: http(s) URL only, query + hash stripped (they can carry
 *  tokens), capped. Falls back to the domain, then the WebCraft site. */
export function sanitiseLandingPage(ctx: LeadForwardContext = {}): { landingPage: string; domain: string } {
  const raw = clean(ctx.landingPage || ctx.pageUrl || "", 500);
  if (raw) {
    try {
      const u = new URL(raw);
      if (u.protocol === "http:" || u.protocol === "https:")
        return { landingPage: `${u.origin}${u.pathname}`.slice(0, 500), domain: u.hostname.toLowerCase() };
    } catch { /* fall through to domain fallback */ }
  }
  const domain = clean(ctx.domain || "", 120).toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain))
    return { landingPage: `https://${domain}`, domain };
  return { landingPage: "https://webcraft.com.bd", domain: "webcraft.com.bd" };
}

const languageLabel = (raw: string, turns: LeadForwardTurn[]): string => {
  const v = clean(raw, 30).toLowerCase();
  if (v === "bn" || v === "bangla" || v === "bengali") return "Bangla";
  if (v === "banglish") return "Banglish (Roman Bangla)";
  if (v === "en" || v === "english") return "English";
  if (v) return clean(raw, 30);
  const userText = turns.filter((t) => t.role === "user").map((t) => t.content).join(" ");
  if (/[\u0980-\u09FF]/.test(userText)) return "Bangla";
  return userText ? "English" : "Not stated";
};

/** Cautious intent/urgency inference — labelled as inferred in the
 *  summary, never presented as something the visitor promised. */
export function inferIntentUrgency(
  source: string, intent: string, turns: LeadForwardTurn[], explicitUrgency?: string,
): { intent: string; urgency: string } {
  const s = clean(source, 60).toLowerCase();
  const i = clean(intent, 40).toLowerCase();
  let intentLabel = "General enquiry / callback request (inferred)";
  if (s === "buy_intent" || i === "buy") intentLabel = "Wants to buy / start (inferred from buy intent)";
  else if (s === "custom_quote") intentLabel = "Asked for a custom quote (inferred)";
  else if (s === "offer_followup") intentLabel = "Interested — accepted a follow-up offer (inferred)";
  else if (s === "support" || i === "human") intentLabel = "Wants support / to talk to a person (inferred)";
  else if (s.startsWith("preset")) intentLabel = "Requested a callback from a preset button (inferred)";
  else if (s === "stock_alert" || s === "out_of_stock") intentLabel = "Stock alert / notify-when-available (inferred)";
  else if (s.includes("order")) intentLabel = "Order-related lead (inferred)";

  let urgency = clean(explicitUrgency || "", 80);
  if (!urgency) {
    const userText = turns.filter((t) => t.role === "user").map((t) => t.content).join(" ");
    if (/\b(urgent|urgently|asap|today|immediately|right now|ekhoni|ajkei)\b|জরুরি|আজই|এখনই/i.test(userText))
      urgency = "High — visitor mentioned urgency/today (inferred)";
    else if (s === "buy_intent" || i === "buy")
      urgency = "Normal — buying intent, follow up promptly (inferred)";
    else urgency = "Normal (inferred)";
  }
  return { intent: intentLabel, urgency };
}

/** The proper lead summary: interest, contact, language, source
 *  page/domain/channel, inferred intent/urgency, recent turns. */
export function buildWebcraftLeadSummary(
  lead: LeadForwardLead, ctx: LeadForwardContext = {},
): WebcraftLeadSummary {
  const conversation = sanitiseConversation(ctx.conversation);
  const { landingPage, domain } = sanitiseLandingPage(ctx);
  const source = clean(ctx.source || lead.source || "", 60);
  const { intent, urgency } = inferIntentUrgency(source, ctx.intent || "", conversation, ctx.urgency);
  return {
    interest: clean(ctx.interest || lead.productInterest || "", 160),
    contact: {
      name: clean(lead.name || "", 120),
      phone: clean(lead.phone || "", 40),
      email: clean(lead.email || "", 160).toLowerCase(),
    },
    language: languageLabel(ctx.language || "", conversation),
    sourcePage: landingPage,
    domain,
    channel: clean(ctx.channel || lead.channel || "web", 30) || "web",
    source,
    intent,
    urgency,
    conversation,
  };
}

/** Human-readable summary text for the forwarded `message` (always
 *  >= 10 characters) and, in shorter form, the portal lead note. */
export function renderLeadSummaryText(summary: WebcraftLeadSummary, opts: { short?: boolean } = {}): string {
  const c = summary.contact;
  const lines = [
    "Chatbot lead summary",
    `Interest: ${summary.interest || "WebCraft enquiry (no specific product/package stated)"}`,
    `Contact: ${[c.name && `name ${c.name}`, c.phone && `phone ${c.phone}`, c.email && `email ${c.email}`].filter(Boolean).join(", ") || "not stated"}`,
    `Language: ${summary.language}`,
    `Source: ${summary.channel} chat on ${summary.domain} (${summary.sourcePage})${summary.source ? `, source tag ${summary.source}` : ""}`,
    `Intent: ${summary.intent}`,
    `Urgency: ${summary.urgency}`,
  ];
  const turns = opts.short ? summary.conversation.slice(-3) : summary.conversation;
  if (turns.length) {
    lines.push("Recent conversation:");
    for (const t of turns)
      lines.push(`- ${t.role === "user" ? "Visitor" : "Bot"}: ${opts.short ? t.content.slice(0, 160) : t.content}`);
  }
  const text = lines.join("\n");
  return (opts.short ? text.slice(0, 1700) : text.slice(0, 4000)).trim();
}

/* ── portal lead note ──────────────────────────────────────────────────── */

const NOTE_START = "[chatbot-summary]";
const NOTE_END = "[/chatbot-summary]";
/** Short summary block stored on the portal lead's note, so staff see
 *  interest/language/source/intent without opening the conversation. */
export const leadSummaryNote = (summary: WebcraftLeadSummary): string =>
  `${NOTE_START}\n${renderLeadSummaryText(summary, { short: true })}\n${NOTE_END}`;
/** Insert/replace our summary block in the lead note, preserving any
 *  staff-written text outside the markers. Total capped at 2000 chars
 *  (the portal note limit). */
export function mergeLeadSummaryNote(existingNote: string | null | undefined, summary: WebcraftLeadSummary): string {
  const block = leadSummaryNote(summary);
  const existing = String(existingNote || "");
  const start = existing.indexOf(NOTE_START);
  const end = existing.indexOf(NOTE_END);
  let merged: string;
  if (start >= 0 && end > start)
    merged = `${existing.slice(0, start)}${block}${existing.slice(end + NOTE_END.length)}`.trim();
  else merged = existing.trim() ? `${existing.trim()}\n\n${block}` : block;
  if (merged.length <= 2000) return merged;
  // Staff text wins the space; shrink our block to fit.
  const staff = (start >= 0 && end > start
    ? `${existing.slice(0, start)}${existing.slice(end + NOTE_END.length)}` : existing).trim();
  const room = Math.max(0, 2000 - staff.length - 2);
  const shrunk = block.slice(0, room).trim();
  return (staff ? `${staff}\n\n${shrunk}` : shrunk).slice(0, 2000);
}

export interface WebcraftLeadPayload {
  name: string; email: string; phone: string; projectType: string;
  message: string; utmSource: "chatbot"; landingPage: string;
}

export function buildWebcraftLeadPayload(summary: WebcraftLeadSummary): WebcraftLeadPayload {
  const message = renderLeadSummaryText(summary);
  return {
    name: summary.contact.name,
    email: summary.contact.email,
    phone: summary.contact.phone,
    projectType: (summary.interest || "WebCraft enquiry via chatbot").slice(0, 120),
    message: message.length >= 10 ? message : `${message} (chatbot lead)`,
    utmSource: "chatbot",
    landingPage: summary.sourcePage,
  };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Endpoint contract: valid email + name >= 2 chars. Never invent either. */
export function webcraftLeadSendable(summary: WebcraftLeadSummary): { ok: boolean; reason?: string } {
  if (!summary.contact.email) return { ok: false, reason: "awaiting_email" };
  if (!EMAIL_RE.test(summary.contact.email)) return { ok: false, reason: "invalid_email" };
  if (summary.contact.name.trim().length < 2) return { ok: false, reason: "awaiting_name" };
  return { ok: true };
}

/** Contact-info fingerprint: a re-forward happens only when this changes. */
export const contactFingerprint = (summary: WebcraftLeadSummary): string =>
  createHash("sha256").update([
    summary.contact.name.trim().toLowerCase(),
    summary.contact.email.trim().toLowerCase(),
    normalisePhone(summary.contact.phone),
  ].join("|")).digest("hex");

/* ── durable job queue ─────────────────────────────────────────────────── */

export interface ForwardResult {
  status: "sent" | "queued" | "awaiting_contact" | "already_sent" | "failed"
    | "skipped_other_client" | "skipped_disabled" | "error";
  jobId?: string;
  error?: string;
}

interface JobPayload {
  leadId: string; clientKey: string;
  summary: WebcraftLeadSummary;
  forward: {
    status: "queued" | "awaiting_contact" | "sent" | "failed";
    reason?: string;
    lastError?: string | null;
    httpStatus?: number | null;
    lastAttemptAt?: string | null;
    sentAt?: string | null;
    awaitingSince?: string | null;
    contactFingerprint: string;
    sentFingerprint?: string | null;
  };
}

const dedupeKeyFor = (leadId: string): string => `${WEBCRAFT_LEAD_JOB_TYPE}:${leadId}`;
const backoffMs = (attempts: number): number =>
  BACKOFF_MS[Math.min(Math.max(attempts - 1, 0), BACKOFF_MS.length - 1)];

async function findJob(leadId: string): Promise<any | null> {
  const dedupeKey = dedupeKeyFor(leadId);
  try { return await db().backgroundJob.findUnique({ where: { dedupeKey } }); }
  catch { return db().backgroundJob.findFirst({ where: { dedupeKey } }).catch(() => null); }
}

/** Merge a fresh summary over the stored one: new non-empty values win,
 *  a stored conversation/language/source survive a context-less update. */
function mergeSummary(oldS: WebcraftLeadSummary | undefined, fresh: WebcraftLeadSummary): WebcraftLeadSummary {
  if (!oldS) return fresh;
  return {
    interest: fresh.interest || oldS.interest || "",
    contact: {
      name: fresh.contact.name || oldS.contact.name || "",
      phone: fresh.contact.phone || oldS.contact.phone || "",
      email: fresh.contact.email || oldS.contact.email || "",
    },
    language: fresh.language && fresh.language !== "Not stated" ? fresh.language : oldS.language || fresh.language,
    sourcePage: fresh.sourcePage || oldS.sourcePage,
    domain: fresh.domain || oldS.domain,
    channel: fresh.channel || oldS.channel || "web",
    source: fresh.source || oldS.source || "",
    intent: fresh.source || fresh.conversation.length ? fresh.intent : oldS.intent || fresh.intent,
    urgency: fresh.conversation.length ? fresh.urgency : oldS.urgency || fresh.urgency,
    conversation: fresh.conversation.length ? fresh.conversation : oldS.conversation || [],
  };
}

/**
 * Enqueue (or refresh) the durable forward job for an own-client lead.
 * Fast DB work only — no network — so lead capture can await this and
 * fire the send attempt in the background. Never throws.
 */
export async function enqueueWebcraftLeadForward(
  lead: LeadForwardLead, ctx: LeadForwardContext = {}, now = new Date(),
): Promise<ForwardResult & { job?: any }> {
  if (!isOwnClientKey(lead.clientKey)) return { status: "skipped_other_client" };
  if (!webcraftLeadForwardEnabled()) return { status: "skipped_disabled" };
  try {
    const existing = await findJob(lead.id);
    const oldPayload: JobPayload | undefined = existing?.payload;
    const summary = mergeSummary(oldPayload?.summary, buildWebcraftLeadSummary(lead, ctx));
    const fingerprint = contactFingerprint(summary);
    const sentFingerprint = oldPayload?.forward?.sentFingerprint || null;

    // Already forwarded with exactly this contact info: no duplicate,
    // whatever else (interest/status/note) changed on the lead.
    if (existing?.status === "done" && sentFingerprint === fingerprint)
      return { status: "already_sent", jobId: String(existing.id), job: existing };

    const sendable = webcraftLeadSendable(summary);
    const payload: JobPayload = {
      leadId: lead.id, clientKey: lead.clientKey, summary,
      forward: {
        status: sendable.ok ? "queued" : "awaiting_contact",
        reason: sendable.ok ? undefined : sendable.reason,
        lastError: oldPayload?.forward?.lastError ?? null,
        httpStatus: oldPayload?.forward?.httpStatus ?? null,
        lastAttemptAt: oldPayload?.forward?.lastAttemptAt ?? null,
        sentAt: oldPayload?.forward?.sentAt ?? null,
        awaitingSince: sendable.ok ? null
          : oldPayload?.forward?.awaitingSince || now.toISOString(),
        contactFingerprint: fingerprint,
        sentFingerprint,
      },
    };
    const runAt = sendable.ok ? now : new Date(now.getTime() + AWAITING_RECHECK_MS);
    // New contact info after a done/failed job re-arms the same row
    // (dedupe per lead preserved) with a fresh attempt budget.
    const rearm = existing && (existing.status === "done" || existing.status === "failed"
      || existing.status === "cancelled");
    // A job mid-attempt keeps its claim; attemptJob notices the changed
    // contact fingerprint on completion and re-queues instead of done.
    const running = existing?.status === "running";
    const data = {
      type: WEBCRAFT_LEAD_JOB_TYPE, clientKey: lead.clientKey,
      status: running ? "running" : "queued", payload, runAt,
      ...(rearm ? { attempts: 0, finishedAt: null, lastError: null } : {}),
      ...(running ? {} : { lockedAt: null, lockedBy: null }),
    };
    let job: any;
    if (existing) job = await db().backgroundJob.update({ where: { id: existing.id }, data });
    else {
      try {
        job = await db().backgroundJob.create({
          data: { ...data, dedupeKey: dedupeKeyFor(lead.id), maxAttempts: MAX_ATTEMPTS_DEFAULT },
        });
      } catch (e: any) {
        // Concurrent capture created it first (unique dedupeKey): refresh.
        if (e?.code !== "P2002" && !/unique/i.test(String(e?.message || ""))) throw e;
        const raced = await findJob(lead.id);
        if (!raced) throw e;
        job = await db().backgroundJob.update({ where: { id: raced.id }, data });
      }
    }
    return { status: sendable.ok ? "queued" : "awaiting_contact", jobId: String(job.id), job };
  } catch (e: any) {
    return { status: "error", error: String(e?.message || e).slice(0, 300) };
  }
}

type FetchFn = typeof fetch;

/** One send attempt for a claimed job row. Updates status/error in the
 *  job payload + columns; schedules the retry with backoff on failure. */
async function attemptJob(job: any, opts: { now?: Date; fetchFn?: FetchFn } = {}): Promise<ForwardResult> {
  const now = opts.now || new Date();
  const payload: JobPayload = job.payload || {};
  const summary = payload.summary as WebcraftLeadSummary;
  const sendable = webcraftLeadSendable(summary);
  if (!sendable.ok) {
    const awaitingSince = payload.forward?.awaitingSince
      ? new Date(payload.forward.awaitingSince).getTime() : now.getTime();
    const expired = now.getTime() - awaitingSince > AWAITING_MAX_MS;
    const nextPayload: JobPayload = { ...payload, forward: { ...payload.forward,
      status: expired ? "failed" : "awaiting_contact", reason: sendable.reason,
      awaitingSince: payload.forward?.awaitingSince || now.toISOString(),
      lastError: expired ? `No valid email/name within 90 days (${sendable.reason}); portal lead kept.` : payload.forward?.lastError ?? null } };
    await db().backgroundJob.update({ where: { id: job.id }, data: {
      status: expired ? "failed" : "queued", payload: nextPayload,
      runAt: new Date(now.getTime() + AWAITING_RECHECK_MS),
      lockedAt: null, lockedBy: null,
      ...(expired ? { finishedAt: now, lastError: nextPayload.forward.lastError } : {}),
    } }).catch(() => null);
    return { status: expired ? "failed" : "awaiting_contact", jobId: String(job.id) };
  }

  const fetchFn = opts.fetchFn || globalThis.fetch;
  const timeoutMs = Math.max(1_000, Number(process.env.WEBCRAFT_LEAD_TIMEOUT_MS || 10_000) || 10_000);
  let httpStatus: number | null = null;
  let error: string | null = null;
  try {
    const res = await fetchFn(webcraftLeadApiUrl(), {
      method: "POST",
      headers: { "content-type": "application/json", "x-source": "webcraft-chatbot" },
      body: JSON.stringify(buildWebcraftLeadPayload(summary)),
      signal: AbortSignal.timeout(timeoutMs),
    });
    httpStatus = res.status;
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      error = `WebCraft contact endpoint HTTP ${res.status}: ${clean(body, 240)}`.trim();
    }
  } catch (e: any) {
    error = `WebCraft contact endpoint unreachable: ${String(e?.message || e).slice(0, 240)}`;
  }

  if (!error) {
    // Contact info changed while this attempt was in flight: the send
    // above carried the old contact, so re-queue for the new one
    // (sentFingerprint records what actually went out).
    const current = await db().backgroundJob.findUnique({ where: { id: job.id } }).catch(() => null);
    const currentPayload: JobPayload | undefined = current?.payload;
    if (currentPayload?.forward?.contactFingerprint
        && currentPayload.forward.contactFingerprint !== payload.forward.contactFingerprint) {
      const nextPayload: JobPayload = { ...currentPayload, forward: { ...currentPayload.forward,
        status: "queued", lastError: null, httpStatus,
        lastAttemptAt: now.toISOString(), sentAt: now.toISOString(),
        sentFingerprint: payload.forward.contactFingerprint } };
      await db().backgroundJob.update({ where: { id: job.id }, data: {
        status: "queued", payload: nextPayload, runAt: now, lastError: null,
        lockedAt: null, lockedBy: null,
      } }).catch(() => null);
      return { status: "queued", jobId: String(job.id) };
    }
    const nextPayload: JobPayload = { ...payload, forward: { ...payload.forward,
      status: "sent", reason: undefined, lastError: null, httpStatus,
      lastAttemptAt: now.toISOString(), sentAt: now.toISOString(),
      sentFingerprint: payload.forward.contactFingerprint } };
    await db().backgroundJob.update({ where: { id: job.id }, data: {
      status: "done", payload: nextPayload, finishedAt: now, lastError: null,
      lockedAt: null, lockedBy: null,
    } }).catch(() => null);
    return { status: "sent", jobId: String(job.id) };
  }

  const attempts = Number(job.attempts || 0) + 1;
  const maxAttempts = Number(job.maxAttempts || MAX_ATTEMPTS_DEFAULT);
  const exhausted = attempts >= maxAttempts;
  const nextPayload: JobPayload = { ...payload, forward: { ...payload.forward,
    status: exhausted ? "failed" : "queued", lastError: error, httpStatus,
    lastAttemptAt: now.toISOString() } };
  await db().backgroundJob.update({ where: { id: job.id }, data: {
    status: exhausted ? "failed" : "queued", payload: nextPayload,
    attempts, lastError: error, lockedAt: null, lockedBy: null,
    runAt: new Date(now.getTime() + backoffMs(attempts)),
    ...(exhausted ? { finishedAt: now } : {}),
  } }).catch(() => null);
  return { status: exhausted ? "failed" : "queued", jobId: String(job.id), error };
}

/** Claim (queued -> running) then attempt one job by id. The claim is
 *  the lock: a concurrent processor/immediate attempt loses cleanly. */
export async function attemptWebcraftLeadJob(
  jobId: string, opts: { now?: Date; fetchFn?: FetchFn } = {},
): Promise<ForwardResult> {
  const now = opts.now || new Date();
  try {
    const claimed = await db().backgroundJob.updateMany({
      where: { id: jobId, type: WEBCRAFT_LEAD_JOB_TYPE, status: "queued" },
      data: { status: "running", lockedAt: now, lockedBy: `pid-${process.pid}` },
    });
    if (!claimed?.count) return { status: "queued", jobId };
    const job = await db().backgroundJob.findUnique({ where: { id: jobId } })
      .catch(() => db().backgroundJob.findFirst({ where: { id: jobId } }));
    if (!job) return { status: "error", jobId, error: "job_not_found" };
    return attemptJob(job, opts);
  } catch (e: any) {
    return { status: "error", jobId, error: String(e?.message || e).slice(0, 300) };
  }
}

/** Enqueue + attempt now (awaited). Lead capture uses enqueue + a
 *  background attempt instead, so a slow endpoint never delays chat. */
export async function queueOrForwardWebcraftLead(
  lead: LeadForwardLead, ctx: LeadForwardContext = {},
  opts: { now?: Date; fetchFn?: FetchFn } = {},
): Promise<ForwardResult> {
  const enqueued = await enqueueWebcraftLeadForward(lead, ctx, opts.now);
  if (enqueued.status !== "queued" || !enqueued.jobId) return enqueued;
  return attemptWebcraftLeadJob(enqueued.jobId, opts);
}

/**
 * Retry processor: reclaim stale running jobs, then attempt every due
 * queued job. Before sending, the fresh lead row is re-read and merged
 * (an email added through any path unblocks an awaiting job; a deleted
 * lead cancels its job). Sequential — honest single-instance pattern,
 * same as runDueSources/runDueMirrorSyncs.
 */
export async function processDueWebcraftLeadJobs(
  opts: { now?: Date; limit?: number; fetchFn?: FetchFn } = {},
): Promise<{ processed: number; results: ForwardResult[] }> {
  const now = opts.now || new Date();
  const results: ForwardResult[] = [];
  if (!webcraftLeadForwardEnabled()) return { processed: 0, results };
  try {
    await db().backgroundJob.updateMany({
      where: { type: WEBCRAFT_LEAD_JOB_TYPE, status: "running",
        lockedAt: { lt: new Date(now.getTime() - STALE_RUNNING_MS) } },
      data: { status: "queued", lockedAt: null, lockedBy: null },
    }).catch(() => null);
    const due: any[] = await db().backgroundJob.findMany({
      where: { type: WEBCRAFT_LEAD_JOB_TYPE, status: "queued", runAt: { lte: now } },
      orderBy: { runAt: "asc" }, take: Math.min(100, Math.max(1, opts.limit || 20)),
    });
    for (const row of due || []) {
      const payload: JobPayload = row.payload || {};
      // Refresh contact from the live lead row before deciding.
      const leadRow = payload.leadId
        ? await db().lead.findFirst({ where: { id: payload.leadId } }).catch(() => null)
        : null;
      if (payload.leadId && !leadRow) {
        await db().backgroundJob.update({ where: { id: row.id }, data: {
          status: "cancelled", finishedAt: now, lastError: "Lead no longer exists; forward cancelled.",
          payload: { ...payload, forward: { ...payload.forward, status: "failed",
            lastError: "Lead no longer exists; forward cancelled." } },
        } }).catch(() => null);
        results.push({ status: "failed", jobId: String(row.id), error: "lead_not_found" });
        continue;
      }
      if (leadRow && !leadRow.deletedAt) {
        const refreshed = await enqueueWebcraftLeadForward({
          id: String(leadRow.id), clientKey: String(leadRow.clientKey),
          name: leadRow.name, phone: leadRow.phone, email: leadRow.email,
          productInterest: leadRow.productInterest || undefined,
          source: leadRow.source || undefined, channel: leadRow.channel,
        }, {
          interest: payload.summary?.interest, language: payload.summary?.language,
          landingPage: payload.summary?.sourcePage, domain: payload.summary?.domain,
          source: payload.summary?.source, channel: payload.summary?.channel,
          conversation: payload.summary?.conversation,
        }, now);
        if (refreshed.status === "already_sent") { results.push(refreshed); continue; }
        if (refreshed.status === "awaiting_contact") {
          // Still no email/name: enqueue already pushed runAt out.
          results.push(refreshed); continue;
        }
      } else if (leadRow?.deletedAt) {
        await db().backgroundJob.update({ where: { id: row.id }, data: {
          status: "cancelled", finishedAt: now, lastError: "Lead deleted; forward cancelled.",
        } }).catch(() => null);
        results.push({ status: "failed", jobId: String(row.id), error: "lead_deleted" });
        continue;
      }
      results.push(await attemptWebcraftLeadJob(String(row.id), opts));
    }
  } catch { /* processor is best-effort; jobs stay queued for next tick */ }
  return { processed: results.length, results };
}

let schedulerTimer: ReturnType<typeof setInterval> | null = null;
/** Background retry timer. Interval env
 *  WEBCRAFT_LEAD_FORWARD_INTERVAL_SEC (default 60, 0 = off). */
export function startWebcraftLeadForwardScheduler(): void {
  const secs = Number(process.env.WEBCRAFT_LEAD_FORWARD_INTERVAL_SEC ?? 60);
  if (!Number.isFinite(secs) || secs <= 0 || schedulerTimer) return;
  const tick = () => {
    processDueWebcraftLeadJobs().catch((e) =>
      console.error("[webcraft-lead] retry processor failed:", e?.message || e));
  };
  schedulerTimer = setInterval(tick, Math.max(5, secs) * 1000);
  (schedulerTimer as any).unref?.();
  setTimeout(tick, 10_000).unref?.();
}
export function stopWebcraftLeadForwardScheduler(): void {
  if (schedulerTimer) clearInterval(schedulerTimer);
  schedulerTimer = null;
}
