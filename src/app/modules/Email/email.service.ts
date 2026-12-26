/**
 * Settings/email round (17 Dec 2026) — platform SMTP + notification email.
 *
 * Config lives in the settings registry (chatbot_settings rows):
 *  - platform scope: smtp_enabled/host/port/secure/user/password(secret,
 *    AES-256-GCM at rest, set-not-shown)/from_name/from_email/reply_to.
 *    SMTP_* env vars are a fallback only; saved registry values win.
 *  - platform + client scope: email_invite/lead/alert_enabled toggles and
 *    subject templates; client scope adds notification / lead-notification /
 *    alert recipient emails.
 * Sending is a REAL nodemailer SMTP attempt. Failures are classified
 * (auth / host / port / TLS / timeout / recipient / not-configured) with
 * English + Bangla messages — success is never faked, and the password
 * never appears in any result, log or audit row.
 */
import nodemailer from "nodemailer";
import { prisma } from "../../../shared/prisma";
import { messageBnFor } from "../../../shared/errors";
import { audit } from "../Platform/platform.audit";
import { decryptSecret, isEncrypted } from "../Platform/platform.crypto";

const db = prisma as any;
export const isEmailAddress = (v: unknown): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || "").trim());

async function rowsFor(scopeKey: string): Promise<Record<string, string>> {
  const rows: any[] = await db.chatbotSetting.findMany({ where: { clientKey: scopeKey } }).catch(() => []);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}
const plain = (stored: string | undefined): string => {
  if (!stored) return "";
  if (isEncrypted(stored)) { try { return decryptSecret(stored); } catch { return ""; } }
  return stored;
};
const truthy = (v: unknown, dflt: boolean): boolean =>
  v === undefined || v === null || v === "" ? dflt : v === true || String(v).toLowerCase() === "true";

export interface SmtpConfig {
  enabled: boolean; host: string; port: number; secure: boolean;
  user: string; password: string; passwordSet: boolean;
  fromName: string; fromEmail: string; replyTo: string;
  configured: boolean; missing: string[]; source: "registry" | "env" | "mixed" | "none";
}
export interface SmtpOverrides {
  enabled?: unknown; host?: unknown; port?: unknown; secure?: unknown;
  user?: unknown; password?: unknown; fromName?: unknown; fromEmail?: unknown; replyTo?: unknown;
  // registry-key spellings accepted from the settings form
  smtp_enabled?: unknown; smtp_host?: unknown; smtp_port?: unknown; smtp_secure?: unknown;
  smtp_user?: unknown; smtp_password?: unknown; smtp_from_name?: unknown;
  smtp_from_email?: unknown; smtp_reply_to?: unknown;
}
const pick = (o: SmtpOverrides | undefined, a: keyof SmtpOverrides, b: keyof SmtpOverrides) =>
  o?.[a] !== undefined ? o[a] : o?.[b];

/** Resolve the effective SMTP config: explicit overrides (unsaved form
 *  values) > platform registry rows > SMTP_* env fallback. A blank
 *  password override means "use the saved one" (set-not-shown rule). */
export async function resolveSmtpConfig(overrides?: SmtpOverrides): Promise<SmtpConfig> {
  const rows = await rowsFor("platform");
  const env = process.env;
  const str = (ov: unknown, rowKey: string, envKey: string): { v: string; src: string } => {
    if (ov !== undefined && ov !== null && String(ov).trim() !== "") return { v: String(ov).trim(), src: "registry" };
    if (plain(rows[rowKey]).trim() !== "") return { v: plain(rows[rowKey]).trim(), src: "registry" };
    if ((env[envKey] || "").trim() !== "") return { v: String(env[envKey]).trim(), src: "env" };
    return { v: "", src: "none" };
  };
  const host = str(pick(overrides, "host", "smtp_host"), "smtp_host", "SMTP_HOST");
  const user = str(pick(overrides, "user", "smtp_user"), "smtp_user", "SMTP_USER");
  const fromName = str(pick(overrides, "fromName", "smtp_from_name"), "smtp_from_name", "SMTP_FROM_NAME");
  const fromEmail = str(pick(overrides, "fromEmail", "smtp_from_email"), "smtp_from_email", "SMTP_FROM_EMAIL");
  const replyTo = str(pick(overrides, "replyTo", "smtp_reply_to"), "smtp_reply_to", "SMTP_REPLY_TO");
  const pwOverride = pick(overrides, "password", "smtp_password");
  const password = pwOverride !== undefined && pwOverride !== null && String(pwOverride) !== ""
    ? String(pwOverride)
    : plain(rows.smtp_password) || env.SMTP_PASSWORD || "";
  const portRaw = pick(overrides, "port", "smtp_port");
  const port = Number(
    portRaw !== undefined && portRaw !== null && String(portRaw).trim() !== "" ? portRaw
    : plain(rows.smtp_port) || env.SMTP_PORT || 587,
  );
  const secureRaw = pick(overrides, "secure", "smtp_secure");
  const secure = secureRaw !== undefined && secureRaw !== null && String(secureRaw) !== ""
    ? truthy(secureRaw, false)
    : rows.smtp_secure !== undefined ? truthy(plain(rows.smtp_secure), port === 465)
    : env.SMTP_SECURE !== undefined && env.SMTP_SECURE !== "" ? truthy(env.SMTP_SECURE, port === 465)
    : port === 465;
  const enabledRaw = pick(overrides, "enabled", "smtp_enabled");
  const enabled = enabledRaw !== undefined && enabledRaw !== null && String(enabledRaw) !== ""
    ? truthy(enabledRaw, true)
    : rows.smtp_enabled !== undefined ? truthy(plain(rows.smtp_enabled), true)
    : truthy(env.SMTP_ENABLED, true);
  const cfg: SmtpConfig = {
    enabled, host: host.v, port: Number.isFinite(port) ? Math.floor(port) : 0, secure,
    user: user.v, password, passwordSet: password !== "",
    fromName: fromName.v || "WebCraft Chatbot",
    fromEmail: fromEmail.v || user.v, replyTo: replyTo.v,
    configured: false, missing: [],
    source: [host.src, user.src, fromEmail.src].includes("registry") && [host.src, user.src, fromEmail.src].includes("env")
      ? "mixed" : host.src === "env" ? "env" : host.src === "registry" ? "registry" : "none",
  };
  if (!cfg.host) cfg.missing.push("smtp_host");
  if (!cfg.port || cfg.port < 1 || cfg.port > 65535) cfg.missing.push("smtp_port");
  if (!cfg.fromEmail || !isEmailAddress(cfg.fromEmail)) cfg.missing.push("smtp_from_email");
  if (cfg.user && !cfg.password) cfg.missing.push("smtp_password");
  cfg.configured = cfg.missing.length === 0;
  return cfg;
}

/** API-safe SMTP view: password only as passwordSet, never the value. */
export const smtpPublicView = (c: SmtpConfig) => ({
  enabled: c.enabled, host: c.host, port: c.port, secure: c.secure, user: c.user,
  passwordSet: c.passwordSet, fromName: c.fromName, fromEmail: c.fromEmail,
  replyTo: c.replyTo, configured: c.configured, missing: c.missing, source: c.source,
});

export interface EmailSendResult {
  ok: boolean; code: string; message: string; messageBn: string;
  latencyMs: number; messageId?: string; accepted?: string[]; rejected?: string[];
  response?: string; detail?: string; smtp?: ReturnType<typeof smtpPublicView>;
}
const fail = (code: string, message: string, latencyMs: number, extra: Partial<EmailSendResult> = {}): EmailSendResult =>
  ({ ok: false, code, message, messageBn: messageBnFor(code, message), latencyMs, ...extra });

/** Classify a nodemailer/SMTP failure into a stable, user-actionable code. */
export function classifySmtpError(e: any): { code: string; message: string } {
  const code = String(e?.code || "");
  const resp = Number(e?.responseCode || 0);
  const text = `${e?.message || ""} ${e?.response || ""}`.toLowerCase();
  if (code === "EAUTH" || resp === 535 || resp === 534 || /invalid login|authentication failed|auth.*fail|username and password not accepted/.test(text))
    return { code: "SMTP_AUTH_FAILED", message: "SMTP login was rejected — check the SMTP username and password (for Gmail/Google Workspace use an app password)." };
  if (/certificate|self.signed|self-signed|unable to verify|tls|ssl|wrong version|handshake|starttls/.test(text) || code === "ETLS")
    return { code: "SMTP_TLS_FAILED", message: "TLS/SSL failed — check the secure (SSL) toggle against the port: 465 usually needs secure ON, 587 usually secure OFF (STARTTLS)." };
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ENODATA" || code === "EDNS" || /getaddrinfo|enotfound|eai_again/.test(text))
    return { code: "SMTP_HOST_NOT_FOUND", message: "The SMTP host could not be found in DNS — check the host name spelling." };
  if (code === "ECONNREFUSED" || /econnrefused|connection refused/.test(text))
    return { code: "SMTP_PORT_CLOSED", message: "Connection refused — the host answered but that port is closed or blocked. Check the port (465/587) and any firewall." };
  if (code === "ETIMEDOUT" || code === "ESOCKET" && /timeout|timed out/.test(text) || /timed out|timeout/.test(text))
    return { code: "SMTP_TIMEOUT", message: "The SMTP server did not answer in time — check the host/port and that outbound SMTP is not blocked by the host/firewall." };
  if (code === "EENVELOPE" || resp === 550 || resp === 551 || resp === 553 || /recipient|mailbox unavailable|user unknown|relay.*denied|sender.*rejected/.test(text))
    return { code: "SMTP_RECIPIENT_REJECTED", message: "The server rejected the sender or recipient address — check the From email (it often must match the SMTP account) and the recipient." };
  if (code === "ECONNRESET" || code === "EPIPE" || code === "ESOCKET")
    return { code: "SMTP_CONNECTION_DROPPED", message: "The SMTP connection dropped mid-conversation — often a secure/port mismatch (465=SSL, 587=STARTTLS) or the server requires authentication." };
  return { code: "SMTP_SEND_FAILED", message: "Sending failed at the SMTP server — see the detail and re-check host, port, secure, username and password." };
}

const smtpTimeoutMs = () => Math.min(60_000, Math.max(2_000, Number(process.env.SMTP_TIMEOUT_MS || 15_000) || 15_000));
function transportFor(c: SmtpConfig) {
  return nodemailer.createTransport({
    host: c.host, port: c.port, secure: c.secure,
    ...(c.user ? { auth: { user: c.user, pass: c.password } } : {}),
    connectionTimeout: smtpTimeoutMs(), greetingTimeout: smtpTimeoutMs(), socketTimeout: smtpTimeoutMs(),
    tls: { rejectUnauthorized: process.env.SMTP_TLS_REJECT_UNAUTHORIZED !== "false" },
  } as any);
}

export interface SendEmailInput { to: string; subject: string; text: string; html?: string; replyTo?: string }
export interface EmailDeliveryMeta { clientKey?: string | null; kind?: string }
const maskEmail = (email: string): string => {
  const [local, domain] = String(email || "").split("@");
  if (!domain) return "";
  return `${(local || "").slice(0, 2)}•••@${domain}`;
};
/** Phase 5 email delivery status: one row per attempt, recipient masked. */
export async function recordEmailDelivery(
  meta: EmailDeliveryMeta, to: string,
  out: { ok: boolean; code: string; messageId?: string; latencyMs?: number; detail?: string; skipped?: boolean },
): Promise<void> {
  try {
    await db.emailDelivery.create({ data: {
      clientKey: meta.clientKey || null, kind: meta.kind || "test",
      recipientMasked: maskEmail(to), recipientDomain: domainOf(to),
      status: out.skipped ? "skipped" : out.ok ? "sent" : "failed",
      code: out.code, messageId: out.messageId || null,
      latencyMs: Math.round(out.latencyMs || 0),
      detail: out.detail ? String(out.detail).slice(0, 300) : null,
    } });
  } catch { /* delivery log is best-effort; the send result stands */ }
}
export async function listEmailDeliveries(
  q: { clientKey?: string; kind?: string; status?: string; limit?: number } = {},
) {
  const limit = Math.min(200, Math.max(1, Math.floor(q.limit || 50)));
  const rows = await db.emailDelivery.findMany({
    where: { ...(q.clientKey ? { clientKey: q.clientKey } : {}),
      ...(q.kind ? { kind: q.kind } : {}), ...(q.status ? { status: q.status } : {}) },
    orderBy: { createdAt: "desc" }, take: limit,
  }).catch(() => []);
  const items = rows.map((r: any) => ({
    id: String(r.id), clientKey: r.clientKey || null, kind: r.kind,
    recipient: r.recipientMasked || "", recipientDomain: r.recipientDomain || "",
    status: r.status, code: r.code, messageId: r.messageId || null,
    latencyMs: r.latencyMs ?? 0, detail: r.detail || null,
    createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
  }));
  return { items, summary: {
    sent: items.filter((i: any) => i.status === "sent").length,
    failed: items.filter((i: any) => i.status === "failed").length,
    skipped: items.filter((i: any) => i.status === "skipped").length,
    last: items[0] || null,
  } };
}
/** Real SMTP send. Never throws for SMTP problems — returns classified result. */
export async function sendEmail(input: SendEmailInput, overrides?: SmtpOverrides, meta: EmailDeliveryMeta = {}): Promise<EmailSendResult> {
  const finish = async (out: EmailSendResult): Promise<EmailSendResult> => {
    await recordEmailDelivery(meta, input.to, out);
    return out;
  };
  const started = Date.now();
  const cfg = await resolveSmtpConfig(overrides);
  const view = smtpPublicView(cfg);
  if (!isEmailAddress(input.to))
    return finish(fail("EMAIL_RECIPIENT_INVALID", "A valid recipient email address is required.", Date.now() - started, { smtp: view }));
  if (!cfg.enabled)
    return finish(fail("SMTP_DISABLED", "Email sending is switched off (smtp_enabled). Turn it on in Settings → Email / SMTP.", Date.now() - started, { smtp: view }));
  if (!cfg.configured)
    return finish(fail("SMTP_NOT_CONFIGURED", `SMTP is not fully configured — missing: ${cfg.missing.join(", ")}. Set them in Settings → Email / SMTP (no raw JSON needed).`, Date.now() - started, { smtp: view }));
  const transporter = transportFor(cfg);
  try {
    const info: any = await transporter.sendMail({
      from: cfg.fromName ? `"${cfg.fromName.replace(/"/g, "")}" <${cfg.fromEmail}>` : cfg.fromEmail,
      to: input.to, subject: input.subject, text: input.text,
      ...(input.html ? { html: input.html } : {}),
      replyTo: input.replyTo || cfg.replyTo || undefined,
    });
    const accepted: string[] = (info.accepted || []).map(String);
    const rejected: string[] = (info.rejected || []).map(String);
    if (!accepted.length)
      return finish(fail("SMTP_RECIPIENT_REJECTED", "The SMTP server accepted no recipients.", Date.now() - started,
        { smtp: view, accepted, rejected, response: String(info.response || "").slice(0, 300) }));
    return finish({
      ok: true, code: "EMAIL_SENT", message: `Email sent to ${input.to}.`,
      messageBn: messageBnFor("EMAIL_SENT"), latencyMs: Date.now() - started,
      messageId: String(info.messageId || ""), accepted, rejected,
      response: String(info.response || "").slice(0, 300), smtp: view,
    });
  } catch (e: any) {
    const { code, message } = classifySmtpError(e);
    return finish(fail(code, message, Date.now() - started, {
      smtp: view,
      detail: String(e?.response || e?.message || e).replace(/\s+/g, " ").slice(0, 300),
    }));
  } finally {
    try { transporter.close(); } catch { /* ignore */ }
  }
}

/** Connection + auth check without sending (nodemailer verify). */
export async function verifySmtp(overrides?: SmtpOverrides): Promise<EmailSendResult> {
  const started = Date.now();
  const cfg = await resolveSmtpConfig(overrides);
  const view = smtpPublicView(cfg);
  if (!cfg.enabled) return fail("SMTP_DISABLED", "Email sending is switched off (smtp_enabled).", Date.now() - started, { smtp: view });
  if (!cfg.configured) return fail("SMTP_NOT_CONFIGURED", `SMTP is not fully configured — missing: ${cfg.missing.join(", ")}.`, Date.now() - started, { smtp: view });
  const transporter = transportFor(cfg);
  try {
    await transporter.verify();
    return { ok: true, code: "SMTP_VERIFIED", message: `SMTP connection and login verified (${cfg.host}:${cfg.port}).`,
      messageBn: messageBnFor("SMTP_VERIFIED"), latencyMs: Date.now() - started, smtp: view };
  } catch (e: any) {
    const { code, message } = classifySmtpError(e);
    return fail(code, message, Date.now() - started, { smtp: view, detail: String(e?.response || e?.message || e).replace(/\s+/g, " ").slice(0, 300) });
  } finally {
    try { transporter.close(); } catch { /* ignore */ }
  }
}

/* ── templates + notification routing ─────────────────────────────────── */
export type EmailKind = "invite" | "lead" | "alert" | "test";
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
const fill = (tpl: string, vars: Record<string, unknown>) =>
  tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => String(vars[k] ?? ""));

export function renderEmailTemplate(kind: EmailKind, vars: Record<string, unknown> = {}, subjectOverride?: string) {
  const clientName = String(vars.clientName || vars.shopName || "your chatbot");
  const defaults: Record<EmailKind, { subject: string; lines: string[] }> = {
    invite: {
      subject: `You are invited to the ${clientName} chatbot portal`,
      lines: [
        `Hello${vars.name ? ` ${vars.name}` : ""},`,
        `You have been invited to the ${clientName} chatbot client portal.`,
        vars.inviteUrl ? `Open your invite link to set your password: ${vars.inviteUrl}` : "Open the portal and sign in with the details you were given.",
        vars.expiresAt ? `This invite link expires at ${vars.expiresAt}.` : "",
        "If you did not expect this, you can ignore this email.",
      ],
    },
    lead: {
      subject: `New chatbot lead — ${clientName}`,
      lines: [
        `A new lead came in through the ${clientName} chatbot.`,
        vars.name ? `Name: ${vars.name}` : "",
        vars.phone ? `Phone: ${vars.phone}` : "",
        vars.email ? `Email: ${vars.email}` : "",
        vars.productInterest ? `Interested in: ${vars.productInterest}` : "",
        vars.channel ? `Channel: ${vars.channel}` : "",
        "Open the client portal → Leads to follow up.",
      ],
    },
    alert: {
      subject: `Chatbot alert — ${clientName}`,
      lines: [String(vars.headline || "Something needs your attention."), String(vars.detail || "")],
    },
    test: {
      subject: "WebCraft Chatbot — SMTP test email",
      lines: [
        "This is a test email from the WebCraft Chatbot platform.",
        "If you received it, the platform SMTP settings (host, port, secure, login, From) are working.",
        vars.sentAt ? `Sent at: ${vars.sentAt}` : "",
      ],
    },
  };
  const d = defaults[kind];
  const subject = subjectOverride && subjectOverride.trim() ? fill(subjectOverride.trim(), { ...vars, clientName }) : d.subject;
  const lines = d.lines.filter(Boolean);
  const text = lines.join("\n\n");
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#222">${lines.map((l) =>
    `<p>${esc(l).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>`).join("")}` +
    `<p style="color:#888;font-size:12px">WebCraft Chatbot · webcraft.com.bd</p></div>`;
  return { subject, text, html };
}

export interface EmailRouting {
  toggles: Record<"invite" | "lead" | "alert", boolean>;
  subjects: Record<"invite" | "lead" | "alert", string>;
  recipients: { notification: string; lead: string; alert: string; support: string };
}
/** Client rows win over platform rows; toggles default ON. */
export async function emailRouting(clientKey?: string): Promise<EmailRouting> {
  const [platform, client] = await Promise.all([
    rowsFor("platform"), clientKey ? rowsFor(clientKey) : Promise.resolve({} as Record<string, string>),
  ]);
  const get = (k: string) => plain(client[k]) || plain(platform[k]) || "";
  const toggle = (k: string) => {
    if (client[k] !== undefined) return truthy(plain(client[k]), true);
    if (platform[k] !== undefined) return truthy(plain(platform[k]), true);
    return true;
  };
  const notification = get("client_notification_email");
  return {
    toggles: { invite: toggle("email_invite_enabled"), lead: toggle("email_lead_enabled"), alert: toggle("email_alert_enabled") },
    subjects: { invite: get("email_invite_subject"), lead: get("email_lead_subject"), alert: get("email_alert_subject") },
    recipients: {
      notification,
      lead: get("client_lead_notification_email") || notification,
      alert: get("client_alert_email") || notification,
      support: get("chatbot_support_email"),
    },
  };
}

async function clientDisplayName(clientKey?: string): Promise<string> {
  if (!clientKey) return "WebCraft Chatbot";
  const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  return String(row?.shopName || row?.name || clientKey);
}
const domainOf = (email: string) => (email.split("@")[1] || "").toLowerCase();

async function notify(kind: "invite" | "lead" | "alert", clientKey: string | undefined,
  to: string, vars: Record<string, unknown>, actor?: { actorType?: string; actorId?: string }): Promise<EmailSendResult & { skipped?: boolean }> {
  const routing = await emailRouting(clientKey);
  const base = { latencyMs: 0 };
  if (!routing.toggles[kind]) {
    void recordEmailDelivery({ clientKey: clientKey || null, kind }, to, { ok: false, skipped: true, code: "EMAIL_TOGGLE_OFF" });
    void audit({ clientKey: clientKey || null, actorType: (actor?.actorType || "system") as any, actorId: actor?.actorId || null,
      action: `email.${kind}.skipped`, metadata: { reason: "toggle-off" } });
    return { ...base, ok: false, skipped: true, code: "EMAIL_TOGGLE_OFF",
      message: `${kind} emails are switched off in Settings → Notifications.`, messageBn: messageBnFor("EMAIL_TOGGLE_OFF") };
  }
  if (!isEmailAddress(to)) {
    void recordEmailDelivery({ clientKey: clientKey || null, kind }, to, { ok: false, skipped: true, code: "EMAIL_RECIPIENT_NOT_SET" });
    void audit({ clientKey: clientKey || null, actorType: (actor?.actorType || "system") as any, actorId: actor?.actorId || null,
      action: `email.${kind}.skipped`, metadata: { reason: "no-recipient" } });
    return { ...base, ok: false, skipped: true, code: "EMAIL_RECIPIENT_NOT_SET",
      message: `No recipient email is set for ${kind} notifications (Settings → Notifications).`, messageBn: messageBnFor("EMAIL_RECIPIENT_NOT_SET") };
  }
  const tpl = renderEmailTemplate(kind, { clientName: await clientDisplayName(clientKey), ...vars }, routing.subjects[kind]);
  const out = await sendEmail({ to, ...tpl }, undefined, { clientKey: clientKey || null, kind });
  void audit({ clientKey: clientKey || null, actorType: (actor?.actorType || "system") as any, actorId: actor?.actorId || null,
    action: out.ok ? `email.${kind}.sent` : `email.${kind}.failed`,
    metadata: { code: out.code, recipientDomain: domainOf(to), latencyMs: out.latencyMs } });
  return out;
}

export const notifyInviteEmail = (input: { clientKey: string; to: string; name?: string; inviteUrl: string; expiresAt?: string | null },
  actor?: { actorType?: string; actorId?: string }) =>
  notify("invite", input.clientKey, input.to, { name: input.name || "", inviteUrl: input.inviteUrl, expiresAt: input.expiresAt || "" }, actor);

export async function notifyLeadEmail(input: { clientKey: string; lead: Record<string, unknown> }) {
  const routing = await emailRouting(input.clientKey);
  return notify("lead", input.clientKey, routing.recipients.lead || routing.recipients.support, { ...input.lead });
}
export async function notifyAlertEmail(input: { clientKey?: string; headline: string; detail?: string; to?: string }) {
  const routing = await emailRouting(input.clientKey);
  return notify("alert", input.clientKey, input.to || routing.recipients.alert || routing.recipients.support,
    { headline: input.headline, detail: input.detail || "" });
}
