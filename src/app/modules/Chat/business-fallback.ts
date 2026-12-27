/**
 * Business-type fallback replies (27 Dec 2026 school/no-memory round).
 *
 * One place decides what a client with NO matched memory says, per
 * business type — school (admission/fees/notices/classes/contact the
 * school office), apartment (rent/service charge, maintenance, notices,
 * visitor/gate, manager), agency/webcraft (products/services/packages/
 * pricing — appropriate ONLY there), informative/generic (services/
 * pricing/contact), real-estate (properties/areas/prices/visit).
 *
 * Hard rule: a school/apartment bot NEVER answers with Elite Store /
 * WebCraft products or packages, and a generic/informative/real-estate
 * bot never names Elite/WebCraft offers — those belong to the agency
 * client alone. `isCrossBusinessLeak` is the final hygiene guard for
 * contaminated memory/FAQ/AI replies; the fallback texts below never
 * contain the leaked wording in the first place.
 *
 * Honest no-memory: when a real question matched nothing, say the
 * information is not in memory yet (never invent it), name the topics
 * this assistant can help with, and offer the lead/contact route
 * (school office / manager / team). Greeting/help/about are the same
 * topic list without the no-memory sentence.
 */
import { txt3, type ReplyScript } from "../Language/language";
import type { PresetBusinessType } from "../Presets/preset-lines";

export type FallbackBusinessType = PresetBusinessType;

interface TypeCopy {
  /** "admission, fees, notices or classes" topic list. */
  topicsEn: string; topicsBn: string; topicsBanglish: string;
  /** Who contacts the visitor after a lead. */
  contactEn: string; contactBn: string; contactBanglish: string;
  /** Assistant identity line for about/help. */
  identityEn: string; identityBn: string; identityBanglish: string;
}

const COPY: Record<Exclude<FallbackBusinessType, "ecommerce">, TypeCopy> = {
  school: {
    topicsEn: "admission information, fees, latest notices, classes and how to contact the school office",
    topicsBn: "ভর্তির তথ্য, বেতন ও ফি, সর্বশেষ নোটিশ, ক্লাস এবং স্কুল অফিসে যোগাযোগের উপায়",
    topicsBanglish: "vortir tottho, beton o fee, sorboshesh notice, class ebong school office e jogajoger upay",
    contactEn: "the school office", contactBn: "স্কুল অফিস", contactBanglish: "school office",
    identityEn: "I'm the school's virtual assistant.",
    identityBn: "আমি স্কুলের ভার্চুয়াল অ্যাসিস্ট্যান্ট।",
    identityBanglish: "Ami school er virtual assistant.",
  },
  apartment: {
    topicsEn: "rent and service charge, maintenance requests, latest notices, visitor and gate rules and how to contact the manager",
    topicsBn: "ভাড়া ও সার্ভিস চার্জ, মেরামতের অনুরোধ, সর্বশেষ নোটিশ, অতিথি ও গেটের নিয়ম এবং ম্যানেজারের সাথে যোগাযোগের উপায়",
    topicsBanglish: "bhara o service charge, meramoter onurodh, sorboshesh notice, otithi o gate er niyom ebong manager er sathe jogajoger upay",
    contactEn: "the manager", contactBn: "ম্যানেজার", contactBanglish: "manager",
    identityEn: "I'm this building's virtual assistant.",
    identityBn: "আমি এই ভবনের ভার্চুয়াল অ্যাসিস্ট্যান্ট।",
    identityBanglish: "Ami ei bhoboner virtual assistant.",
  },
  webcraft: {
    topicsEn: "our products, services, packages and pricing, and starting a project",
    topicsBn: "আমাদের পণ্য, সেবা, প্যাকেজ ও মূল্য, এবং প্রজেক্ট শুরু করা",
    topicsBanglish: "amader ponno, seba, package o dam, ebong project shuru kora",
    contactEn: "the team", contactBn: "টিম", contactBanglish: "team",
    identityEn: "I'm this organisation's virtual assistant.",
    identityBn: "আমি এই প্রতিষ্ঠানের ভার্চুয়াল অ্যাসিস্ট্যান্ট।",
    identityBanglish: "Ami ei protishthaner virtual assistant.",
  },
  informative: {
    topicsEn: "our services, pricing and how to contact us",
    topicsBn: "আমাদের সেবা, মূল্য এবং যোগাযোগের উপায়",
    topicsBanglish: "amader seba, dam ebong jogajoger upay",
    contactEn: "the team", contactBn: "টিম", contactBanglish: "team",
    identityEn: "I'm this organisation's virtual assistant.",
    identityBn: "আমি এই প্রতিষ্ঠানের ভার্চুয়াল অ্যাসিস্ট্যান্ট।",
    identityBanglish: "Ami ei protishthaner virtual assistant.",
  },
  generic: {
    topicsEn: "our services, pricing and how to contact us",
    topicsBn: "আমাদের সেবা, মূল্য এবং যোগাযোগের উপায়",
    topicsBanglish: "amader seba, dam ebong jogajoger upay",
    contactEn: "the team", contactBn: "টিম", contactBanglish: "team",
    identityEn: "I'm this organisation's virtual assistant.",
    identityBn: "আমি এই প্রতিষ্ঠানের ভার্চুয়াল অ্যাসিস্ট্যান্ট।",
    identityBanglish: "Ami ei protishthaner virtual assistant.",
  },
  "real-estate": {
    topicsEn: "available properties, areas, property prices and booking a visit",
    topicsBn: "available প্রপার্টি, এলাকা, প্রপার্টির মূল্য এবং ভিজিট বুক করা",
    topicsBanglish: "available property, elaka, propertyr dam ebong visit book kora",
    contactEn: "the team", contactBn: "টিম", contactBanglish: "team",
    identityEn: "I'm this organisation's virtual assistant.",
    identityBn: "আমি এই প্রতিষ্ঠানের ভার্চুয়াল অ্যাসিস্ট্যান্ট।",
    identityBanglish: "Ami ei protishthaner virtual assistant.",
  },
};

const copyFor = (type: FallbackBusinessType | undefined): TypeCopy =>
  COPY[(type && type !== "ecommerce" ? type : "generic") as keyof typeof COPY];

/** Topic the visitor asked about, for a specific honest fallback and
 *  for the lead interest. Null = no recognised topic. */
export function fallbackTopic(type: FallbackBusinessType | undefined, message: string): string | null {
  const m = String(message || "").toLowerCase();
  if (type === "school") {
    if (/admission|admit|enrol|vorti|ভর্তি/.test(m)) return "admission";
    if (/\bfees?\b|tuition|beton|বেতন|ফি/.test(m)) return "fees";
    if (/notice|নোটিশ/.test(m)) return "notices";
    if (/\bclass|routine|timetable|শ্রেণি|ক্লাস|রুটিন/.test(m)) return "classes";
    if (/contact|phone|email|whatsapp|address|office|যোগাযোগ|ফোন|ঠিকানা|অফিস/.test(m)) return "contact";
    return null;
  }
  if (type === "apartment") {
    if (/rent|service charge|due|bhara|ভাড়া|সার্ভিস চার্জ|বকেয়া/.test(m)) return "rent and service charge";
    if (/maintenance|repair|meramot|মেরামত/.test(m)) return "maintenance";
    if (/notice|নোটিশ/.test(m)) return "notices";
    if (/visitor|guest|gate|অতিথি|গেট/.test(m)) return "visitor and gate rules";
    if (/manager|contact|phone|ম্যানেজার|যোগাযোগ/.test(m)) return "contact";
    return null;
  }
  if (type === "real-estate") {
    if (/visit|book|ভিজিট/.test(m)) return "booking a visit";
    if (/price|cost|dam|মূল্য|দাম/.test(m)) return "property prices";
    if (/area|location|এলাকা/.test(m)) return "areas";
    if (/propert|flat|plot|প্রপার্টি|ফ্ল্যাট/.test(m)) return "properties";
    return null;
  }
  return null;
}

/** The visitor asked a shop/agency question of a non-agency bot
 *  ("show me products", "package pricing") — redirect to this
 *  business's own topics instead of answering with somebody else's
 *  catalogue. Agency (webcraft) and ecommerce never redirect. */
export function isCrossBusinessAsk(type: FallbackBusinessType | undefined, message: string): boolean {
  if (!type || type === "webcraft" || type === "ecommerce") return false;
  const m = String(message || "");
  if (/\belite\b|\bwebcraft\b/i.test(m)) return true;
  if (type === "school" || type === "apartment")
    return /\b(products?|packages?|catalogue|catalog|shop|store|cart|checkout|flash sale|coupon|order tracking|track (my|the) order)\b|পণ্য|প্যাকেজ|ক্যাটালগ|কার্ট|কুপন/i.test(m);
  return false;
}

/** A composed/remembered reply that leaks another business's offers
 *  into this client. School/apartment: any products/packages dump or
 *  Elite/WebCraft offer. Generic/informative/real-estate: Elite/
 *  WebCraft named offers (their own services/packages are fine).
 *  Agency/ecommerce: never a leak. */
export function isCrossBusinessLeak(type: FallbackBusinessType | undefined, reply: string): boolean {
  if (!type || type === "webcraft" || type === "ecommerce") return false;
  const r = String(reply || "");
  const namedOffer = /\b(elite( store)?|webcraft)\b/i.test(r)
    && /\b(products?|packages?|pricing|price|software|store|shop)\b|পণ্য|প্যাকেজ|মূল্য|দাম|৳/i.test(r);
  if (namedOffer) return true;
  if (type === "school" || type === "apartment")
    return /\b(our|the) (products?|packages?)\b|\bproducts?, services, packages\b|\bpackage pricing\b|\bshow (me |all )?products\b|আমাদের পণ্য|প্যাকেজের দাম/i.test(r);
  return false;
}

const leadLine = (c: TypeCopy, script: ReplyScript, leadCaptureEnabled: boolean): string =>
  leadCaptureEnabled
    ? txt3(script,
      ` Or leave your name and phone number (or email) here and ${c.contactEn} will contact you.`,
      ` অথবা আপনার নাম ও ফোন নম্বর (অথবা ইমেইল) এখানে দিন, ${c.contactBn} যোগাযোগ করবে।`,
      ` Othoba apnar naam o phone number (othoba email) ekhane din, ${c.contactBanglish} jogajog korbe.`)
    : txt3(script,
      ` Please contact ${c.contactEn} directly for this.`,
      ` এ বিষয়ে সরাসরি ${c.contactBn}-এর সাথে যোগাযোগ করুন।`,
      ` E bishoye sorasori ${c.contactBanglish} er sathe jogajog korun.`);

/** Honest no-memory reply for a real question nothing matched. */
export function noMemoryReply(opts: {
  businessType?: FallbackBusinessType; script: ReplyScript; message: string;
  leadCaptureEnabled?: boolean; entityName?: string;
}): string {
  const { script } = opts;
  const c = copyFor(opts.businessType);
  const lead = leadLine(c, script, opts.leadCaptureEnabled !== false);
  if (isCrossBusinessAsk(opts.businessType, opts.message)) {
    return txt3(script,
      `${c.identityEn} I can help with ${c.topicsEn}. What would you like to know?${lead}`,
      `${c.identityBn} আমি ${c.topicsBn} সম্পর্কে সাহায্য করতে পারি। কী জানতে চান?${lead}`,
      `${c.identityBanglish} Ami ${c.topicsBanglish} somporke sahajjo korte pari. Ki jante chan?${lead}`);
  }
  const topic = fallbackTopic(opts.businessType, opts.message);
  const aboutEn = topic ? ` about ${topic}` : opts.entityName && opts.businessType === "webcraft" ? ` about ${opts.entityName}` : "";
  const aboutBn = topic ? ` (${topic} সম্পর্কে)` : "";
  return txt3(script,
    `I don't have that information${aboutEn} in my memory yet, so I won't guess. I can help with ${c.topicsEn} — ask me about one of those.${lead}`,
    `এই তথ্যটি${aboutBn} এখনো আমার মেমোরিতে নেই, তাই অনুমান করে বলব না। আমি ${c.topicsBn} সম্পর্কে সাহায্য করতে পারি — এর কোনোটি সম্পর্কে জিজ্ঞেস করুন।${lead}`,
    `Ei totthoti${topic ? ` (${topic} somporke)` : ""} ekhono amar memory te nei, tai onuman kore bolbo na. Ami ${c.topicsBanglish} somporke sahajjo korte pari — er konoti somporke jigges korun.${lead}`);
}

/** Greeting: one short line, this business's topics only. */
export function greetingReply(type: FallbackBusinessType | undefined, script: ReplyScript): string {
  const c = copyFor(type);
  return txt3(script,
    `Hello! Ask me about ${c.topicsEn} — what would you like to know?`,
    `হ্যালো! ${c.topicsBn} সম্পর্কে জিজ্ঞেস করুন — কী জানতে চান?`,
    `Hello! ${c.topicsBanglish} somporke jigges korun — ki jante chan?`);
}

/** Help / menu / about: identity + topics + lead/contact route. */
export function helpReply(opts: {
  businessType?: FallbackBusinessType; script: ReplyScript; leadCaptureEnabled?: boolean;
}): string {
  const c = copyFor(opts.businessType);
  const lead = leadLine(c, opts.script, opts.leadCaptureEnabled !== false);
  return txt3(opts.script,
    `${c.identityEn} I can help with ${c.topicsEn}. What would you like to know?${lead}`,
    `${c.identityBn} আমি ${c.topicsBn} সম্পর্কে সাহায্য করতে পারি। কী জানতে চান?${lead}`,
    `${c.identityBanglish} Ami ${c.topicsBanglish} somporke sahajjo korte pari. Ki jante chan?${lead}`);
}

/** Who will contact the visitor (lead confirmations). */
export function contactParty(type: FallbackBusinessType | undefined, script: ReplyScript): string {
  const c = copyFor(type);
  return txt3(script, c.contactEn, c.contactBn, c.contactBanglish);
}

/** Facts block for AI greeting/about composition — this business only,
 *  never another business's catalogue. */
export function identityFacts(type: FallbackBusinessType | undefined): string {
  const c = copyFor(type);
  const never = type === "school"
    ? "This is a SCHOOL. Never mention products, packages, pricing plans, a shop catalogue, cart, stock, delivery, order tracking, Elite Store or WebCraft offers."
    : type === "apartment"
      ? "This is an APARTMENT/building assistant. Never mention products, packages, pricing plans, a shop catalogue, cart, stock, delivery, order tracking, Elite Store or WebCraft offers. Never reveal another resident's personal dues or data."
      : type === "webcraft"
        ? "This is a software/agency business. Never mention a shop catalogue, cart, stock, delivery or order tracking."
        : "This is not a shop. Never mention a shop catalogue, cart, stock, delivery, order tracking, Elite Store or WebCraft offers.";
  return `${c.identityEn} You can help with ${c.topicsEn}. ${never} Answer in ONE or TWO short sentences, no capability dump, and use ONLY facts given to you — if a fact is not given, say it is not in your memory yet and offer ${c.contactEn}.`;
}
