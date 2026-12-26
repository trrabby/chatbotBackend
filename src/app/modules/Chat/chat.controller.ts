import { Request, Response } from "express";
import { SettingsService } from "../Settings/settings.service";
import { ChatService } from "./chat.service";
import { LicenseService } from "../License/license.service";
import { monthlyUsed, noteMessageUsed } from "../License/license.usage";
import { detectLanguage, txt } from "../Language/language";
import { sendMessageSchema } from "./chat.validation";
import { chatHistory } from "./chat.history";
/** V3.2: chatbot_show=false (shop settings > DB overrides > .env) disables chat. */
const checkShown = async (res: Response): Promise<boolean> => {
  if (await SettingsService.isShown()) return true;
  res.status(403).json({ success: false, message: "Chatbot is disabled for this shop (chatbot_show=false).", reason: "chatbot_show=false" });
  return false;
};
const parse = (req: Request, res: Response) => {
  const v = sendMessageSchema.safeParse(req.body);
  if (!v.success) { res.status(400).json({ success: false, message: v.error.issues[0]?.message || "Invalid body" }); return null; }
  // Lead-summary source page: explicit widget pageUrl wins; otherwise
  // the Referer (the embedding page) or Origin header. Sanitised
  // (query/hash stripped) where the summary is built.
  const pageUrl = v.data.pageUrl
    || String(req.headers.referer || req.headers.referrer || req.headers.origin || "").slice(0, 500)
    || undefined;
  return { ...v.data, pageUrl };
};
/** V5.4: the client's monthly message cap (licence feature `chatbotMonthlyMessages`, pushed by WebCraft). Over the cap the chat
 *  answers politely with a normal reply (HTTP 200) instead of an error, so the widget shows it like any other message. */
const capReply = async (clientKey: string, body: { sessionId?: string; message: string; language?: string }) => {
  const cap = await LicenseService.getMessageCap(clientKey).catch(() => null);
  if (cap === null) return null;
  if ((await monthlyUsed(clientKey)) < cap) return null;
  const lang = body.language === "bn" || body.language === "en" ? body.language : detectLanguage(body.message);
  return { sessionId: body.sessionId || "", intent: "limit", language: lang, limitReached: true, products: [], recommendations: [], sources: [], quickReplies: [], actions: [], cards: [],
    reply: txt(lang, "Our assistant has reached its monthly chat limit, so it can't answer right now. Please contact the shop's support team — they will be happy to help.", "আমাদের সহকারী এই মাসের চ্যাট সীমায় পৌঁছে গেছে, তাই এখন উত্তর দিতে পারছে না। অনুগ্রহ করে শপের সাপোর্ট টিমের সাথে যোগাযোগ করুন।") };
};
export const ChatController = {
  // Phase 7: history restore for a returning widget visitor (read-only).
  history: async (req: Request, res: Response) => {
    const data = await chatHistory((req as any).clientKey || "", String(req.query.sessionId || ""), Number(req.query.limit || 50));
    res.json({ success: true, data });
  },
  message: async (req: Request, res: Response) => {
    if (!(await checkShown(res))) return;
    const body = parse(req, res); if (!body) return;
    const capped = await capReply((req as any).clientKey || "", body);
    if (capped) { res.json({ success: true, data: capped }); return; }
    const data = await ChatService.handle((req as any).clientKey || "", body);
    noteMessageUsed((req as any).clientKey || "");
    res.json({ success: true, data });
  },
  // Server-Sent Events streaming: meta -> token chunks -> done. Guest-friendly (no JWT).
  stream: async (req: Request, res: Response) => {
    if (!(await checkShown(res))) return;
    const body = parse(req, res); if (!body) return;
    const capped = await capReply((req as any).clientKey || "", body);
    const data: any = capped || await ChatService.handle((req as any).clientKey || "", body);
    if (!capped) noteMessageUsed((req as any).clientKey || "");
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const send = (event: string, payload: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    send("meta", { sessionId: data.sessionId, intent: data.intent, language: data.language, replyScript: data.replyScript, products: data.products, recommendations: data.recommendations, sources: data.sources, quickReplies: data.quickReplies, actions: data.actions, cart: data.cart, cards: data.cards || [], mirror: data.mirror, hasMore: data.hasMore, answerLogId: data.answerLogId, feedbackId: data.feedbackId, faqEntryId: data.faqEntryId, answering: data.answering });
    // V4.8: LOSSLESS chunking. V4.7's /.{1,24}(\s|$)/g silently dropped newlines and any word longer than 24
    // characters (every URL), so the widget rebuilt a corrupted reply (166 chars became 126, a product link cut
    // mid-way). Now: split on word boundaries but keep EVERY character, and a short delay only.
    for (const chunk of chunkReply(data.reply)) { send("token", { text: chunk }); await new Promise(r => setTimeout(r, 8)); }
    send("done", { reply: data.reply, cards: data.cards || [], mirror: data.mirror, answerLogId: data.answerLogId, feedbackId: data.feedbackId, faqEntryId: data.faqEntryId, answering: data.answering }); res.end();
  },
};

/** V4.8: split a reply into ~24-char pieces at whitespace WITHOUT losing a single character (newlines, long URLs kept). */
export function chunkReply(text: string, size = 24): string[] {
  const out: string[] = []; let buf = "";
  for (const part of text.split(/(\s+)/)) {
    if (!part) continue;
    if (buf && (buf + part).length > size && !/^\s+$/.test(part)) { out.push(buf); buf = ""; }
    buf += part;
    while (buf.length > size * 3) { out.push(buf.slice(0, size * 3)); buf = buf.slice(size * 3); }
  }
  if (buf) out.push(buf);
  return out.length ? out : [text];
}
