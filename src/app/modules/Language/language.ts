/**
 * Bangla + English support (not a full i18n framework).
 *
 * V4.8 — language detection REWRITTEN. V4.7 matched romanised-Bangla markers
 * as raw SUBSTRINGS ("chai", "ache", "dam "), so ordinary English messages
 * flipped to Bangla and got a Bangla reply: "office ch-ai-rs", "head-ache
 * balm", "Ad-am", "a ch-ai-r". Now:
 *   - Bengali script is always Bangla (unchanged, U+0980–U+09FF);
 *   - romanised Bangla ("Banglish") needs WHOLE-WORD markers, and the
 *     ambiguous ones that are also English words (chai, ache, dam…) only
 *     count when a second marker backs them up;
 *   - the language is STICKY across a conversation (`resolveLanguage`): a
 *     short or ambiguous message (a product name, "inside", a phone
 *     number) keeps the language the customer was already using instead of
 *     flipping the whole chat.
 */
export type Lang = "bn" | "en";
/** Reply SCRIPT: Banglish (romanised Bangla) is bn content in Latin script.
 *  `language` on the wire stays bn/en; the script rides separately so a
 *  Banglish customer is answered in Roman Bangla, not Bengali script. */
export type ReplyScript = "en" | "bn" | "banglish";
const BENGALI = /[\u0980-\u09FF]/;
/** Romanised Bangla words that are NOT English words — one is enough. */
const BANGLISH_STRONG = new Set(["koto", "kinbo", "kinte", "kinchi", "kivabe", "kibhabe", "kothay", "kothai", "lagbe", "korbo", "korte", "pabo", "paben", "dibo", "dite", "kemon", "ekhane", "amar", "apnar", "apni", "tumi", "achhe", "dekhan", "dekhao", "jante", "janaben", "ponno", "ponner", "seba", "sebha", "kichu", "kisu", "bolen", "bolun", "janate", "dekhte", "nibo", "nite", "chaiye", "lagbey", "hobey", "korben", "kore", "diben", "paowa", "pawa", "jabe", "jabey", "thakbe", "ekta", "akta", "gulo", "gula", "tar", "seta", "konta", "kon", "kobe", "keno", "karon", "tahole", "ar", "aro", "beshi", "kom", "bhalo", "valo", "thik", "bujhte", "parbo", "parben", "shuru", "ses", "shesh", "prothom", "dwitiyo", "somporke", "somporkey", "somporkito", "bolo", "bol", "janao", "janau", "apnader", "amader", "bistarito", "niye", "somondhe"]);
/** Romanised Bangla words that are ALSO English words/names — need two markers in total. */
const BANGLISH_WEAK = new Set(["ache", "chai", "dam", "ki", "jonno", "hobe", "hoy", "nai", "bhai", "apu", "ase", "ami", "den", "na", "er", "te", "ke", "o", "je", "to", "ta", "ti", "ek", "dui", "tin", "char", "pach"]);
/** Common English function words — a message containing one is English, whatever the previous language was. */
const ENGLISH_FUNCTION = /\b(the|an?|is|are|was|were|do|does|did|you|your|yours|i|me|my|mine|we|our|can|could|will|would|shall|should|want|need|show|how|what|where|when|why|which|who|whom|have|has|had|please|hello|hi|hey|thanks?|thank|price|pricing|cost|order|track|buy|get|give|tell|about|for|with|to|of|in|on|at|by|from|it|its|this|that|these|those|any|some|much|many|only|more|all|running|current|currently|available|offer|offers|discount|waiver|larger|bigger|off|one|time|monthly|domain|hosting|pays|pay|paid|correct|number|name|take|package|packages|product|products|service|services|details|detail|information|features|feature|website|software|school|apartment|chatbot|store|shop|commerce|business|company|agency|support|contact|phone|email|start|started|begin|demo|example|running|waiver)\b/i;
/** Latin-script entity/product words that are an English message on their
 *  own ("e-commerce", "chatbot", "elite store") even with no function word. */
const ENGLISH_ENTITY = /^(e-?commerce|chatbot|cahtbot|elite( store| sotre)?|webcraft|school( software| management)?|apartment( owner os)?|software|website|domain|hosting|pricing|packages?|offers?|discount|waiver|waver)$/i;
const words = (text: string): string[] => text.toLowerCase().match(/[a-z]+/g) || [];

export function detectLanguage(text: string): Lang {
  if (BENGALI.test(text)) return "bn";
  const w = words(text);
  const strong = w.filter(x => BANGLISH_STRONG.has(x)).length;
  const weak = w.filter(x => BANGLISH_WEAK.has(x)).length;
  if (strong >= 1) return "bn";
  if (weak >= 2) return "bn";
  return "en";
}
/**
 * V4.8: the reply language for THIS message given the conversation so far.
 * Bengali script / Banglish → bn. A message with an English function word → en.
 * Anything else (a bare product name, "inside", a number, "ok") keeps `previous`.
 */
export function resolveLanguage(text: string, previous?: Lang): Lang {
  if (BENGALI.test(text)) return "bn";
  if (detectLanguage(text) === "bn") return "bn";
  if (ENGLISH_FUNCTION.test(text)) return "en";
  return previous ?? "en";
}
export const isBangla = (text: string) => detectLanguage(text) === "bn";

/**
 * Per-message reply script (correction round): a CLEAR signal in THIS
 * message wins over the widget-supplied language, the sticky language and
 * everything else — the live bug was the widget sending language:"bn"
 * (site default) and English questions being answered in Bangla.
 *   Bengali script -> bn; Banglish markers -> banglish (Roman Bangla);
 *   English words/entity -> en; ambiguous (a name, "yes", a number) ->
 *   previous script, then the supplied language, then en.
 */
export function detectReplyScript(text: string): ReplyScript | null {
  const t = String(text || "").trim();
  if (!t) return null;
  if (BENGALI.test(t)) return "bn";
  const w = words(t);
  const strong = w.filter(x => BANGLISH_STRONG.has(x)).length;
  const weak = w.filter(x => BANGLISH_WEAK.has(x)).length;
  if (strong >= 1 || weak >= 2) return "banglish";
  if (ENGLISH_FUNCTION.test(t) || ENGLISH_ENTITY.test(t.replace(/[?!.।]+$/g, "").trim())) return "en";
  // A longer Latin sentence with no Banglish marker is English, not sticky.
  if (w.length >= 4 && weak === 0) return "en";
  return null;
}
export function resolveReplyScript(
  text: string,
  opts: { previous?: ReplyScript | Lang; supplied?: Lang; pref?: Lang } = {},
): ReplyScript {
  // Per-message language (30 Dec transcript): a CLEAR signal in THIS
  // message always wins — an earlier "can you speak bangla" must not
  // stick Bengali onto later clear English ("Hi", "What packages…").
  // A standing preference only breaks ties for ambiguous messages.
  const clear = detectReplyScript(text);
  if (clear) return clear;
  if (opts.pref) return opts.pref;
  if (opts.previous) return opts.previous;
  if (opts.supplied) return opts.supplied;
  return "en";
}
export const scriptToLang = (script: ReplyScript): Lang => (script === "en" ? "en" : "bn");
/** Pick by script: txt3(script, english, banglaScript, romanBangla). */
export const txt3 = (script: ReplyScript, en: string, bn: string, banglish: string): string =>
  script === "en" ? en : script === "banglish" ? banglish : bn;

/** Pick the string for the language: txt(lang, english, bangla). */
export const txt = (lang: Lang, en: string, bn: string) => (lang === "bn" ? bn : en);

/**
 * V4.8: the STARTER suggestions shown before the customer has said anything —
 * three, not six. Every label is a message the bot handles with a real
 * answer (asserted by tests/v48-quality.mjs: each one routes to a concrete
 * intent, never to the unknown/not-found path). After the first reply the
 * widget shows CONTEXTUAL suggestions chosen by the server (see
 * Chat/suggest.ts) instead of this fixed list.
 */
export function quickRepliesFor(lang: Lang): string[] {
  return lang === "bn"
    ? ["পণ্য দেখান", "অর্ডার ট্র্যাক করুন", "ডেলিভারি চার্জ কত?"]
    : ["Show me products", "Track my order", "Delivery charges"];
}
/** System-prompt hint passed to the AI client so AI replies match the user. */
export const aiLanguageHint = (lang: Lang, script?: ReplyScript) =>
  script === "banglish"
    ? "Reply in Banglish — Bangla written in English (Latin) letters, matching the customer's style (e.g. \"Apnar jonno ei package ta bhalo hobe\"). Do NOT use Bengali script. Product names and prices stay exact."
    : lang === "bn" ? "Reply in Bangla (Bengali script), using simple everyday language." : "Reply in English. Do NOT reply in Bangla.";

/**
 * V5.3 — LANGUAGE DIRECTIVES. "Write me in Bengali", "do you write in Bengali?", "reply in English", "বাংলায় বলুন",
 * "Write me testosterone booster details in English" are instructions about HOW to answer — V5.2 searched the shop for
 * them ("we don't carry 'write me in bengali'") and pitched a lead capture. This extracts the language, whether the
 * message is ONLY the instruction (`pure`: nothing left to answer but "ok, switching"), and the message with the
 * instruction removed (`stripped`: what to actually route, e.g. "Write me testosterone booster details").
 */
export interface LanguageDirective { lang: Lang; pure: boolean; question: boolean; stripped: string }
// Typo variants are first-class: the live transcript "can you write in
// bemgali" must be a language question, not a product/memory search.
const BN_NAME = "(?:bengali language|bangla language|bengali|bemgali|bengaly|bengli|bangla|bangali|bamgla|বাংলা|বাংলায়|বাঙলা)";
const EN_NAME = "(?:english language|english|inglish|englis|engilsh|ইংরেজি|ইংরেজিতে|ইংলিশ|ইংলিশে)";
const FILLER_AFTER_STRIP = /\b(write|writing|speak|talk|reply|respond|answer|say|tell|type|chat|me|us|you|please|pls|can|could|would|do|does|will|in|into|using|with|language|also|now|just|then|from|on|to|the|a|tumi|apni|tui|jano|janen|paro|paren|bolo|bolun|bolte)\b|[?!.,।]/gi;
export function extractLanguageDirective(raw: string): LanguageDirective | null {
  const msg = raw.trim(); const low = msg.toLowerCase();
  let lang: Lang | null = null;
  if (new RegExp(`\\b(?:in|into|using|with)\\s+${BN_NAME}(?:\\s+language)?(?:\\s+(?:please|pls|only|now|from now on))?[\\s?!.]*$`, "i").test(low) || /বাংলায়|বাংলা ভাষায়|বাংলাতে/.test(msg)) lang = "bn";
  else if (new RegExp(`\\b(?:in|into|using|with)\\s+${EN_NAME}(?:\\s+language)?(?:\\s+(?:please|pls|only|now|from now on))?[\\s?!.]*$`, "i").test(low) || /ইংরেজিতে|ইংলিশে|ইংরেজি ভাষায়/.test(msg)) lang = "en";
  // Banglish language questions: "tumi bangla jano", "apni bangla
  // bolte paren", "bangla bolo" — language intent, not a search.
  if (/\b(tumi|apni|tui)\s+(bangla|bengali)\s+(jano|janen|paro|paren|bolte\s+(paro|paren))\b/.test(low)
    || /\b(bangla|bengali)\s+(bolo|bolun|bolte\s+(paro|paren))\b/.test(low)) lang = "bn";
  const cap = new RegExp(`\\b(?:do|can|could|will|would)\\s+you\\s+(?:speak|write|reply|respond|talk|answer|understand|know|support|use)\\b.*\\b(${BN_NAME}|${EN_NAME})`, "i").exec(low)
    || new RegExp(`\\b(?:speak|reply|respond|talk|answer|write|chat)\\s+(?:to\\s+me\\s+)?(?:in\\s+)?(${BN_NAME}|${EN_NAME})\\b`, "i").exec(low)
    || new RegExp(`^(?:please\\s+)?(${BN_NAME}|${EN_NAME})\\s*(?:please|pls|e|তে)?[?!.]*$`, "i").exec(low);
  if (!lang && cap) lang = new RegExp(BN_NAME, "i").test(cap[1]) ? "bn" : "en";
  if (!lang) return null;
  const question = /^(?:do|can|could|will|would|is|are)\b/i.test(low) || /\?\s*$/.test(low) && /\b(do|can|could)\s+you\b/i.test(low)
    || /\b(tumi|apni|tui)\s+(bangla|bengali)\s+(jano|janen|paro|paren)\b/.test(low);
  // strip the instruction ("in English", "in Bengali", "বাংলায়") and see whether anything real is left
  let stripped = msg.replace(new RegExp(`\\b(?:in|into|using|with)\\s+(?:${BN_NAME}|${EN_NAME})(?:\\s+language)?(?:\\s+(?:please|pls|only|now|from now on))?[\\s?!.]*$`, "ig"), " ")
    .replace(/বাংলায়|বাংলা ভাষায়|বাংলাতে|ইংরেজিতে|ইংলিশে|ইংরেজি ভাষায়/g, " ").replace(/\s+/g, " ").trim();
  const leftover = stripped.replace(new RegExp(`${BN_NAME}|${EN_NAME}`, "ig"), " ").replace(FILLER_AFTER_STRIP, " ").replace(/বলুন|বলো|বলবেন|বলতে পারেন|লিখুন|লেখো|লিখো|উত্তর|দিন|দাও|কথা|করুন|করো|প্লিজ|দয়া করে|আমাকে|আমার/g, " ").replace(/\s+/g, " ").trim();
  const pure = leftover.length < 3;
  return { lang, pure, question, stripped: pure ? msg : stripped };
}
