/**
 * V6 channels service — C-01 (per-client Facebook), C-02 (FB OAuth connect
 * + manual fallback + health), C-03 (per-client WhatsApp).
 *
 * Routing model: Meta sends every client's events to ONE webhook URL.
 * Facebook events carry entry.id = Page id; WhatsApp events carry
 * metadata.phone_number_id. ChannelConfig's @@unique([channel, externalId])
 * turns that id into the owning clientKey, and the reply goes out with
 * that client's own decrypted token. The V5.5 single-Page env channel
 * (/api/facebook/webhook) is untouched and keeps working in parallel.
 *
 * Replies reuse the same ChatService brain as the website widget.
 * Phase 5 parity: per-client Facebook + WhatsApp now run the same order
 * state machine and photo search as the legacy env channel
 * (Channels/order-flow.ts), and Facebook comments pass per-client
 * moderation rules (Channels/moderation.ts) before any auto-reply.
 */
import crypto from "node:crypto";
import { prisma } from "../../../shared/prisma";
import { AppError } from "../../../shared/AppError";
import { ChatService } from "../Chat/chat.service";
import { detectIntent } from "../Chat/chat.intent";
import { buildProductCarousel, buildQuickReplies, commentReplyFor, parseWebhookEvents, verifySignature } from "../Facebook/facebook";
import { detectLanguage, txt } from "../Language/language";
import { LicenseService } from "../License/license.service";
import { monthlyUsed, noteMessageUsed } from "../License/license.usage";
import { SettingsService } from "../Settings/settings.service";
import { claimChannelEventDurable, logChannelActivity } from "./activity";
import { moderateComment } from "./moderation";
import { handleChannelOrderMessage, rememberChannelProducts } from "./order-flow";
import { graphRequest } from "./graph";
import {
  ChannelKind, ChannelRow, channelToken, findChannelByExternal, listChannelsForClient,
  publicChannelView, updateChannelConfig, upsertChannel,
} from "./store";

/* ── env (read per call so tests/mocks can re-point without restart) ── */
const fbAppId = () => process.env.FB_APP_ID || "";
const fbAppSecret = () => process.env.FB_APP_SECRET || "";
const waAppSecret = () => process.env.WHATSAPP_APP_SECRET || process.env.FB_APP_SECRET || "";
const fbVerifyToken = () => process.env.FB_WEBHOOK_VERIFY_TOKEN || "";
const waVerifyToken = () => process.env.WHATSAPP_VERIFY_TOKEN || process.env.FB_WEBHOOK_VERIFY_TOKEN || "";
const oauthRedirectUri = () => process.env.FB_OAUTH_REDIRECT_URI || "";

/* ── licence + settings + cap gates (Phase 0, 26 Dec 2026) ─────────── */
/**
 * Shared tail of both channel gates, mirroring the legacy Facebook gate:
 * the client's own channel toggle (chatbot_fb_enabled /
 * chatbot_whatsapp_enabled, off until explicitly enabled), chatbot_show,
 * and the monthly message cap. Cap 0 blocks; a blocked event is never
 * handled and never increments usage (noteMessageUsed runs only after a
 * handled reply). Settings resolution failure fails OPEN on the toggles
 * only (same as legacy fbGate) — licence and cap still apply.
 */
async function channelSettingsCapGate(
  clientKey: string, toggle: "fbEnabled" | "whatsappEnabled", toggleKey: string,
): Promise<{ ok: boolean; reason: string }> {
  const resolved = await SettingsService.getResolved(clientKey).catch(() => null);
  if (resolved && resolved[toggle] !== true) return { ok: false, reason: `${toggleKey}=false` };
  if (resolved && resolved.show === false) return { ok: false, reason: "chatbot_show=false" };
  const cap = await LicenseService.getMessageCap(clientKey).catch(() => null);
  if (cap !== null && (await monthlyUsed(clientKey)) >= cap)
    return { ok: false, reason: "monthly message cap reached" };
  return { ok: true, reason: "" };
}
/** Facebook: master chatbot licence + chatbotMessenger feature +
 *  chatbot_fb_enabled + chatbot_show + monthly cap. */
export async function facebookGate(clientKey: string): Promise<{ ok: boolean; reason: string }> {
  const master = await LicenseService.isChatbotEnabled(clientKey);
  if (!master.enabled) return { ok: false, reason: master.reason };
  const feat = await LicenseService.isFeatureEnabled(clientKey, "chatbotMessenger");
  if (!feat.enabled) return { ok: false, reason: feat.reason };
  return channelSettingsCapGate(clientKey, "fbEnabled", "chatbot_fb_enabled");
}

/**
 * WhatsApp (C-03): NEW licence key `whatsappChannel`, read from the
 * client's ClientConfig.features map (WebCraft-pushed). A client with no
 * ClientConfig row falls back to the env licence decision (single-store
 * installs); a row WITHOUT the key is OFF — absence never grants.
 */
export async function whatsappGate(clientKey: string): Promise<{ ok: boolean; reason: string }> {
  const master = await LicenseService.isChatbotEnabled(clientKey);
  if (!master.enabled) return { ok: false, reason: master.reason };
  const row = await prisma.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  if (row) {
    const features = (row.features && typeof row.features === "object" ? row.features : {}) as Record<string, unknown>;
    if (features.whatsappChannel !== true)
      return { ok: false, reason: '"whatsappChannel" feature not granted for this client' };
  } else {
    const feat = await LicenseService.isFeatureEnabled(clientKey, "whatsappChannel");
    if (!feat.enabled) return { ok: false, reason: feat.reason };
  }
  // Phase 0: chatbot_whatsapp_enabled + chatbot_show + monthly cap (0 blocks).
  return channelSettingsCapGate(clientKey, "whatsappEnabled", "chatbot_whatsapp_enabled");
}

const COMPLAINT = /(complaint|refund|broken|damaged|wrong|fraud|scam|angry|worst|অভিযোগ|ফেরত|ভাঙা|খারাপ|প্রতারণা)/i;

/** Moderation gate: master + chatbotMessenger only. Page protection must
 *  not stop because the reply toggle is off or the message cap is full. */
async function moderationGate(clientKey: string): Promise<boolean> {
  const master = await LicenseService.isChatbotEnabled(clientKey).catch(() => ({ enabled: false }));
  if (!master.enabled) return false;
  const feat = await LicenseService.isFeatureEnabled(clientKey, "chatbotMessenger").catch(() => ({ enabled: false }));
  return !!feat.enabled;
}

/** Fetch a customer photo (Meta attachment / WA media URL), size-capped. */
async function fetchPhoto(url: string, headers: Record<string, string> = {}): Promise<{ buffer: Buffer; mime: string }> {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`photo fetch ${r.status}`);
  const buffer = Buffer.from(await r.arrayBuffer());
  if (buffer.length > 10 * 1024 * 1024) throw new Error("photo larger than 10 MB");
  return { buffer, mime: r.headers.get("content-type") || "image/jpeg" };
}

/** Photo search parity: licence-checked, honest fallback, products out. */
async function photoSearchReply(
  clientKey: string, sessionId: string, photo: { buffer: Buffer; mime: string },
): Promise<{ reply: string; products: any[] }> {
  const lang0 = detectLanguage("");
  const imgGate = await LicenseService.isFeatureEnabled(clientKey, "chatbotImageSearch");
  if (!imgGate.enabled)
    return { reply: txt(lang0, "Picture search is not enabled for this shop. Please tell me the product name and I will help.", "ছবি দিয়ে খোঁজা এই শপে চালু নেই। পণ্যের নাম বলুন, আমি সাহায্য করব।"), products: [] };
  const { ImageSearchService } = await import("../ImageSearch/imagesearch.service");
  const out = await ImageSearchService.search(clientKey, {
    buffer: photo.buffer, originalName: "channel-photo.jpg", mime: photo.mime, sessionId,
  });
  return { reply: out.reply, products: out.products || [] };
}

/* ── config CRUD (POST/GET /channels/config) ────────────────────────── */
export const ChannelsService = {
  async saveConfig(input: {
    clientKey: string; channel: ChannelKind; externalId: string;
    token?: string; config?: Record<string, unknown>; status?: string;
  }): Promise<Record<string, unknown>> {
    if (!input.externalId) throw new AppError(400, input.channel === "facebook" ? "externalId (Facebook Page id) is required." : "externalId (WhatsApp phone_number_id) is required.");
    const row = await upsertChannel(input);
    logChannelActivity(input.channel, "config-saved", `externalId=${input.externalId} hasToken=${!!row.tokenEncrypted}`, input.clientKey);
    return publicChannelView(row);
  },

  async listConfig(clientKey: string, channel?: ChannelKind): Promise<Record<string, unknown>[]> {
    return (await listChannelsForClient(clientKey, channel)).map(publicChannelView);
  },

  /** GET /channels/health — config/token state; ?probe=1 also pings Graph (never in tests by default). */
  async health(clientKey: string, channel?: ChannelKind, probe = false): Promise<Record<string, unknown>> {
    const rows = await listChannelsForClient(clientKey, channel);
    const channels = [];
    for (const row of rows) {
      const token = channelToken(row);
      const entry: Record<string, unknown> = {
        ...publicChannelView(row),
        healthy: row.status === "CONNECTED" && !!token,
        ...(row.tokenEncrypted && !token ? { problem: "Stored token cannot be decrypted — check CHANNEL_ENCRYPTION_KEY / SETTINGS_ENCRYPTION_KEY, then reconnect." } : {}),
        ...(!row.tokenEncrypted ? { problem: "No token stored yet — connect the channel first." } : {}),
      };
      if (probe && token) {
        const path = row.channel === "whatsapp" ? `/${row.externalId}` : "/me";
        const r = await graphRequest("GET", path, { token, query: row.channel === "whatsapp" ? { fields: "display_phone_number,verified_name" } : { fields: "id,name" } });
        entry.probe = { ok: r.ok, status: r.status, ...(r.ok ? { identity: r.json } : { error: r.json?.error?.message || "Graph probe failed" }) };
        entry.healthy = entry.healthy && r.ok;
      }
      channels.push(entry);
    }
    return { clientKey, channels, healthy: channels.length > 0 && channels.every(c => c.healthy) };
  },

  /* ── C-02: Facebook OAuth connect ─────────────────────────────────── */
  connectUrl(clientKey: string, redirectUri?: string): { url: string; state: string; scopes: string[] } {
    if (!fbAppId()) throw new AppError(503, "Facebook connect is not configured: set FB_APP_ID and FB_APP_SECRET.");
    const redirect = redirectUri || oauthRedirectUri();
    if (!redirect) throw new AppError(503, "Facebook connect needs a redirect URI: set FB_OAUTH_REDIRECT_URI (must match the Meta app's Valid OAuth Redirect URIs).");
    const state = crypto.randomBytes(24).toString("base64url");
    oauthStates.set(state, { clientKey, expiresAt: Date.now() + 15 * 60_000 });
    const scopes = ["pages_show_list", "pages_manage_metadata", "pages_messaging", "pages_read_engagement", "pages_manage_engagement"];
    const qs = new URLSearchParams({ client_id: fbAppId(), redirect_uri: redirect, state, scope: scopes.join(","), response_type: "code" });
    const dialogBase = (process.env.FB_OAUTH_DIALOG_BASE_URL || "https://www.facebook.com/v21.0/dialog/oauth").replace(/\/+$/, "");
    return { url: `${dialogBase}?${qs}`, state, scopes };
  },

  /**
   * Exchange the OAuth code: code → user token → long-lived user token →
   * /me/accounts (Pages + Page tokens) → store each selected Page
   * (encrypted) and subscribe it to this app's webhook. Page tokens from
   * a long-lived user token do not expire unless the user revokes access.
   */
  async facebookOAuth(input: { clientKey: string; code: string; redirectUri?: string; state?: string; pageId?: string }): Promise<Record<string, unknown>> {
    if (!fbAppId() || !fbAppSecret()) throw new AppError(503, "Facebook connect is not configured: set FB_APP_ID and FB_APP_SECRET.");
    if (!input.code) throw new AppError(400, "code is required.");
    if (input.state) {
      const pending = oauthStates.get(input.state);
      oauthStates.delete(input.state);
      if (!pending || pending.expiresAt < Date.now() || pending.clientKey !== input.clientKey) {
        throw new AppError(400, "OAuth state is invalid or expired. Start the connect flow again.");
      }
    }
    const redirect = input.redirectUri || oauthRedirectUri();
    const short = await graphRequest("GET", "/oauth/access_token", {
      query: { client_id: fbAppId(), client_secret: fbAppSecret(), redirect_uri: redirect, code: input.code },
    });
    if (!short.ok || !short.json?.access_token) throw new AppError(502, `Facebook code exchange failed${short.json?.error?.message ? `: ${short.json.error.message}` : ""}.`);
    let userToken = String(short.json.access_token);
    const long = await graphRequest("GET", "/oauth/access_token", {
      query: { grant_type: "fb_exchange_token", client_id: fbAppId(), client_secret: fbAppSecret(), fb_exchange_token: userToken },
    });
    if (long.ok && long.json?.access_token) userToken = String(long.json.access_token);

    const accounts = await graphRequest("GET", "/me/accounts", { token: userToken, query: { fields: "id,name,access_token", limit: "100" } });
    if (!accounts.ok) throw new AppError(502, `Could not list Facebook Pages${accounts.json?.error?.message ? `: ${accounts.json.error.message}` : ""}.`);
    const pages: any[] = Array.isArray(accounts.json?.data) ? accounts.json.data : [];
    const selected = input.pageId ? pages.filter(p => String(p.id) === String(input.pageId)) : pages;
    if (!selected.length) throw new AppError(400, input.pageId ? "That Page was not in the granted accounts. Re-connect and grant access to the Page." : "No Facebook Pages were granted. Re-connect and select at least one Page.");

    const connected = [];
    for (const page of selected) {
      const row = await upsertChannel({
        clientKey: input.clientKey, channel: "facebook", externalId: String(page.id),
        token: page.access_token ? String(page.access_token) : undefined,
        config: { pageName: page.name || null, connectedVia: "oauth", connectedAt: new Date().toISOString() },
        status: "CONNECTED",
      });
      // Subscribe the Page to this app so feed/messages events flow to the webhook (best effort).
      const sub = page.access_token
        ? await graphRequest("POST", `/${page.id}/subscribed_apps`, { token: String(page.access_token), body: { subscribed_fields: "feed,messages,messaging_postbacks" } })
        : { ok: false };
      logChannelActivity("facebook", "oauth-connected", `page=${page.id} subscribed=${sub.ok}`, input.clientKey);
      connected.push({ ...publicChannelView(row), webhookSubscribed: sub.ok });
    }
    return { connected };
  },

  /** Manual Page-token fallback — operator-only (enforced in the controller). */
  async facebookManualToken(input: { clientKey: string; pageId: string; token: string; pageName?: string }): Promise<Record<string, unknown>> {
    if (!input.pageId || !input.token) throw new AppError(400, "pageId and token are required.");
    const row = await upsertChannel({
      clientKey: input.clientKey, channel: "facebook", externalId: String(input.pageId), token: input.token,
      config: { pageName: input.pageName || null, connectedVia: "manual", connectedAt: new Date().toISOString() },
      status: "CONNECTED",
    });
    logChannelActivity("facebook", "manual-token-saved", `page=${input.pageId}`, input.clientKey);
    return publicChannelView(row);
  },

  /* ── C-01: Facebook webhook (per-client routing by entry.id) ──────── */
  verifyFacebookWebhook(query: Record<string, unknown>): { ok: boolean; challenge?: string; configured: boolean } {
    return verifyHandshake(query, fbVerifyToken());
  },
  verifyWhatsAppWebhook(query: Record<string, unknown>): { ok: boolean; challenge?: string; configured: boolean } {
    return verifyHandshake(query, waVerifyToken());
  },

  /** Process one Facebook webhook delivery. Caller answers 200 first (Meta retry rules). */
  async handleFacebookWebhook(body: any, rawBody: Buffer | undefined, signature: string | undefined): Promise<void> {
    if (!fbAppSecret()) { logChannelActivity("facebook", "webhook-inert", "FB_APP_SECRET not set; events skipped"); return; }
    if (!verifySignature(rawBody, signature, fbAppSecret())) {
      logChannelActivity("facebook", "webhook-bad-signature", "signature verification failed; events skipped");
      return;
    }
    const entries: any[] = Array.isArray(body?.entry) ? body.entry : [];
    for (const entry of entries) {
      const pageId = entry?.id ? String(entry.id) : "";
      if (!pageId) continue;
      const row = await findChannelByExternal("facebook", pageId).catch(() => null);
      if (!row) { logChannelActivity("facebook", "webhook-unknown-page", `page ${pageId} is not connected to any client; skipped`); continue; }
      if (row.status !== "CONNECTED") { logChannelActivity("facebook", "webhook-skipped", `page ${pageId} status=${row.status}`, row.clientKey); continue; }
      const token = channelToken(row);
      if (!token) { logChannelActivity("facebook", "webhook-skipped", `page ${pageId} has no decryptable token`, row.clientKey); continue; }
      const { comments, messages } = parseWebhookEvents({ entry: [entry] });
      for (const evt of comments) void this.handleFacebookComment(row, token, evt).catch(e => logChannelActivity("facebook", "comment-error", String(e?.message || e).slice(0, 200), row.clientKey));
      for (const evt of messages) void this.handleFacebookMessage(row, token, evt).catch(e => logChannelActivity("facebook", "message-error", String(e?.message || e).slice(0, 200), row.clientKey));
    }
  },

  async handleFacebookComment(row: ChannelRow, token: string, evt: { commentId: string; postId?: string; senderId?: string; senderName?: string; message?: string }): Promise<void> {
    if (!(await claimChannelEventDurable(`fb:${row.clientKey}:comment:${evt.commentId}`, row.clientKey))) { logChannelActivity("facebook", "comment-duplicate-skipped", evt.commentId, row.clientKey); return; }
    // Phase 5 moderation first: a flagged comment is queued/hidden/deleted
    // per the client's rules and never auto-replied to.
    if (await moderationGate(row.clientKey)) {
      const outcome = await moderateComment({
        clientKey: row.clientKey, pageId: row.externalId, commentId: evt.commentId,
        postId: evt.postId, senderId: evt.senderId, senderName: evt.senderName, message: evt.message,
      }).catch((e: any) => { logChannelActivity("facebook", "moderation-error", String(e?.message || e).slice(0, 200), row.clientKey); return null; });
      if (outcome?.suppressReply) {
        logChannelActivity("facebook", "comment-moderated",
          `comment=${evt.commentId} rules=${outcome.matched.map((m) => m.rule).join(",")} mode=${outcome.mode} status=${outcome.row?.status || "?"}`, row.clientKey);
        return;
      }
    }
    if (process.env.FB_AUTO_REPLY_ENABLED === "false") { logChannelActivity("facebook", "comment-skipped", "FB_AUTO_REPLY_ENABLED=false", row.clientKey); return; }
    const gate = await facebookGate(row.clientKey);
    if (!gate.ok) { logChannelActivity("facebook", "comment-skipped", gate.reason, row.clientKey); return; }
    const lang = detectLanguage(evt.message || "");
    if (COMPLAINT.test(evt.message || "")) {
      logChannelActivity("facebook", "comment-complaint-priority", `comment ${evt.commentId} needs human attention: ${(evt.message || "").slice(0, 120)}`, row.clientKey);
      await graphRequest("POST", `/${evt.commentId}/comments`, { token, body: { message: txt(lang, "We are sorry about this. Our team will look into it personally — please message us in Messenger with your order details.", "দুঃখিত। আমাদের টিম ব্যক্তিগতভাবে বিষয়টি দেখবে — অনুগ্রহ করে অর্ডারের বিবরণসহ মেসেঞ্জারে মেসেজ করুন।") } });
      return;
    }
    const invitation = txt(lang,
      "Hi! Thanks for your comment. I can help you order or answer in detail here — tell me what you're looking for.",
      "হ্যালো! মন্তব্যের জন্য ধন্যবাদ। আমি এখানে অর্ডার করতে বা বিস্তারিত উত্তর দিতে সাহায্য করতে পারি — আপনি কী খুঁজছেন বলুন।");
    const priv = await graphRequest("POST", `/${evt.commentId}/private_replies`, { token, body: { message: invitation } });
    const { intent } = detectIntent(evt.message || "");
    const pub = await graphRequest("POST", `/${evt.commentId}/comments`, { token, body: { message: commentReplyFor(intent, lang, priv.ok) } });
    logChannelActivity("facebook", "comment-replied", `comment=${evt.commentId} private=${priv.ok} public=${pub.ok}`, row.clientKey);
  },

  async handleFacebookMessage(row: ChannelRow, token: string, evt: any): Promise<void> {
    if (evt.mid && !(await claimChannelEventDurable(`fb:${row.clientKey}:mid:${evt.mid}`, row.clientKey))) { logChannelActivity("facebook", "message-duplicate-skipped", String(evt.mid), row.clientKey); return; }
    const sendText = async (text: string, quickLabels?: string[]) => graphRequest("POST", "/me/messages", {
      token, body: { recipient: { id: evt.senderId }, messaging_type: "RESPONSE",
        message: { text: String(text || "").slice(0, 2000),
          ...(quickLabels?.length ? { quick_replies: buildQuickReplies(quickLabels) } : {}) } },
    });
    const sendProducts = async (products: any[]) => {
      rememberChannelProducts(row.clientKey, "messenger", evt.senderId, products);
      return graphRequest("POST", "/me/messages", {
        token, body: { recipient: { id: evt.senderId }, messaging_type: "RESPONSE",
          message: { attachment: buildProductCarousel(products) } },
      });
    };
    const gate = await facebookGate(row.clientKey);
    if (!gate.ok) {
      logChannelActivity("facebook", "message-skipped", gate.reason, row.clientKey);
      if (gate.reason === "monthly message cap reached")
        await sendText("Our assistant has reached its monthly chat limit, so it can't answer right now. Please contact the shop's support team.");
      return;
    }
    // Phase 5 photo parity (legacy env channel behaviour, per-client Page).
    const photo = (evt.attachments || []).find((a: any) => a.type === "image" && a.url);
    if (photo && !evt.text) {
      try {
        const out = await photoSearchReply(row.clientKey, `fb:${row.externalId}:${evt.senderId}`, await fetchPhoto(photo.url));
        noteMessageUsed(row.clientKey);
        await sendText(out.reply, out.products.length ? ["Order this"] : undefined);
        if (out.products.length) await sendProducts(out.products);
        logChannelActivity("facebook", "message-photo-searched", `sender ${evt.senderId} products=${out.products.length}`, row.clientKey);
      } catch (e: any) {
        logChannelActivity("facebook", "message-photo-error", String(e?.message || e).slice(0, 200), row.clientKey);
        await sendText("I could not read that photo. Please send a clearer photo, or tell me the product name.");
      }
      return;
    }
    if ((evt.attachments || []).length && !evt.text && !evt.postbackPayload) {
      await sendText("I can read text and product photos. Please type your question or send a product photo.");
      return;
    }
    // Phase 5 order parity: ORDER: postback / "Order this" / in-flow steps.
    const ordered = await handleChannelOrderMessage({
      clientKey: row.clientKey, senderId: evt.senderId,
      adapter: { channel: "messenger", sendText, sendProducts },
      text: evt.text, quickReplyPayload: evt.quickReplyPayload, postbackPayload: evt.postbackPayload,
    });
    if (ordered) { noteMessageUsed(row.clientKey); logChannelActivity("facebook", "message-order-flow", `sender ${evt.senderId}`, row.clientKey); return; }

    const text = evt.text || evt.quickReplyPayload || evt.postbackPayload || "";
    if (!text) { await sendText("I can read text messages here. Please type your question."); return; }
    const reply = await ChatService.handle(row.clientKey, {
      message: text, sessionId: `fb:${row.externalId}:${evt.senderId}`, visitorId: evt.senderId, channel: "messenger",
    } as any);
    noteMessageUsed(row.clientKey);
    const quick = [...(reply.quickReplies || [])];
    if (reply.products?.length && !quick.includes("Order this")) quick.push("Order this");
    await sendText(reply.reply, quick.length ? quick : undefined);
    if (reply.products?.length) await sendProducts(reply.products);
    logChannelActivity("facebook", "message-replied", `page=${row.externalId} sender=${evt.senderId} intent=${reply.intent}`, row.clientKey);
  },

  /* ── C-03: WhatsApp ───────────────────────────────────────────────── */
  /** Process one WhatsApp webhook delivery. Caller answers 200 first. */
  async handleWhatsAppWebhook(body: any, rawBody: Buffer | undefined, signature: string | undefined): Promise<void> {
    if (!waAppSecret()) { logChannelActivity("whatsapp", "webhook-inert", "WHATSAPP_APP_SECRET/FB_APP_SECRET not set; events skipped"); return; }
    if (!verifySignature(rawBody, signature, waAppSecret())) {
      logChannelActivity("whatsapp", "webhook-bad-signature", "signature verification failed; events skipped");
      return;
    }
    const entries: any[] = Array.isArray(body?.entry) ? body.entry : [];
    for (const entry of entries) {
      for (const change of (Array.isArray(entry?.changes) ? entry.changes : [])) {
        const value = change?.value || {};
        const phoneNumberId = value?.metadata?.phone_number_id ? String(value.metadata.phone_number_id) : "";
        const messages: any[] = Array.isArray(value?.messages) ? value.messages : [];
        if (!phoneNumberId || !messages.length) continue; // statuses/receipts carry no user intent
        const row = await findChannelByExternal("whatsapp", phoneNumberId).catch(() => null);
        if (!row) { logChannelActivity("whatsapp", "webhook-unknown-number", `phone_number_id ${phoneNumberId} is not connected to any client; skipped`); continue; }
        for (const msg of messages) {
          void this.handleWhatsAppMessage(row, msg).catch(e => logChannelActivity("whatsapp", "message-error", String(e?.message || e).slice(0, 200), row.clientKey));
        }
      }
    }
  },

  async handleWhatsAppMessage(row: ChannelRow, msg: any): Promise<void> {
    const from = String(msg?.from || "");
    if (!from) return;
    if (msg?.id && !(await claimChannelEventDurable(`wa:${row.clientKey}:mid:${msg.id}`, row.clientKey))) { logChannelActivity("whatsapp", "message-duplicate-skipped", String(msg.id), row.clientKey); return; }
    // Any inbound message (re)opens Meta's 24h customer-service window.
    await noteWhatsAppInbound(row, from);
    if (row.status !== "CONNECTED") { logChannelActivity("whatsapp", "message-skipped", `status=${row.status}`, row.clientKey); return; }
    const gate = await whatsappGate(row.clientKey);
    if (!gate.ok) { logChannelActivity("whatsapp", "message-skipped", gate.reason, row.clientKey); return; }
    const token = channelToken(row);
    if (!token) { logChannelActivity("whatsapp", "message-skipped", "no decryptable token", row.clientKey); return; }

    const sendText = async (text: string, quickLabels?: string[]) => {
      if (quickLabels?.length) {
        const ok = await this.sendWhatsAppButtons(row, token, from, text, quickLabels);
        if (ok) return true;
      }
      return this.sendWhatsAppText(row, token, from, text);
    };
    const sendProducts = async (products: any[]) => {
      rememberChannelProducts(row.clientKey, "whatsapp", from, products);
      const lines = products.slice(0, 5).map((pr: any) => `• ${pr.name}${pr.price !== undefined ? ` — ${pr.price}` : ""}${pr.url ? `\n  ${pr.url}` : ""}`);
      if (lines.length) await this.sendWhatsAppText(row, token, from, lines.join("\n"));
      return true;
    };

    // Phase 5 photo parity: WA image -> media download (Bearer) -> search.
    if (msg?.image?.id && !msg?.text?.body) {
      try {
        const media = await graphRequest("GET", `/${msg.image.id}`, { token, query: { fields: "url,mime_type" } });
        if (!media.ok || !media.json?.url) throw new Error(`media lookup ${media.status}`);
        const photo = await fetchPhoto(String(media.json.url), { authorization: `Bearer ${token}` });
        const out = await photoSearchReply(row.clientKey, `wa:${row.externalId}:${from}`,
          { buffer: photo.buffer, mime: String(media.json.mime_type || photo.mime) });
        noteMessageUsed(row.clientKey);
        await sendText(out.reply, out.products.length ? ["Order this"] : undefined);
        if (out.products.length) await sendProducts(out.products);
        logChannelActivity("whatsapp", "message-photo-searched", `from=${from} products=${out.products.length}`, row.clientKey);
      } catch (e: any) {
        logChannelActivity("whatsapp", "message-photo-error", String(e?.message || e).slice(0, 200), row.clientKey);
        await this.sendWhatsAppText(row, token, from, "I could not read that photo. Please send a clearer photo, or tell me the product name.");
      }
      return;
    }

    const buttonId = msg?.interactive?.button_reply?.id ? String(msg.interactive.button_reply.id) : undefined;
    const text = msg?.text?.body || msg?.button?.text || msg?.interactive?.button_reply?.title
      || msg?.interactive?.list_reply?.title || msg?.image?.caption || "";
    // Phase 5 order parity (same state machine as Messenger).
    const ordered = await handleChannelOrderMessage({
      clientKey: row.clientKey, senderId: from,
      adapter: { channel: "whatsapp", sendText, sendProducts },
      text: String(text || ""),
      quickReplyPayload: buttonId === "__order" || text === "Order this" ? "Order this" : undefined,
      postbackPayload: buttonId?.startsWith("ORDER:") ? buttonId : undefined,
    });
    if (ordered) { noteMessageUsed(row.clientKey); logChannelActivity("whatsapp", "message-order-flow", `from=${from}`, row.clientKey); return; }

    if (!text) {
      await this.sendWhatsAppText(row, token, from, "I can read text messages and product photos here. Please type your question or send a product photo.");
      return;
    }
    const reply = await ChatService.handle(row.clientKey, {
      message: String(text), sessionId: `wa:${row.externalId}:${from}`, visitorId: from, channel: "whatsapp",
    } as any);
    noteMessageUsed(row.clientKey);
    const productLines = (reply.products || []).slice(0, 5).map((pr: any) => `• ${pr.name}${pr.price !== undefined ? ` — ${pr.price}` : ""}${pr.url ? `\n  ${pr.url}` : ""}`);
    const out = [String(reply.reply || ""), ...(productLines.length ? ["", ...productLines] : [])].join("\n").slice(0, 4096);
    await sendText(out, reply.products?.length ? ["Order this"] : undefined);
    if (reply.products?.length) rememberChannelProducts(row.clientKey, "whatsapp", from, reply.products);
    logChannelActivity("whatsapp", "message-replied", `number=${row.externalId} from=${from} intent=${reply.intent}`, row.clientKey);
  },

  /** Interactive reply buttons (max 3, title <=20 chars); false = caller falls back to text. */
  async sendWhatsAppButtons(row: ChannelRow, token: string, to: string, body: string, labels: string[]): Promise<boolean> {
    const buttons = labels.filter(Boolean).slice(0, 3).map((label) => ({
      type: "reply",
      reply: { id: label === "Order this" ? "__order" : label.slice(0, 256), title: label.slice(0, 20) },
    }));
    if (!buttons.length) return false;
    const r = await graphRequest("POST", `/${row.externalId}/messages`, {
      token, body: { messaging_product: "whatsapp", recipient_type: "individual", to, type: "interactive",
        interactive: { type: "button", body: { text: String(body || "").slice(0, 1024) }, action: { buttons } } },
    });
    return r.ok;
  },

  async sendWhatsAppText(row: ChannelRow, token: string, to: string, text: string): Promise<boolean> {
    const r = await graphRequest("POST", `/${row.externalId}/messages`, {
      token, body: { messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { body: String(text).slice(0, 4096) } },
    });
    return r.ok;
  },

  /**
   * POST /channels/whatsapp/send — proactive send with the 24h rule:
   * free-form text only inside 24h of the customer's last inbound message;
   * outside it, an approved template is required (Meta enforces this too —
   * we refuse first with a clear WINDOW_CLOSED error instead of a Graph 131047).
   */
  async whatsappSend(input: {
    clientKey: string; to: string; type?: string; text?: string;
    template?: { name: string; language?: string; components?: unknown[] };
    phoneNumberId?: string;
  }): Promise<Record<string, unknown>> {
    if (!input.to) throw new AppError(400, "to (customer WhatsApp number, international format) is required.");
    const gate = await whatsappGate(input.clientKey);
    if (!gate.ok) throw new AppError(403, `WhatsApp channel is not enabled for this client: ${gate.reason}. Check the whatsappChannel licence feature, chatbot_whatsapp_enabled, chatbot_show and the monthly message cap.`);
    const rows = await listChannelsForClient(input.clientKey, "whatsapp");
    const row = input.phoneNumberId ? rows.find(r => r.externalId === String(input.phoneNumberId)) : rows[0];
    if (!row) throw new AppError(404, "No WhatsApp number is connected for this client. Save one via POST /channels/config first.");
    const token = channelToken(row);
    if (!token) throw new AppError(503, "The stored WhatsApp token cannot be decrypted. Reconnect the number.");
    const type = String(input.type || (input.template ? "template" : "text")).toLowerCase();

    if (type === "template") {
      if (!input.template?.name) throw new AppError(400, "template.name is required for a template message.");
      const r = await graphRequest("POST", `/${row.externalId}/messages`, {
        token,
        body: {
          messaging_product: "whatsapp", recipient_type: "individual", to: input.to, type: "template",
          template: { name: input.template.name, language: { code: input.template.language || "en" }, ...(input.template.components ? { components: input.template.components } : {}) },
        },
      });
      if (!r.ok) throw new AppError(502, `WhatsApp template send failed${r.json?.error?.message ? `: ${r.json.error.message}` : ""}.`);
      logChannelActivity("whatsapp", "template-sent", `to=${input.to} template=${input.template.name}`, input.clientKey);
      return { sent: true, type: "template", messageId: r.json?.messages?.[0]?.id || null };
    }
    if (type !== "text") throw new AppError(400, 'type must be "text" or "template".');
    if (!input.text) throw new AppError(400, "text is required for a text message.");
    const lastInboundAt = await whatsappLastInboundAt(row, input.to);
    if (!lastInboundAt || Date.now() - lastInboundAt > 24 * 3600_000) {
      const err = new AppError(409, "The 24-hour WhatsApp window for this customer is closed (no inbound message in the last 24 hours). Send an approved template message instead.");
      (err as any).code = "WINDOW_CLOSED";
      throw err;
    }
    const ok = await this.sendWhatsAppText(row, token, input.to, input.text);
    if (!ok) throw new AppError(502, "WhatsApp text send failed. Check channel health (GET /channels/health?probe=1).");
    logChannelActivity("whatsapp", "text-sent", `to=${input.to}`, input.clientKey);
    return { sent: true, type: "text", windowExpiresAt: new Date(lastInboundAt + 24 * 3600_000).toISOString() };
  },
};

/* ── OAuth state nonces (in-memory, 15 min) ─────────────────────────── */
const oauthStates = new Map<string, { clientKey: string; expiresAt: number }>();

function verifyHandshake(query: Record<string, unknown>, verifyToken: string): { ok: boolean; challenge?: string; configured: boolean } {
  if (!verifyToken) return { ok: false, configured: false };
  const ok = String(query["hub.mode"] || "") === "subscribe" && String(query["hub.verify_token"] || "") === verifyToken;
  return { ok, configured: true, challenge: ok ? String(query["hub.challenge"] || "") : undefined };
}

/* ── WhatsApp 24h window tracking: in-memory + persisted in config ──── */
const waWindows = new Map<string, number>(); // `${phoneNumberId}:${waId}` -> last inbound ms
const waKey = (row: ChannelRow, waId: string) => `${row.externalId}:${waId}`;

async function noteWhatsAppInbound(row: ChannelRow, waId: string): Promise<void> {
  const now = Date.now();
  waWindows.set(waKey(row, waId), now);
  const cfg = (row.config && typeof row.config === "object" ? row.config : {}) as Record<string, any>;
  const windows = { ...(cfg.windows || {}), [waId]: new Date(now).toISOString() };
  // Bound the persisted map: keep the 200 most recent contacts.
  const entries = Object.entries(windows).sort((a, b) => String(b[1]).localeCompare(String(a[1]))).slice(0, 200);
  await updateChannelConfig(row, { windows: Object.fromEntries(entries), lastInboundAt: new Date(now).toISOString() });
}

export async function whatsappLastInboundAt(row: ChannelRow, waId: string): Promise<number | null> {
  const mem = waWindows.get(waKey(row, waId));
  if (mem) return mem;
  const cfg = (row.config && typeof row.config === "object" ? row.config : {}) as Record<string, any>;
  const iso = cfg.windows?.[waId];
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isFinite(t) ? t : null;
}
export const __resetWhatsAppWindows = (): void => waWindows.clear();
