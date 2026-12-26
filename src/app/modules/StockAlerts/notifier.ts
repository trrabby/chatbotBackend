/**
 * Stock-alert notifier — Phase 5 real send (row 69).
 *
 * Channels, in the order the contact allows (STOCK_ALERT_NOTIFY_CHANNEL
 * = auto|email|whatsapp|messenger; legacy log = auto, sms = no provider):
 *  - email contact    -> real SMTP send (platform SMTP settings).
 *  - phone contact    -> WhatsApp via the client's connected number:
 *                        approved template when STOCK_ALERT_WHATSAPP_TEMPLATE
 *                        is set, else free-form text inside Meta's 24h
 *                        window (refused honestly outside it).
 *  - Messenger session (sessionId fb:<psid> or fb:<pageId>:<psid>) ->
 *                        Messenger text via that Page's token.
 * Dashboard web-push to staff is an extra heads-up; it NEVER marks the
 * customer notified on its own. sent:true only after a provider accepts
 * the customer message; failures leave the subscription pending with the
 * classified reason. STOCK_ALERT_NOTIFY_ENABLED=false disables sending
 * (pending-disabled); unset/true = send via an available channel.
 * Licence keys: none (chatbotStockAlerts already gates subscribing).
 */
import { sendEmail, isEmailAddress } from "../Email/email.service";
import { sendPushToDashboards } from "../Push/push.sender";
import { graphRequest } from "../Channels/graph";
import { channelToken, findChannelByExternal, listChannelsForClient } from "../Channels/store";

export interface NotifyAttempt { channel: string; ok: boolean; code: string; reason: string }
export interface NotifyResult {
  sent: boolean;
  channel: string;
  status: "pending-disabled" | "pending-no-provider" | "pending-failed" | "sent";
  reason: string;
  attempts: NotifyAttempt[];
}
export interface NotifyInput {
  clientKey?: string;
  contact: string;
  productName?: string;
  productRef: string;
  sessionId?: string;
}

const notifyEnabled = (): boolean =>
  String(process.env.STOCK_ALERT_NOTIFY_ENABLED ?? "true").toLowerCase() !== "false";
const preferredChannel = (): string =>
  String(process.env.STOCK_ALERT_NOTIFY_CHANNEL || "auto").toLowerCase();

/** BD numbers to WhatsApp international form; other numbers digits-only. */
export function whatsappNumber(contact: string): string {
  const digits = String(contact || "").replace(/[^\d]/g, "");
  if (/^01[3-9]\d{8}$/.test(digits)) return `88${digits}`;
  return digits;
}

async function tryEmail(input: NotifyInput, text: string): Promise<NotifyAttempt> {
  const out = await sendEmail(
    { to: input.contact, subject: `Back in stock: ${input.productName || input.productRef}`, text },
    undefined, { clientKey: input.clientKey || null, kind: "stock-alert" },
  );
  return { channel: "email", ok: out.ok, code: out.code, reason: out.ok ? "SMTP accepted the email." : out.message };
}

async function tryWhatsApp(input: NotifyInput, text: string): Promise<NotifyAttempt> {
  if (!input.clientKey)
    return { channel: "whatsapp", ok: false, code: "WA_NO_CLIENT", reason: "No client is bound to this subscription." };
  const { ChannelsService, whatsappGate } = await import("../Channels/channels.service");
  const gate = await whatsappGate(input.clientKey);
  if (!gate.ok)
    return { channel: "whatsapp", ok: false, code: "WA_NOT_ENABLED", reason: `WhatsApp is not enabled for this client: ${gate.reason}.` };
  const to = whatsappNumber(input.contact);
  const template = String(process.env.STOCK_ALERT_WHATSAPP_TEMPLATE || "").trim();
  try {
    if (template) {
      await ChannelsService.whatsappSend({
        clientKey: input.clientKey, to, type: "template",
        template: {
          name: template,
          language: String(process.env.STOCK_ALERT_WHATSAPP_TEMPLATE_LANG || "en"),
          components: [{ type: "body", parameters: [
            { type: "text", text: input.productName || input.productRef },
          ] }],
        },
      });
      return { channel: "whatsapp", ok: true, code: "WA_TEMPLATE_SENT", reason: "WhatsApp template accepted by Meta." };
    }
    await ChannelsService.whatsappSend({ clientKey: input.clientKey, to, type: "text", text });
    return { channel: "whatsapp", ok: true, code: "WA_SENT", reason: "WhatsApp message accepted by Meta." };
  } catch (e: any) {
    return { channel: "whatsapp", ok: false, code: String(e?.code || "WA_SEND_FAILED"),
      reason: String(e?.message || e).slice(0, 300) };
  }
}

async function tryMessenger(input: NotifyInput, text: string): Promise<NotifyAttempt> {
  const session = String(input.sessionId || "");
  const parts = session.startsWith("fb:") ? session.slice(3).split(":") : [];
  const pageId = parts.length >= 2 ? parts[0] : "";
  const psid = parts.length >= 2 ? parts.slice(1).join(":") : parts[0] || "";
  if (!psid)
    return { channel: "messenger", ok: false, code: "MESSENGER_NO_SESSION", reason: "No Messenger session is stored for this subscription." };
  let token: string | null = null;
  if (pageId) token = channelToken(await findChannelByExternal("facebook", pageId).catch(() => null));
  if (!token && input.clientKey) {
    const rows = await listChannelsForClient(input.clientKey, "facebook").catch(() => []);
    token = channelToken(rows.find((r) => r.status === "CONNECTED") || rows[0]);
  }
  if (!token)
    return { channel: "messenger", ok: false, code: "MESSENGER_NOT_CONNECTED", reason: "No Facebook Page token is connected for this client." };
  const r = await graphRequest("POST", "/me/messages", {
    token, body: { recipient: { id: psid }, messaging_type: "RESPONSE", message: { text: text.slice(0, 2000) } },
  });
  return r.ok
    ? { channel: "messenger", ok: true, code: "MESSENGER_SENT", reason: "Messenger message accepted by Meta." }
    : { channel: "messenger", ok: false, code: "MESSENGER_SEND_FAILED",
        reason: String(r.json?.error?.message || `Graph returned ${r.status || "unreachable"}`).slice(0, 300) };
}

export async function notifyStockAlert(input: NotifyInput): Promise<NotifyResult> {
  const preferred = preferredChannel();
  if (!notifyEnabled()) {
    return { sent: false, channel: preferred, status: "pending-disabled", attempts: [],
      reason: "Stock-alert sending is disabled (STOCK_ALERT_NOTIFY_ENABLED=false); subscription left pending." };
  }
  if (preferred === "sms") {
    return { sent: false, channel: "sms", status: "pending-no-provider", attempts: [],
      reason: "STOCK_ALERT_NOTIFY_CHANNEL=sms but no SMS provider is bundled; set it to auto/email/whatsapp/messenger. Subscription left pending." };
  }
  const name = input.productName || input.productRef;
  const text = `Good news — "${name}" is back in stock. Reply here or visit the shop to order before it runs out again.`;
  const email = isEmailAddress(input.contact);
  const plan: { channel: string; run: () => Promise<NotifyAttempt> }[] = [];
  const add = (channel: string, run: () => Promise<NotifyAttempt>) => {
    if (preferred === "auto" || preferred === "log" || preferred === channel) plan.push({ channel, run });
  };
  if (email) add("email", () => tryEmail(input, text));
  if (!email) add("whatsapp", () => tryWhatsApp(input, text));
  if (String(input.sessionId || "").startsWith("fb:")) add("messenger", () => tryMessenger(input, text));
  if (!plan.length) {
    return { sent: false, channel: preferred, status: "pending-no-provider", attempts: [],
      reason: `No available channel for this contact (preferred=${preferred}); subscription left pending.` };
  }

  const attempts: NotifyAttempt[] = [];
  for (const step of plan) {
    const attempt = await step.run().catch((e: any) => ({
      channel: step.channel, ok: false, code: "SEND_FAILED", reason: String(e?.message || e).slice(0, 300),
    }));
    attempts.push(attempt);
    if (attempt.ok) {
      if (input.clientKey) void sendPushToDashboards({
        clientKey: input.clientKey,
        urlFor: (a) => (a === "portal" ? "/portal" : "/owner"),
        payload: { title: "Stock alert sent", body: `${name} — notified via ${attempt.channel}.`,
          tag: `stock-${input.productRef}`, data: { type: "stock-alert", clientKey: input.clientKey } },
      }).catch(() => null);
      return { sent: true, channel: attempt.channel, status: "sent", attempts, reason: attempt.reason };
    }
  }
  const noProvider = attempts.every((a) =>
    /NOT_CONFIGURED|NOT_ENABLED|NOT_CONNECTED|NO_SESSION|NO_CLIENT|WINDOW_CLOSED/.test(a.code));
  return {
    sent: false, channel: attempts[attempts.length - 1]?.channel || preferred,
    status: noProvider ? "pending-no-provider" : "pending-failed", attempts,
    reason: attempts.map((a) => `${a.channel}: ${a.reason}`).join(" | ").slice(0, 500),
  };
}
