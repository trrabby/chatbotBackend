/**
 * V4 lead capture — pure helpers.
 *
 * The value-first rule lives in the chat flow (the bot explains the benefit
 * BEFORE asking); this file only parses and merges what the customer
 * freely chose to share afterwards.
 */
/** Normalise a phone for dedupe comparison: digits + one leading +. */
export function normalisePhone(raw?: string): string {
  if (!raw) return "";
  const cleaned = String(raw).replace(/[\s\-()]/g, "");
  const plus = cleaned.startsWith("+") ? "+" : "";
  return plus + cleaned.replace(/\+/g, "").replace(/\D/g, "");
}
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE_RE = /\+?\d[\d\s-]{8,16}\d/;
export interface LeadDetails { name?: string; phone?: string; email?: string }
/**
 * Loose-parse a free-text reply like "I'm Rahim, phone 01712345678,
 * email rahim@mail.com" (any subset, any order). Whatever is left after
 * removing the email/phone and filler phrases is treated as the name.
 */
export function parseLeadDetails(text: string): LeadDetails {
  const out: LeadDetails = {};
  let rest = ` ${String(text || "")} `;
  const email = rest.match(EMAIL_RE);
  if (email) { out.email = email[0].toLowerCase(); rest = rest.replace(email[0], " "); }
  const phone = rest.match(PHONE_RE);
  if (phone) { out.phone = phone[0].replace(/[^\d+]/g, ""); rest = rest.replace(phone[0], " "); }
  // "my name it Towfiq" (typo for "is") and "i want to take it. my name is X"
  // must yield just the name — never the whole sentence as a "name".
  // Labelled forms from the owner transcript: "Name: Towfiq", "naam - Towfiq",
  // "Mobile; 016…" (label only, no name — the label must never become a name).
  const named = rest.match(/\bmy name (?:is|it|iz)\s+([A-Za-z\u0980-\u09FF][A-Za-z\u0980-\u09FF.'-]*(?:\s+[A-Za-z\u0980-\u09FF][A-Za-z\u0980-\u09FF.'-]*){0,3})/i)
    || rest.match(/(?:^|[.;\n])\s*(?:name|naam|নাম)\s*[:\-–]\s*([A-Za-z\u0980-\u09FF][A-Za-z\u0980-\u09FF.'-]*(?:\s+[A-Za-z\u0980-\u09FF][A-Za-z\u0980-\u09FF.'-]*){0,3})/i)
    || rest.match(/\b(?:amar naam|amar nam|my naam)\s+(?:holo\s+)?([A-Za-z\u0980-\u09FF][A-Za-z\u0980-\u09FF.'-]*(?:\s+[A-Za-z\u0980-\u09FF][A-Za-z\u0980-\u09FF.'-]*){0,3})/i)
    || rest.match(/\b(?:i am|i'm|this is|call me)\s+([A-Za-z\u0980-\u09FF][A-Za-z\u0980-\u09FF.'-]*(?:\s+[A-Za-z\u0980-\u09FF][A-Za-z\u0980-\u09FF.'-]*){0,3})/i)
    || rest.match(/(?:আমার নাম|নাম হলো|আমি)\s+([A-Za-z\u0980-\u09FF][A-Za-z\u0980-\u09FF.'-]*(?:\s+[A-Za-z\u0980-\u09FF][A-Za-z\u0980-\u09FF.'-]*){0,3})/);
  if (named) {
    const cand = named[1].replace(/\b(and|phone|mobile|number|email|whatsapp|contact|please)\b.*$/i, "").trim();
    // "আমি স্কুল ওএস কিনতে চাই" — the candidate is a buy sentence,
    // not a name (see sentence guard below); never echo it as one.
    const sentenceCand = /(?:^|\s)(চাই|কিনতে|কিনব|নিতে|অর্ডার|স্কুল|প্যাকেজ|দাম)(?=\s|$)/.test(cand)
      || /\b(want|buy|order|purchase|take|price|package|product|school|elite|chatbot)\b/i.test(cand);
    if (cand && !sentenceCand && !/^(interested|looking|here|from|the|a)$/i.test(cand)) out.name = cand;
    return out;
  }
  const name = rest
    .replace(/\b(i want to (take|buy|get|order) (it|this|that)|want to (take|buy) it|kinte chai|nite chai|my name is|my name it|my email is|my phone is|my number is|my whatsapp is|email is|phone is|number is|amar email|amar phone|amar number|here is|i am|i'm|this is|call me|mobile number|phone number|whatsapp number|contact number|name|naam|mobile|phone|whatsapp|contact|number|email|mail|is)\b/gi, " ")
    .replace(/[,:;]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // A name is at least one word of letters; pure digits/punctuation don't count.
  // A SENTENCE is never a name: the live transcript "আমি স্কুল ওএস কিনতে
  // চাই" was captured whole as the customer's name and echoed back
  // ("ধন্যবাদ, আমি স্কুল ওএস কিনতে চাই।"). Unlabelled leftovers that
  // carry pronouns / buy verbs / request words are the visitor's
  // sentence, not their name — only a short plausible name stands.
  const sentenceLike = /(?:^|\s)(আমি|আমাকে|আমার|আপনি|তুমি|চাই|কিনতে|কিনব|নিতে|অর্ডার|দিন|বলুন|জানতে|প্যাকেজ|দাম|স্কুল|পণ্য|সেবা)(?=\s|$)/.test(name)
    || /\b(i|you|want|wanna|buy|order|purchase|take|get|need|please|price|package|product|school|elite|chatbot|webcraft|kinte|chai|lagbe|dam|koto)\b/i.test(name)
    || name.split(/\s+/).filter(Boolean).length > 4;
  if (name && !sentenceLike && /[A-Za-z\u0980-\u09FF]/.test(name) && name.length <= 60) out.name = name;
  return out;
}
/** A stored customer name is only trusted when it still looks like a
 *  name. Sessions created before the sentence guard can carry
 *  "আমি স্কুল ওএস কিনতে চাই" as the name and echo it forever
 *  ("ধন্যবাদ, আমি স্কুল ওএস কিনতে চাই।") — clear those on use. */
export function plausibleLeadName(name?: string): string | undefined {
  const s = String(name || "").replace(/\s+/g, " ").trim();
  if (!s || s.length > 60) return undefined;
  if (s.split(/\s+/).length > 4) return undefined;
  if (/(?:^|\s)(আমি|আমাকে|আমার|আপনি|তুমি|চাই|কিনতে|কিনব|নিতে|অর্ডার|দিন|বলুন|জানতে|প্যাকেজ|দাম|স্কুল|পণ্য|সেবা|চ্যাটবট)(?=\s|$)/.test(s)) return undefined;
  if (/\b(i|you|want|wanna|buy|order|purchase|take|get|need|please|price|package|product|school|elite|chatbot|webcraft|kinte|chai|lagbe|dam|koto)\b/i.test(s)) return undefined;
  return /[A-Za-z\u0980-\u09FF]/.test(s) ? s : undefined;
}
/** The customer declining a lead ask — always respected, never argued with. */
export function isLeadDecline(text: string): boolean {
  const t = String(text || "").trim().toLowerCase();
  if (/^(no|nope|skip|not now|no thanks|stop|না|লাগবে না|দরকার নেই)/.test(t)) return true;
  return /(don'?t|do not) (want|share|give)|not interested/.test(t);
}
/** Merge an incoming lead into an existing one: incoming non-empty wins,
 *  except optIn — once a customer opted in, a later sparse record must not
 *  silently opt them out. Pure. */
export function mergeLeadFields<T extends Record<string, any>>(existing: T, incoming: Record<string, any>): T {
  const out: Record<string, any> = { ...existing };
  for (const [k, v] of Object.entries(incoming)) {
    if (v === undefined || v === null || v === "") continue;
    if (k === "optIn") { out.optIn = existing.optIn === true || v === true; continue; }
    out[k] = v;
  }
  return out as T;
}
/** The message explicitly labels a name ("Name: Towfiq", "my name is …",
 *  "amar naam …") — a lead answer even when no ask source is recognised. */
export const hasLeadNameLabel = (text: string): boolean =>
  /(?:^|[.;\n])\s*(?:name|naam|নাম)\s*[:\-–]|\bmy name (?:is|it|iz)\b|\bamar naam\b|\bcall me\b/i.test(String(text || ""));
