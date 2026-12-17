/**
 * V4 Facebook/Messenger pure helpers: webhook signature verification,
 * webhook payload parsing, and Send-API payload builders. No I/O here —
 * everything is unit-testable without Meta credentials.
 */
import crypto from "node:crypto";
import { config } from "../../../config";
import { Lang, txt } from "../Language/language";
import { ShopProduct } from "../ShopConnector/shopconnector.types";
import { fbConfig } from "./facebook.config";

export interface FbCommentEvent {
  commentId: string;
  postId?: string;
  senderId?: string;
  senderName?: string;
  message?: string;
}

export interface FbMessageEvent {
  senderId: string;
  text?: string;
  quickReplyPayload?: string;
  postbackPayload?: string;
  mid?: string;
  attachments?: { type: string; url?: string }[];
}

/**
 * Verify Meta's X-Hub-Signature-256 header: "sha256=" + HMAC_SHA256(rawBody,
 * appSecret) as hex. Constant-time comparison; false whenever the secret,
 * the header, or the raw body is missing (never throws).
 */
export function verifySignature(
  rawBody: Buffer | string | undefined,
  signatureHeader: string | undefined,
  appSecret: string,
): boolean {
  if (!rawBody || !signatureHeader || !appSecret) return false;
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), "utf8");
  if (!body.length) return false;
  const expected = "sha256=" + crypto.createHmac("sha256", appSecret).update(body).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signatureHeader, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Walk a Meta webhook body into the two event kinds this channel handles:
 * - Page feed comments (entry[].changes[], field "feed", item "comment",
 *   verb "add"). The Page's OWN comments are skipped so the bot never
 *   replies to itself in a loop.
 * - Messenger messages (entry[].messaging[]): text, quick replies and
 *   postbacks. Echoes (the Page's own sends) and delivery/read receipts
 *   are skipped.
 */
export function parseWebhookEvents(body: any): { comments: FbCommentEvent[]; messages: FbMessageEvent[] } {
  const comments: FbCommentEvent[] = [];
  const messages: FbMessageEvent[] = [];
  const entries: any[] = Array.isArray(body?.entry) ? body.entry : [];
  for (const entry of entries) {
    const changes: any[] = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      if (change?.field !== "feed") continue;
      const value = change?.value;
      if (!value || value.item !== "comment" || value.verb !== "add") continue;
      if (!value.comment_id) continue;
      const senderId = value.from?.id ? String(value.from.id) : undefined;
      // Own reply: the comment author is the Page itself — identified by the
      // configured page id OR by the webhook entry's own id (entry.id is
      // always the Page the event belongs to).
      if (senderId && ((fbConfig.pageId && senderId === fbConfig.pageId) || (entry?.id && senderId === String(entry.id)))) continue;
      comments.push({
        commentId: String(value.comment_id),
        postId: value.post_id ? String(value.post_id) : undefined,
        senderId,
        senderName: value.from?.name ? String(value.from.name) : undefined,
        message: value.message ? String(value.message) : undefined,
      });
    }
    const messaging: any[] = Array.isArray(entry?.messaging) ? entry.messaging : [];
    for (const item of messaging) {
      const senderId = item?.sender?.id ? String(item.sender.id) : undefined;
      if (!senderId) continue;
      if (item?.delivery || item?.read) continue; // receipts carry no user intent
      const message = item?.message;
      if (message?.is_echo) continue; // the Page's own outgoing message
      const postback = item?.postback;
      if (!message && !postback) continue;
      messages.push({
        senderId,
        text: message?.text ? String(message.text) : undefined,
        quickReplyPayload: message?.quick_reply?.payload ? String(message.quick_reply.payload) : undefined,
        postbackPayload: postback?.payload ? String(postback.payload) : undefined,
        mid: message?.mid ? String(message.mid) : undefined,
        attachments: Array.isArray(message?.attachments) ? message.attachments.map((a: any) => ({ type: String(a?.type || "file"), url: a?.payload?.url ? String(a.payload.url) : undefined })) : undefined,
      });
    }
  }
  return { comments, messages };
}

/** Meta quick replies: max 13, titles max 20 chars; payload = the label itself. */
export function buildQuickReplies(labels: string[]): { content_type: "text"; title: string; payload: string }[] {
  return labels
    .filter(l => typeof l === "string" && l.trim().length > 0)
    .slice(0, 13)
    .map(label => ({ content_type: "text" as const, title: label.slice(0, 20), payload: label }));
}

/**
 * Generic-template product carousel for Messenger. Up to 10 elements.
 * The "View" web_url button is omitted when the product has no URL (no
 * storefront configured / shop didn't return one) — never a guessed URL.
 * "Order this" is a postback the service turns into the order flow.
 */
export function buildProductCarousel(products: ShopProduct[]): any {
  const elements = products.slice(0, 10).map(p => {
    const bits: string[] = [];
    if (p.price !== undefined) bits.push(`${p.price} ${config.currency}`);
    if (p.stock !== undefined) bits.push(p.stock > 0 ? "In stock" : "Out of stock");
    const buttons: any[] = [];
    if (p.url) buttons.push({ type: "web_url", url: p.url, title: "View" });
    buttons.push({ type: "postback", title: "Order this", payload: `ORDER:${p.id}` });
    return {
      title: String(p.name || "Product").slice(0, 80),
      ...(bits.length ? { subtitle: bits.join(" — ") } : {}),
      ...(p.image ? { image_url: p.image } : {}),
      buttons,
    };
  });
  return { type: "template", payload: { template_type: "generic", elements } };
}

/**
 * Short PUBLIC reply posted under a Page comment. Deliberately generic —
 * no prices or stock figures in public comments; details move to the
 * private Messenger thread (see FacebookService.handleComment).
 */
export function commentReplyFor(intent: string, lang: Lang, privateSent = false): string {
  if (!privateSent) return txt(lang, "Thanks for your comment! Please message us in Messenger and we will help you there.", "মন্তব্যের জন্য ধন্যবাদ! অনুগ্রহ করে মেসেঞ্জারে মেসেজ করুন, আমরা সেখানে সাহায্য করব।");
  switch (intent) {
    case "product_search":
      return txt(lang,
        "Thanks for your interest! I've sent you the product details in Messenger — please check your inbox.",
        "আগ্রহের জন্য ধন্যবাদ! পণ্যের বিস্তারিত মেসেঞ্জারে পাঠিয়ে দিয়েছি — ইনবক্স চেক করুন।");
    case "offers":
    case "coupons":
    case "flash_sale":
      return txt(lang,
        "We do have offers running! I've sent the current deals to your Messenger inbox.",
        "আমাদের অফার চলছে! বর্তমান অফারগুলো আপনার মেসেঞ্জার ইনবক্সে পাঠিয়ে দিয়েছি।");
    case "shipping":
      return txt(lang,
        "Thanks for asking! I've sent our delivery charges and times to your Messenger inbox.",
        "জিজ্ঞাসার জন্য ধন্যবাদ! ডেলিভারি খরচ ও সময় আপনার মেসেঞ্জার ইনবক্সে পাঠিয়ে দিয়েছি।");
    case "order_tracking":
    case "tracking":
      return txt(lang,
        "I can check that for you — please message us in Messenger with your order or tracking number.",
        "আমি চেক করে দিচ্ছি — অর্ডার বা ট্র্যাকিং নম্বরটি মেসেঞ্জারে মেসেজ করে পাঠান।");
    default:
      return txt(lang,
        "Thanks for your comment! I've replied in Messenger — please check your inbox for details.",
        "মন্তব্যের জন্য ধন্যবাদ! মেসেঞ্জারে উত্তর দিয়েছি — বিস্তারিত জানতে ইনবক্স চেক করুন।");
  }
}
