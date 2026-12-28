/**
 * V4.8 — contextual suggestion chips (replaces the fixed six "quick replies").
 *
 * The customer asked for FEWER quick replies, and for every button to be
 * functional and aligned with what is being discussed. So: at most THREE
 * suggestions, chosen from the state of THIS reply (what was just shown, which
 * flow is waiting for an answer), and every label is a sentence the bot
 * already handles with a concrete answer — tests/v48-quality.mjs sends each
 * label through detectIntent and fails if one would land in the unknown /
 * product-search-of-a-label path. Messenger quick replies use the same list.
 */
import { Lang, txt } from "../Language/language";
export interface SuggestInput {
  lang: Lang; intent: string;
  /** product cards attached to this reply */ productCount: number; firstProductOutOfStock?: boolean;
  /** something is waiting for the customer's answer */ pending?: "buy" | "tracking" | "order_tracking" | "lead" | "gift" | "return";
  shoppingEnabled?: boolean; leadAsked?: boolean; hadNoResults?: boolean; shopUnavailable?: boolean; loggedIn?: boolean;
  /** Correction round: agency/informative/mirror (non-shop) clients get
   *  project quick messages, never the generic e-commerce list. */
  nonShop?: boolean; businessType?: string; script?: "en" | "bn" | "banglish";
  /** topic just answered (admission/fees/notices/classes/contact…) —
   *  contextual pills hide it and lead with the primary next action */
  topic?: string | null;
}
const L = (lang: Lang, en: string, bn: string) => txt(lang, en, bn);
export function suggestionsFor(c: SuggestInput): string[] {
  const { lang } = c; const out: string[] = [];
  const push = (en: string, bn: string) => { const v = L(lang, en, bn); if (!out.includes(v)) out.push(v); };
  // Waiting for an answer → offer the answers themselves (each is consumed by the pending step).
  if (c.nonShop) {
    if (c.pending) return out;
    const t3 = (en: string, bn: string, roman: string) =>
      c.script === "banglish" ? roman : L(lang, en, bn);
    const push3 = (en: string, bn: string, roman: string) => {
      const v = t3(en, bn, roman); if (!out.includes(v)) out.push(v);
    };
    if (c.businessType === "school") {
      if (["greeting","menu","about","smalltalk","lead_capture"].includes(c.intent)) return out;
      // Contextual next steps: primary action first, topic just
      // answered hidden (no irrelevant repeat pill).
      const sets: Record<string, [string,string,string][]> = {
        admission: [["Contact the school office","অফিসে কথা বলুন","Office e kotha bolun"],["Fees","বেতন ও ফি","Beton o fee"],["Latest notices","সর্বশেষ নোটিশ","Sorboshesh notice"]],
        fees: [["Admission information","ভর্তির তথ্য","Vortir tottho"],["Contact the school office","অফিসে কথা বলুন","Office e kotha bolun"],["Latest notices","সর্বশেষ নোটিশ","Sorboshesh notice"]],
        notices: [["Admission information","ভর্তির তথ্য","Vortir tottho"],["Fees","বেতন ও ফি","Beton o fee"],["Contact the school office","অফিসে কথা বলুন","Office e kotha bolun"]],
        classes: [["Admission information","ভর্তির তথ্য","Vortir tottho"],["Fees","বেতন ও ফি","Beton o fee"],["Latest notices","সর্বশেষ নোটিশ","Sorboshesh notice"]],
        contact: [["Admission information","ভর্তির তথ্য","Vortir tottho"],["Fees","বেতন ও ফি","Beton o fee"],["Latest notices","সর্বশেষ নোটিশ","Sorboshesh notice"]],
      };
      const set = (c.topic && sets[c.topic]) || sets.contact;
      for (const [en,bn,ro] of set) push3(en,bn,ro);
      return out.slice(0, 3);
    }
    if (c.businessType === "apartment") {
      if (["greeting","menu","about","smalltalk","human"].includes(c.intent)) return out;
      push3("Rent & service charge", "ভাড়া ও সার্ভিস চার্জ", "Bhara o service charge");
      push3("Latest notice", "সর্বশেষ নোটিশ", "Sorboshesh notice");
      push3("Contact the manager", "ম্যানেজারের সাথে যোগাযোগ", "Manager er sathe jogajog");
      return out.slice(0, 3);
    }
    if (c.businessType === "real-estate") {
      if (["greeting","menu","about","smalltalk","human"].includes(c.intent)) return out;
      push3("Show me properties", "প্রপার্টি দেখান", "Property dekhan");
      push3("Property prices", "প্রপার্টির মূল্য", "Propertyr dam");
      push3("Book a visit", "ভিজিট বুক করুন", "Visit book korun");
      return out.slice(0, 3);
    }
    if (c.businessType && c.businessType !== "webcraft") {
      // informative / generic: own services + contact, never the
      // agency product/package chips.
      if (["greeting","menu","about","smalltalk","human"].includes(c.intent)) return out;
      push3("What services do you offer?", "কী কী সেবা দেন?", "Ki ki seba den?");
      push3("Pricing", "মূল্য জানতে চাই", "Dam jante chai");
      push3("How can I contact you?", "যোগাযোগের উপায়", "Jogajoger upay");
      return out.slice(0, 3);
    }
    switch (c.intent) {
      case "greeting": case "menu": case "about": case "smalltalk": case "human":
        return out; // preset lines (settings, project-wise) are the start list
      case "product_details": case "browse": case "product_search": case "recommend":
        push3("Package pricing", "প্যাকেজের দাম", "Package er dam");
        push3("Show all products", "সব প্রোডাক্ট দেখুন", "Sob product dekhun");
        push3("Talk to support", "সাপোর্টে কথা বলুন", "Support e kotha bolun");
        return out.slice(0, 3);
      default:
        push3("Show all products", "সব প্রোডাক্ট দেখুন", "Sob product dekhun");
        push3("Package pricing", "প্যাকেজের দাম", "Package er dam");
        push3("Talk to support", "সাপোর্টে কথা বলুন", "Support e kotha bolun");
        return out.slice(0, 3);
    }
  }
  if (c.pending === "buy") { push("Inside the city", "শহরের ভিতরে"); push("Outside the city", "শহরের বাইরে"); return out; }
  if (c.pending === "tracking" || c.pending === "order_tracking" || c.pending === "gift" || c.pending === "return" || c.pending === "lead") return out; // free-text answer expected — no chips
  if (c.shopUnavailable) { push("Talk to support", "সাপোর্টে কথা বলুন"); push("Show me products", "পণ্য দেখান"); return out; }
  if (c.hadNoResults) { push("Show me products", "পণ্য দেখান"); push("Talk to support", "সাপোর্টে কথা বলুন"); return out; }
  switch (c.intent) {
    case "product_search": case "browse": case "recommend": case "usefulness": case "reviews": case "product_details": case "buy": case "add_to_cart": case "solution":
      if (c.productCount > 0) {
        if (c.firstProductOutOfStock) push("Notify me when it's back in stock", "স্টকে এলে জানান");
        else { if (c.intent !== "product_details") push("Tell me about this product", "এই পণ্যটি সম্পর্কে বলুন"); else push("Reviews of this product", "এই পণ্যের রিভিউ কেমন?"); }
        if (!c.firstProductOutOfStock) push(c.shoppingEnabled ? "I want to buy this" : "What is the delivery charge?", c.shoppingEnabled ? "আমি এটা কিনতে চাই" : "ডেলিভারি চার্জ কত?");
        push("Any offers running?", "কোন অফার চলছে?");
      } else { push("Show me products", "পণ্য দেখান"); push("Any offers running?", "কোন অফার চলছে?"); }
      return out.slice(0, 3);
    case "shipping": case "cart_help": push("Show me products", "পণ্য দেখান"); push("Any offers running?", "কোন অফার চলছে?"); push("Track my order", "অর্ডার ট্র্যাক করুন"); return out.slice(0, 3);
    case "offers": case "coupons": case "flash_sale": push("Show me products", "পণ্য দেখান"); push("What is the delivery charge?", "ডেলিভারি চার্জ কত?"); return out;
    case "tracking": case "order_tracking": case "reorder": push("Show me products", "পণ্য দেখান"); push("Talk to support", "সাপোর্টে কথা বলুন"); return out;
    case "human": return out;                       // the contact details ARE the answer
    case "return_policy": push("I want to return an item", "আমি পণ্য ফেরত দিতে চাই"); push("Talk to support", "সাপোর্টে কথা বলুন"); return out;
    case "smalltalk": return out;
    case "greeting": case "menu": case "about": return [];  // the tap-to-shop menu is the starting point
    default: push("Show me products", "পণ্য দেখান"); push("Delivery charges", "ডেলিভারি চার্জ কত?"); push("Talk to support", "সাপোর্টে কথা বলুন"); return out.slice(0, 3);
  }
}
