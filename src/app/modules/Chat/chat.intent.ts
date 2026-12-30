export type Intent = "tracking" | "order_tracking" | "shipping" | "return_policy" | "return_request" | "reorder" | "stock_alert" | "usefulness" | "offers" | "coupons" | "flash_sale" | "recommend" | "cart_help" | "product_search" | "human" | "greeting" | "unknown"
  // V4
  | "reviews" | "gift" | "add_to_cart" | "menu"
  // V4.4: catalogue browsing + smalltalk/about — these used to fall into the
  // product_search catch-all, so "Show me products" was searched as a
  // literal product name and answered with the not-found template (+ an
  // inappropriate lead-capture pitch).
  | "browse" | "about"
  // V4.6: "tell me about / details of <product>" (or "…of this product",
  // resolved from the session's shown products) — a product-detail answer
  // (description + price/variants/stock + rating), distinct from the
  // usefulness intent ("what is it good for").
  | "product_details"
  // V4.7: "i want to buy this / it / <product>" — a purchase request
  // resolved against the session's product context. Before V4.7 "buy it"
  // only worked by accident (the AI improvised via the unknown branch)
  // while "buy this" was searched as a product name, because the word
  // "this" survived the search filler stripper.
  | "buy"
  // V4.8: thanks / goodbye / praise — a courteous one-liner, never a product search.
  | "smalltalk"
  // V5.3: "write me in Bengali" / "reply in English" — an instruction about HOW to answer, never a product search.
  | "language"
  // V4.9: the customer describes a PROBLEM / need / goal and asks whether
  // the shop has a solution ("I have low testosterone — do you have any
  // solution?", "আমার চুল পড়ার সমস্যা"). Not a product name: the solution
  // flow searches the WHOLE catalogue's evidence (descriptions, tags,
  // attributes, categories) and lets the AI match. Before V4.9 these were
  // keyword-searched as a whole sentence, or fell to the AI with only six
  // name/price lines — the match was pure luck.
  | "solution"
  // V5.2: "see more" / "show more" / "আরো দেখান" — page through the
  // listing the bot just showed (listings are capped at 5 cards now).
  // Must win over the recommend rule below, whose regex contains "আরো",
  // and over the product-search catch-all ("see more" is not a product).
  | "see_more";
export interface IntentResult { intent: Intent; trackingNumber?: string; orderNumber?: string; query: string; /** V4: the customer opened with an exchange request. */ exchange?: boolean; }
const ORDER_RE = /\b(?:ORD[-_ ]?)?[A-Z]{2,}[-_ ]?\d{3,}\b|\bORD[-_ ]?\d+\b|\b\d{6,}\b/i;
export function extractOrderNumber(msg: string): string | undefined {
  const labelled = msg.match(/order\s*(?:no\.?|number|id)?\s*[:#]?\s*([A-Za-z0-9-_]+)/i);
  if (labelled && /\d/.test(labelled[1])) return labelled[1];
  return msg.match(ORDER_RE)?.[0];
}
/**
 * V4.8: greeting prefix. V4.7 used `\b` after Bengali greetings, but `\b` only sees ASCII word characters, so
 * "হ্যালো" / "আসসালামু আলাইকুম" NEVER matched and were searched as products ("we don't carry হ্যালো"); and any
 * message starting "hi"/"hey" was a greeting even when it carried a request ("hi, where is my order?").
 * Now: a Unicode-aware lookahead, "hi-fi"-style words excluded, and a greeting WITH a request routes on the request.
 */
const GREETING_PREFIX = /^(?:good (?:morning|afternoon|evening)|hello|hiii*|hi|hey+|salam|assalamu ?alaikum|assalamualaikum|as-?salamu ?alaykum|আসসালামু আলাইকুম|আসসালামু|আস্সালামু আলাইকুম|হ্যালো|হ্যলো|হাই|নমস্কার)(?![\p{L}\p{N}-])/iu;
const GREETING_REST_IS_CHITCHAT = /^(?:there|team|sir|madam|maam|bhai|apu|everyone|all|how are you|how r u|kemon acho|কেমন আছেন|কেমন আছো|are you there|anyone there)?[\s,.!?।]*$/iu;
/**
 * Identity intent — the visitor asks about the ASSISTANT itself
 * ("tell about yourself", "who are you", "তোমার সম্পর্কে বলো",
 * "tomar somporke bolo"). This is answered with the identity line
 * only, deterministically: it must never reach the mirror/product
 * pipeline, where core-word matching turned it into a product dump.
 * Deliberately NOT matched: "tell me about your shop/company/
 * product" (about the business — mirror/about owns those).
 */
export function isIdentityMessage(raw: string): boolean {
  const t = String(raw || "").trim().toLowerCase().replace(/[?!.।]+$/g, "").trim();
  if (!t) return false;
  if (/^(?:please\s+)?(?:tell|say|talk|speak)\s+(?:me\s+|us\s+)?(?:something\s+|more\s+|a little\s+)?about\s+(?:yourself|you)$/.test(t)) return true;
  if (/^(?:introduce yourself|about yourself|about you|who are you|what are you|who is this|what is your name|what'?s your name|your name)$/.test(t)) return true;
  if (/^are you (?:a |an )?(?:chat ?bot|bot|robot|ai|human|real|person)$/.test(t)) return true;
  if (/^(?:tumi|apni) ke$/.test(t)) return true;
  if (/^(?:tomar|apnar|nijer) somporke (?:bolo|bolen|bolun|janau|janao)$/.test(t)) return true;
  if (/^(?:nijer|tomar|apnar) porichoy (?:dao|din|den)$/.test(t)) return true;
  if (/^(?:তুমি|আপনি) কে$/.test(t)) return true;
  if (/^(?:তোমার|আপনার|নিজের) সম্পর্কে (?:বলো|বলুন|বলেন|জানাও|জানান)$/.test(t)) return true;
  if (/^(?:নিজের|তোমার|আপনার) পরিচয় (?:দাও|দিন)$/.test(t)) return true;
  return false;
}
export function detectIntent(raw: string): IntentResult {
  const msg = raw.trim(); const low = msg.toLowerCase();
  const gm = msg.match(GREETING_PREFIX);
  if (gm) {
    const rest = msg.slice(gm[0].length).replace(/^[\s,.!:;–—-]+/, "").trim();
    if (GREETING_REST_IS_CHITCHAT.test(rest)) return { intent: "greeting", query: msg };
    if (rest.length > 2) { const r = detectIntent(rest); return { ...r, query: msg }; }
  }
  if (isSmalltalkMessage(low)) return { intent: "smalltalk", query: msg };
  // Identity before everything else: "tell about yourself" is about
  // the assistant, never a product/company lookup.
  if (isIdentityMessage(msg)) return { intent: "about", query: msg };
  // V5.2: "see more" — checked EARLY: the recommend rule's regex contains
  // "আরো" and the search catch-all would happily search for "see more"
  // as a product name. The service serves the next page of the current
  // listing (or answers gracefully when there is none).
  if (isSeeMoreMessage(low)) return { intent: "see_more", query: msg };
  // V4.5: chip labels may carry a leading symbol ("☰ মেনু", "☰ Menu") —
  // strip leading non-letter/digit characters for exact-label matching.
  const bare = low.replace(/^[^\p{L}\p{N}]+/u, "").trim();
  const track = msg.match(/\b[A-Z]{2,}[0-9]{5,}\b|\b[0-9]{8,}\b/i);
  // V2 verified order tracking (checked before generic shipment tracking,
  // but only when the user talks about an *order*, not a parcel).
  // V4.8: an order STATUS ask — "track / status / where is my order". V4.7 also fired on bare "where", so
  // "where can I order shoes" / "how do I order" asked a shopper for verification + an order number.
  if (/\borders?\b/.test(low) && (/\b(track|tracking|status)\b|\bwhere (is|are|'?s)\b|\bcheck (my |the )?order|\border (update|progress)\b|ট্র্যাক|অবস্থা/.test(low))) return { intent: "order_tracking", orderNumber: extractOrderNumber(msg), query: msg };
  // V4.5: Bangla order tracking ("অর্ডার ট্র্যাক করুন" — the widget's own chip).
  if (/অর্ডার/.test(low) && /(ট্র্যাক|অবস্থা|কোথায়)/.test(low)) return { intent: "order_tracking", orderNumber: extractOrderNumber(msg), query: msg };
  if (/track|tracking|parcel|delivery status|ট্র্যাক|পার্সেল/.test(low) && track) return { intent: "tracking", trackingNumber: track[0], query: msg };
  // V4.5: a shipment-tracking REQUEST with no number yet ("Track my
  // shipment", "track my parcel", "আমার পার্সেল ট্র্যাক করুন") is still the
  // tracking intent — the service asks for the number and consumes the
  // reply. Before V4.5 these fell into the product-search catch-all and got
  // the not-found template + a lead pitch.
  if (isShipmentTrackingRequest(low)) return { intent: "tracking", query: msg };
  // V4.6: HUMAN / CONTACT — expanded hard. Before V4.6 the rule only knew
  // "human|agent|support|talk to someone", so the user's exact live phrase
  // "i want to talk to person" fell into product search + a lead pitch.
  // Any request to reach a person / the shop itself is this intent, and it
  // must win over product search (it sits near the top on purpose).
  if (isHumanRequest(low)) return { intent: "human", query: msg };
  // V4 EXCHANGE (verified flow, exchange preset) — a request to swap, not a
  // policy question ("tell me about refunds and exchanges" stays policy).
  if (/exchange (this|that|my|the|it)\b|want to exchange|exchange for (a|another|different)|swap (this|my|the size)|change the size|এক্সচেঞ্জ করতে|বদলে নিতে|বদলাতে চাই/.test(low)) return { intent: "return_request", query: msg, exchange: true };
  // V3 return-request CREATION (guided, verified flow) — before the policy intent.
  if (/create.*return|start.*return|return request|return (this|that|an?|my) (item|product|order)|want to return|i need to return|return করতে|ফেরত দিতে|রিটার্ন করতে/.test(low)) return { intent: "return_request", query: msg };
  // V4 shopping / gift / reviews / menu — before the generic cart + search rules.
  if (/add\b.{0,60}\bto (my )?cart\b|কার্টে যোগ|কার্টে দিন/.test(low)) return { intent: "add_to_cart", query: msg };
  // V4.7 BUY: "i want to buy this", "buy it", "কিনতে চাই" — a purchase
  // request, resolved against the session's product context in the
  // service. Runs before gift/reviews/search; "buy it again" stays the
  // reorder rule's (guarded inside parseBuyTarget via the again-check).
  if (parseBuyTarget(msg)) return { intent: "buy", query: msg };
  if (/gift|উপহার/.test(low)) return { intent: "gift", query: msg };
  if (/\breviews?\b|\bratings?\b|রিভিউ|রেটিং|(customers|buyers) (say|think|opinion)|how is the quality|quality of|কেমন হবে/.test(low)) return { intent: "reviews", query: msg };
  if (/^(menu|মেনু|options|start|get started|help|help me|সাহায্য|সাহায্য করুন)$/.test(bare.replace(/[?!.।]+$/g, "").trim())) return { intent: "menu", query: msg };
  // Capability questions are about the assistant (identity/help),
  // not the tap-menu — smoke V4.5 expects "about" here.
  if (/^(what|how) can you (do|help( me)?( with)?)|^how can you help|^what do you do|কীভাবে সাহায্য করতে পারেন|কি সাহায্য করতে পারেন/.test(low.trim())) return { intent: "about", query: msg };
  if (/reorder|re-order|order (it |this |that )?again|buy (it |this |that )?again|আবার অর্ডার/.test(low)) return { intent: "reorder", query: msg };
  if (/back in stock|notify me|let me know when|stock alert|স্টকে এলে|জানিয়ে দি/.test(low)) return { intent: "stock_alert", query: msg };
  if (/return|refund|exchange|ফেরত|রিটার্ন/.test(low)) return { intent: "return_policy", query: msg };
  // V4.8: word-boundaried — "printer cartridge", "carton", "cartoon" are products, not cart help.
  if (/\b(carts?|checkout|check out|basket)\b|কার্ট|চেকআউট/.test(low)) return { intent: "cart_help", query: msg };
  // V4.5: explicit services/features capability questions are about the
  // ASSISTANT, not deals — check before the generic /offer/ rule below
  // would turn "what services do you offer" into a flash-sale reply.
  if (/what (services?|features?) (do you|can you|are|you)/.test(low) || /^(what|which) (services?|features?)\b/.test(low.trim())) return { intent: "about", query: msg };
  // V4.9 PROBLEM / SOLUTION — before recommend/search: a problem
  // statement or a solution ask is neither. Commerce problems ("problem
  // with my order") are excluded inside parseProblem and never land here.
  if (parseProblem(msg)) return { intent: "solution", query: msg };
  if (/recommend|suggest|similar|related|like this|আরো|অনুরূপ|সাজেস্ট/.test(low)) return { intent: "recommend", query: msg };
  if (/flash sale|flashsale|ফ্ল্যাশ/.test(low)) return { intent: "flash_sale", query: msg };
  if (/coupon|promo code|voucher|কুপন/.test(low)) return { intent: "coupons", query: msg };
  if (/offer|discount|waiver|waver|ছাড়|অফার|কম দাম|দাম কম/.test(low)) return { intent: "offers", query: msg };
  // V4.6: product INFO requests (usefulness / details) run BEFORE the
  // shipping rule. Two live bugs forced this: (1) "tell me usefullness of
  // this product" / "tell me about this product" were searched as literal
  // product names; (2) "tell me details of this product" matched the
  // SHIPPING intent because the old shipping regex contained the bare
  // substring "eta" — and "d-eta-ils" contains it. Short keywords in the
  // intent regexes are now word-boundaried (see the shipping rule below).
  // V5.3: questions about the ASSISTANT / the shop ("tell me about you") run BEFORE the product-info rule, which
  // read them as "details of the product 'you'" — the shop's fuzzy search then matched some random product, a card was
  // attached, and the next "this product" resolved to it.
  if (/\b(?:tell|talk|speak|say)\s+(?:me|us)?\s*(?:something |more |a little )?about\s+(?:you|yourself|your\s+(?:shop|store|company|business|team|services?)|this\s+(?:shop|store|company|business|chat|bot|assistant))\b/.test(low) || /^(?:introduce yourself|who (?:made|built|created) you|what(?:'s| is) your name|about you|about us)\b/.test(low.trim())) return { intent: "about", query: msg };
  const info = parseProductInfo(msg);
  if (info) return { intent: info.kind === "usefulness" ? "usefulness" : "product_details", query: msg };
  // V4.6: \beta\b — word boundaries, never the bare substring (see above).
  if (/shipping|delivery charge|delivery cost|delivery fee|how long.*deliver|\beta\b|শিপিং|ডেলিভারি/.test(low) || /delivery charge koto|shipping koto/.test(low)) return { intent: "shipping", query: msg };
  if (/what is .* good for|usefulness|uses of|benefits of|why (use|buy)|good for|কী কাজে|উপকার/.test(low)) return { intent: "usefulness", query: msg };
  // V4.4 BROWSE: the customer wants the catalogue itself, not one named
  // product ("Show me products", "what do you sell", "পণ্য দেখান"). Must run
  // before the product_search catch-all below.
  if (isBrowseMessage(low)) return { intent: "browse", query: msg };
  // V4.4 ABOUT / smalltalk: questions about the assistant itself ("are you
  // a chat bot", "what do you serve", "who are you"). Also before the
  // catch-all — these are conversations, not product names.
  if (isAboutMessage(low)) return { intent: "about", query: msg };
  // V4.5: the product-search catch-all is now GATED on plausibility. Before
  // V4.5 the `msg.length > 2` fallback swallowed every leftover message
  // ("what else you can do") into a literal product search. Now only a
  // plausible product request searches; everything else is "unknown" and
  // the service answers it conversationally (AI when configured).
  // V4.8: "how much is <product>" / "price of <product>" / "<product> এর দাম কত" is a PRODUCT lookup. V4.7 sent
  // the "how much …" form to the AI with only 6 catalogue lines, so it could not quote any other product's price.
  if (isPriceQuestion(low) && extractSearchTerms(msg)) return { intent: "product_search", query: msg };
  if (plausibleProductQuery(msg)) return { intent: "product_search", query: msg };
  return { intent: "unknown", query: msg };
}
/**
 * V4.5: is this a request to track a SHIPMENT/parcel (as opposed to an
 * order), with or without the number? EN + BN, incl. the widget's own chip
 * labels ("Track my shipment", "Track my parcel", "আমার পার্সেল ট্র্যাক
 * করুন"). Order mentions are handled by the order_tracking rule above.
 */
export function isShipmentTrackingRequest(low: string): boolean {
  const t = low.trim().replace(/[?!.।]+$/g, "").trim();
  if (/\btrack(ing)?\b[^.]*\b(shipment|parcel|package|delivery)\b/.test(t)) return true;
  if (/^(track|tracking)\s+(my|the|a)\b/.test(t) && t.length < 40) return true;
  if (/^(track|tracking)$/.test(t)) return true;
  if (/(পার্সেল|শিপমেন্ট|প্যাকেজ)/.test(t) && /(ট্র্যাক|ট্র্যাকিং|কোথায়|অবস্থা)/.test(t)) return true;
  if (/^আমার পার্সেল/.test(t)) return true;
  return false;
}
/**
 * V4.6: does the customer want a HUMAN / the shop's contact channels?
 * EN + BN, incl. "i want to talk to person" (the user's exact live phrase
 * that V4.5 searched as a product). Deliberately broad — a false positive
 * here costs a contact-details reply; a false negative costs a nonsense
 * product search + lead pitch.
 */
export function isHumanRequest(low: string): boolean {
  const t = low.trim().replace(/[?!.।]+$/g, "").trim();
  // V4.8: "support" only counts as a request for the shop's support team — NOT as a product word
  // ("ankle support", "back support belt", "laptop support stand" used to open the contact reply).
  if (/\b(human|agent|representative|operator)\b/.test(t)) return true;
  if (/^(please )?(customer |live |tech(nical)? )?support( please| team| desk)?$/.test(t)) return true;
  if (/\b(customer|live|tech|technical|contact|call|need|want|get|reach|email|ask|chat with|talk to|speak to|speak with|connect me to|put me through to)\s+(the |your |a |an )?support\b/.test(t) || /\bsupport (team|staff|desk|agent|number|email|phone|line|chat|contact|hours)\b/.test(t)) return true;
  if (/real (person|human|man)/.test(t)) return true;
  if (/\b(talk|speak|chat|connect|put me through)\b[^.]*\b(to|with)\b[^.]*\b(person|human|agent|someone|support|representative|operator|person|মানুষ)/.test(t)) return true;
  if (/\btalk to (a |the )?(person|human|someone)\b/.test(t)) return true;
  if (/\bwant to (talk|speak|chat|contact)\b/.test(t) && /\b(person|human|someone|you|support|shop)\b/.test(t)) return true;
  if (/\b(customer care|customer service|helpline|hotline)\b/.test(t)) return true;
  if (/\bcall (you|the shop|support)\b/.test(t)) return true;
  if (/\bcontact (you|the shop|support|us)\b/.test(t)) return true;
  if (/সাপোর্ট|মানুষের|কাস্টমার (কেয়ার|সার্ভিস)|যোগাযোগ/.test(t)) return true;
  return false;
}
/** V4.6: contextual product references — "this product", "it", "এটা"… */
export const CONTEXT_REF = /\b(this|that|it|this one|that one|the product|this product|that product|the item|this item)\b|এটা|এটি|এইটা|এই পণ্যটা|ওটা/i;
const USEFULNESS_CUE = /usefu[l]+ness|what is\b[^?]*\bgood for|what (is|does) it (used )?for|uses of|benefits of|why (use|buy)|good for|used for|use cases?|কী কাজে|উপকার/i;
/**
 * V4.7 DETAILS_CUE — word-order independent. V4.6 required "tell me
 * about/details" or "details of/about", so the user's exact live phrase
 * "tell me this product details" matched NOTHING and was searched as a
 * product name ("tell me this  details"). Now: a details/info noun
 * (details, info, information, description, about) COMBINED with a
 * request frame (tell/show/give/describe/explain, "of/about", a product
 * reference, or the phrase standing alone) is a details request.
 */
const DETAILS_NOUN = /\b(details?|info|information|description|about)\b/i;
const DETAILS_FRAME = /\b(tell|show|give|describe|explain|need|want|know)\b|\bof\b|\babout\b|product|item|this|that|জানতে|বিস্তারিত|সম্পর্কে/i;
export function isDetailsRequest(msg: string): boolean {
  const low = msg.toLowerCase();
  if (/\b(tell|say|give) (me )?more\b|\bmore about (this|it|that)\b|আরো (বলুন|জানতে)|বিস্তারিত বলুন/.test(low)) return true;
  if (/জানতে চাই|সম্পর্কে বলুন|বিস্তারিত/.test(low)) return true;
  if (/what is this( product)?\b|what'?s this\b/.test(low)) return true;
  if (!DETAILS_NOUN.test(low)) return false;
  if (/^(details?|info|information)\b/.test(low.trim())) return true;
  // "<product> details" — the noun standing at the END is a request too.
  if (/\b(details?|info|information|description)\s*[?.!]*$/.test(low.trim())) return true;
  return DETAILS_FRAME.test(low);
}
export interface ProductInfoTarget { kind: "usefulness" | "details"; /** product name to look up; null when the message points at the session context instead. */ name: string | null; contextRef: boolean }
/**
 * Cue/filler tokens removed when extracting a product name from an info
 * request. V4.7: token-based (not phrase-based), so EVERY word order of
 * "tell me (about) this product('s) details" normalises the same way —
 * cue words are dropped wherever they stand, the leftover tokens are the
 * product name, and no leftover means "the product in context".
 */
const INFO_FILLER = /^(tell|me|about|details?|information|info|description|describe|explain|product|products|item|items|this|that|it|its|the|a|an|of|for|more|please|can|could|you|give|show|know|want|need|i|to|what|is|does|do|used|use|uses|benefits|why|buy|good|usefulness|usefullness|সম্পর্কে|বলুন|জানতে|চাই|বিস্তারিত)$/i;
/** Strip the info-request filler, leaving the product name ("" when none). */
export function extractInfoName(msg: string): string {
  const cleaned = msg.replace(/usefu[l]+ness/gi, " ").replace(/[?!.,।'’]/g, " ");
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  return tokens.filter(t => !INFO_FILLER.test(t)).join(" ").trim();
}
/**
 * V4.6: parse a product-info request ("tell me usefullness of this
 * product", "tell me about Wireless Earbuds", "details of this", …).
 * Returns null when the message carries no info cue at all. When the
 * customer points at the just-shown product ("this", "it", "এটা") or no
 * name survives the filler strip, `name` is null and the service resolves
 * the product from the session context (last shown / last viewed).
 */
export function parseProductInfo(msg: string): ProductInfoTarget | null {
  const low = msg.toLowerCase();
  const isUsefulness = USEFULNESS_CUE.test(low);
  const isDetails = !isUsefulness && isDetailsRequest(msg);
  if (!isUsefulness && !isDetails) return null;
  const contextRef = CONTEXT_REF.test(msg);
  const name = extractInfoName(msg);
  return { kind: isUsefulness ? "usefulness" : "details", name: contextRef || !name ? null : name, contextRef };
}
/**
 * V4.7 BUY: parse a purchase request ("i want to buy this", "buy it",
 * "I want to order the Samsung Bluetooth", "এটা কিনতে চাই"). Returns
 * null when the message is not a buy request. `name` is the leftover
 * product name (null when the customer points at the context product or
 * names nothing yet). "buy it again" is NOT buy — it is reorder, and is
 * excluded here.
 */
const BUY_FILLER = /^(i|want|wanna|would|like|'d|to|buy|order|purchase|get|take|this|that|it|one|the|a|an|please|me|for|kinte|nite|kinbo|nibo|chai|chay|my|name|is|ami|amar|amake|package|packages|product|products|service|services|software|কিনতে|কিনবো?|অর্ডার|করতে|চাই|নিতে|আমি|আমাকে|আমার|আমরা|দিন|দাও|একটি|একটা|প্যাকেজ|প্যাকেজটি|প্রোডাক্ট|পণ্য|সেবা|সার্ভিস)$/i;
export function parseBuyTarget(msg: string): { name: string | null; contextRef: boolean } | null {
  const low = msg.toLowerCase().trim().replace(/[?!.।]+$/g, "");
  if (/\bagain\b/.test(low)) return null; // "buy it again" → reorder
  if (/\bgift\b|উপহার/.test(low)) return null; // "buy a gift" → the gift flow owns it
  const hasCue =
    /\b(want|wanna|would like|'d like|like|need|going) to (buy|order|get|purchase)\b/.test(low) ||
    /^(please\s+)?(buy|order|purchase|get)\s+/.test(low) ||
    /\bbuy (this|it|that|one)\b/.test(low) ||
    /\b(want|wanna|would like|'d like|like|need) to take (it|this|that|one)\b/.test(low) ||
    /\b(kinte|nite|kinbo|nibo) (chai|chay|chaiye)\b/.test(low) ||
    /কিনতে চাই|কিনবো|কিনব|অর্ডার করতে চাই|নিতে চাই/.test(low);
  if (!hasCue) return null;
  const contextRef = CONTEXT_REF.test(msg);
  const tokens = msg.replace(/[?!.,।'’]/g, " ").split(/\s+/).filter(Boolean);
  const name = tokens.filter(t => !BUY_FILLER.test(t)).join(" ").trim();
  return { name: contextRef || !name ? null : name, contextRef };
}
/**
 * V4.7: is this message a clarifying QUESTION rather than an answer?
 * Used when a guided/purchase flow is waiting for an answer: a question
 * like "which city" / "মানে কি" must be ANSWERED (in context) and the
 * pending question repeated — never consumed as the flow's answer and
 * never routed as a fresh product search (docs/AI-SOP.md §5).
 */
export function looksLikeClarifyingQuestion(msg: string): boolean {
  const t = msg.trim().toLowerCase();
  if (!t || t.length > 90) return false;
  if (/^(which|what|why|how|where|when|who|whose|whom)\b/.test(t)) return true;
  if (/^(is|are|do|does|can|could|will|should)\b[^.]*\?\s*$/.test(t)) return true;
  if (/what do you mean|didn'?t understand|don'?t understand|মানে কি|মানে কী|বুঝিনি|বুঝলাম না/.test(t)) return true;
  // (No \b after Bengali words — JS \b is ASCII-only and never matches
  // between a Bengali letter and a space; use an explicit lookahead.)
  if (/^(মানে|কোন|কেন|কীভাবে|কিভাবে|কী|কি)(?=\s|$|[?।])/.test(t)) return true;
  if (/\?\s*$/.test(t) && /\b(which|what|why|how|where|when|who)\b/.test(t)) return true;
  return false;
}
/** V4.4: catalogue-browsing phrasings (EN + BN, incl. the widget's own
 *  quick-reply / menu texts, which send exactly these messages). */
export function isBrowseMessage(low: string): boolean {
  const t = low.trim().replace(/[?!.।]+$/g, "").trim();
  // V4.7: the imperative verb set now includes give / find / get / fetch /
  // bring, and the object set includes "list" — the user's exact live
  // phrases "give me product list" and "find products" previously fell
  // through to a literal product search for "give me  list".
  if (/^(show|see|browse|list|view|explore|display|give|find|get|fetch|bring)\b[^.]*\b(products?|items?|catalogue|catalog|collection|shop|all|list)\b/.test(t)) return true;
  if (/^(show|see|browse|list|view|give|find|get)\s+(me\s+)?(all\s+)?(the\s+)?(products?|items?|catalogue|catalog|collection)$/.test(t)) return true;
  if (/^((the|your|all)\s+)?(product|products|item|items)\s+list\b/.test(t)) return true;
  if (/^(list of (the\s+)?(products?|items?)|product list|products list)$/.test(t)) return true;
  if (/^what (products?|items?) do you (have|sell|offer|stock)/.test(t)) return true;
  if (/^what do you sell\b/.test(t)) return true;
  if (/^(products?|items?|catalogue|catalog|shop by categor)/.test(t) && t.length < 40) return true;
  if (/^(categor(y|ies)|shop by categor(y|ies))\b/.test(t) && t.length < 40) return true;
  if (/পণ্য দেখা|পণ্যের তালিকা|কি কি পণ্য|কী কী পণ্য|সব পণ্য|পণ্য দেখতে চাই|কী কী (পণ্য|সেবা)|কি কি (পণ্য|সেবা)/.test(t)) return true;
  // Banglish browse: "ki ki ponno ache", "ponno dekhan", "sob ponno dekhan"
  if (/\b(ki ki|kiki) (ponno|seba|sebha|product|service)/.test(t)) return true;
  if (/\b(ponno|seba|sebha) (dekhan|dekhao|ache|ase)\b/.test(t)) return true;
  if (/^(ponno|seba|products?|services?)$/.test(t)) return true;
  if (/^পণ্য$/.test(t)) return true;
  return false;
}
/** V4.4: smalltalk / about-the-assistant phrasings (EN + BN).
 *  V4.5: expanded with CAPABILITIES questions — "what else you can do"
 *  (the user's exact live phrasing), "how can you help", "what services /
 *  features do you have" — which V4.4 still let fall into product search. */
export function isAboutMessage(low: string): boolean {
  const t = low.trim().replace(/[?!.।]+$/g, "").trim();
  if (/are you (a |an )?(chat ?bot|bot|robot|ai|human|real|person)/.test(t)) return true;
  if (/^(who|what) are you\b/.test(t)) return true;
  if (/what (do you|can you) (do|serve|offer|provide|help)/.test(t)) return true;
  if (/what (services?|help) (do you|can you)/.test(t)) return true;
  if (/^(serve|services?|help)$/.test(t)) return true;
  if (/your (name|job|purpose)/.test(t)) return true;
  if (/how do you work/.test(t)) return true;
  // V4.5 capabilities: every word order of "what (else) can/do you do".
  if (/what else (can|do|could) you (do|offer|serve|provide|help)/.test(t)) return true;
  if (/what else you (can|do|could) (do|offer|serve|provide|help)/.test(t)) return true;
  if (/^what else (can|do) you\b/.test(t)) return true;
  if (/^what else you (can|do)\b/.test(t)) return true;
  if (/what (can|do) you do( for me)?$/.test(t)) return true;
  if (/how (can|do|could) you help/.test(t)) return true;
  if (/what (services?|features?|options|things) (do you|can you|are|you)/.test(t)) return true;
  if (/^(what|which) (services?|features?)\b/.test(t)) return true;
  if (/\b(your|the) (services|features|capabilities|abilities)\b/.test(t)) return true;
  if (/তুমি কে|আপনি কে|তুমি কি (রোবট|বট|মানুষ)|আপনি কি (রোবট|বট|মানুষ)|তুমি কী কর|আপনি কী করেন/.test(t)) return true;
  if (/(তুমি|আপনি) (আর )?(কী|কি) (করতে পার|সাহায্য করতে পার)|কী কী (করতে পার|সেবা|সার্ভিস)|কী সাহায্য করতে পার/.test(t)) return true;
  return false;
}
const SEARCH_FILLER = /^(show|me|find|search|buy|please|the|a|an|do|you|have|any|for|looking|look|get|give|want|need|i|to|of|price|পণ্য|দেখান|আছে|চাই|কিনতে)$/i;
/**
 * V4.7: the product name left after removing search filler — "" when the
 * message was ALL filler ("give me products" with the nouns stripped by
 * the caller's regex, "show me", …). The chat service uses this as a
 * final guard: a product search with an empty stripped query is NEVER a
 * named search — it becomes browse/conversation instead (the V4.6
 * "give me  list" bug was a search for the filler itself).
 */
export function stripSearchFiller(raw: string): string {
  const tokens = raw.replace(/[?!.,।'’]/g, " ").split(/\s+/).filter(Boolean);
  const rest = tokens.filter(t => !SEARCH_FILLER.test(t));
  // A remainder made ONLY of generic catalogue nouns ("products", "list",
  // "items") is not a product name either — "give me product list" must
  // strip to nothing, never to a search for "list".
  if (rest.length && rest.every(t => /^(product|products|item|items|list|catalogue|catalog|stuff)$/i.test(t))) return "";
  return rest.join(" ").trim();
}
/**
 * V4.4: is this text a plausible product name/category a shop might carry?
 * Used to gate the not-carried lead-capture offer (and the literal product
 * search itself): browse/smalltalk are routed away before this, and
 * filler-only or gibberish text must NOT trigger a "we don't carry X, give
 * us your phone" pitch. Heuristic, deliberately conservative: after
 * stripping search filler words there must be a real token left, and the
 * tokens must look like words (contain a vowel or Bengali script) rather
 * than keyboard mash.
 */
const GENERIC_WORDS = /^(serve|help|hi|hello|hey|menu|thanks|thank|thx|bye|goodbye|ok|okay|yes|yeah|yep|no|nope|sure|fine|good|great|nice|cool|awesome|perfect|wow|oh|hmm+|please|pls|so|much|very|more|else|again|later|support|track|tracking|shipment|order|orders|delivery|shipping|status|gift|gifts)$/i;
const SERVICE_PHRASE = /\b(tracking|shipment|shipping|help|menu)\b|\btrack(ing)?\b(?!\s*(pants?|suits?)\b)|delivery status|order status|what else/i;
/** V4.8: short real product words that have no vowel (tv, pc, ssd…) — V4.7's vowel test rejected them. */
const NO_VOWEL_OK = new Set(["tv", "pc", "ac", "ups", "hp", "ssd", "hdd", "rgb", "lcd", "led", "usb", "vr", "cd", "dvd", "gpu", "cpu", "ram", "nfc", "gps", "fm", "dj", "hd", "uhd", "bt"]);
const KEYBOARD_RUN = /asdf|sdfg|dfgh|fghj|ghjk|hjkl|zxcv|xcvb|cvbn|vbnm|qwer|tyui|yuio|uiop/i;
/**
 * V4.8: does ONE token look like a real word / model code rather than keyboard mash? V4.7 required a vowel
 * that is not the first letter (or two vowels) for single tokens, which rejected genuine one-word products:
 * "egg", "ink", "oil"(ok), "ice", "tv", "pc", "ac". Mash is now caught by what mash actually looks like:
 * keyboard-row runs, 5+ consonants in a row, no vowel at all (outside known acronyms), or one repeated letter.
 */
export function looksLikeWord(raw: string): boolean {
  const t = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!t) return false;
  if (/\d/.test(t)) return true;
  if (NO_VOWEL_OK.has(t)) return true;
  if (t.length < 2 || !/[aeiouy]/.test(t)) return false;
  if (KEYBOARD_RUN.test(t) || /[^aeiouy]{5,}/.test(t) || /^(.)\1+$/.test(t)) return false;
  return true;
}
export function plausibleProductQuery(raw: string): boolean {
  const trimmed = raw.trim();
  const lowTrim = trimmed.toLowerCase();
  // V4.5: question forms are conversations, not product names — EXCEPT the
  // classic availability ask "do you have <product>?", which stays a search.
  // V4.8: …and price questions ("how much is X"), which detectIntent routes before this gate.
  if (/^(what|who|how|why|when|where|are you|can you|could you|is there|is it|do you (offer|deliver|ship|accept|take)|does|did)\b/.test(lowTrim)) return false;
  // V5.3: "do you sell <product>?" is an availability ask like "do you have <product>?" — only SERVICE questions ("do you sell online?") are conversation.
  if (/^do you sell (online|internationally|abroad|overseas|wholesale|retail|in bulk|here|everything|stuff)\b/.test(lowTrim)) return false;
  // V4.5: service words/phrases (track, shipment, support, "what else"…)
  // are never product names.
  if (SERVICE_PHRASE.test(lowTrim)) return false;
  const cleaned = raw.replace(/show me|find|search|buy|please|do you have|looking for|price of/gi, " ").replace(/[?!.,।]/g, " ").trim();
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const real = tokens.filter(t => !SEARCH_FILLER.test(t));
  if (!real.length) return false;
  // V4.5/V4.8: conversational words alone ("serve", "help", "menu", "ok thank you") are not products,
  // however vowel-rich — V4.7 only checked a SINGLE token, so "ok thank you" was searched + pitched.
  if (real.every(t => GENERIC_WORDS.test(t))) return false;
  const joined = real.join(" ");
  if (joined.length < 2) return false;
  // Bengali script is always word-like.
  if (/[\u0980-\u09FF]/.test(joined)) return true;
  return real.some(looksLikeWord);
}
export function usefulnessProductQuery(msg: string): string {
  return msg.replace(/what is|good for|usefulness|uses of|benefits of|why (use|buy)/gi, "").replace(/[?]/g, "").trim() || msg;
}
/** Amount a user mentions for a cart total, e.g. "my cart is 2500 taka". */
export function extractAmount(msg: string): number | undefined {
  const m = msg.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(taka|bdt|tk|টাকা)?/i);
  return m ? Number(m[1]) : undefined;
}

// ───────────────────────── V4.8 helpers ─────────────────────────
/** Thanks / goodbye / praise — whole-message only, and at least one real courtesy word (a bare "ok"/"yes" stays
 *  with the conversation so it can answer the bot's pending question from memory). */
const SMALLTALK_STRONG = /\b(thanks?|thank you|thank u|thx|ty|appreciate|appreciated|bye|goodbye|good ?bye|see you|see ya|good night|take care|never ?mind|that'?s all|that is all|no problem|great|awesome|nice|perfect|cool|got it|understood|wonderful|excellent|lovely)\b|ধন্যবাদ|শুকরিয়া|বাই|হাফেজ/iu;
const SMALLTALK_ALL = /^(?:(?:ok(?:ay)?|okk|alright|sure|fine|good|yes|yeah|yep|thanks?|thank you|thank u|thx|ty|so|very|much|a lot|many|appreciate it|appreciated|bye|goodbye|good ?bye|see you|see ya|later|good night|take care|never ?mind|that'?s all|that is all|no problem|no thanks|great|awesome|nice|perfect|cool|got it|understood|wonderful|excellent|lovely|ধন্যবাদ|অনেক|শুকরিয়া|আচ্ছা|ঠিক আছে|ঠিকাছে|বাই|আল্লাহ হাফেজ|খোদা হাফেজ|ভালো)[\s,.!?।…]*)+$/iu;
export function isSmalltalkMessage(low: string): boolean {
  const t = low.trim().replace(/[\p{Extended_Pictographic}\u200d\ufe0f]/gu, "").trim();
  if (!t || t.length > 60) return false;
  return SMALLTALK_ALL.test(t) && SMALLTALK_STRONG.test(t);
}
/** "how much is X", "price of X", "what's the cost of X", "X এর দাম কত" — never shipping/delivery charges. */
export function isPriceQuestion(low: string): boolean {
  if (/(shipping|delivery|courier|ডেলিভারি|শিপিং)/.test(low)) return false;
  return /\bhow much (is|are|does|do|for|would)\b|\bwhat'?s? (is )?the (price|cost|rate)\b|\bwhat (is|are) the (price|prices|cost)\b|\bprices? (of|for)\b|\bcost of\b|কত টাকা|দাম কত|দাম কি|দাম কী|মূল্য কত/.test(low);
}
export interface ProductFilterQuery { terms: string; minPrice?: number; maxPrice?: number; sort?: "price_asc" | "price_desc" | "rating" | "popular" | "newest" | "sale"; hasFilters: boolean }
const BN_DIGITS = "০১২৩৪৫৬৭৮৯";
const toAsciiDigits = (s: string) => s.replace(/[০-৯]/g, d => String(BN_DIGITS.indexOf(d)));
const NUM = "(\\d[\\d,]*(?:\\.\\d+)?)\\s*(k|হাজার)?";
const CUR = "(?:\\s*(?:tk\\.?|bdt|taka|টাকা|৳))?";
const CUR_PRE = "(?:\\s*(?:tk\\.?|bdt|৳))?";
const numOf = (n: string, k?: string) => { const v = parseFloat(n.replace(/,/g, "")); return Number.isFinite(v) ? v * (k ? 1000 : 1) : undefined; };
/** Edge words stripped from the START / END of a search sentence (never from the middle — "Lord of the Rings"). */
const LEAD_WORDS = new Set(("i im id ive ill m would like to please pls plz can could will may you u show me find search searching looking look for get give bring fetch help want need wanna gonna interested in do does have has sell stock carry offer any some something is are there a an the of buy purchase order price prices cost how much what whats tell about your ur my available also just product products item items list catalogue catalog stuff hi hello hey আমি আমাকে একটি একটা দিন দেখান দেখাও খুঁজছি চাই কিনতে পণ্য").split(" "));
const TRAIL_WORDS = new Set(("please pls plz available now today me for bro bhai apu sir product products item items price prices cost দিন দেখান দেখাও চাই আছে কি কী কত দাম এর টাকা").split(" "));
/**
 * V4.8 — turn a shopper's sentence into a structured product query. V4.7 searched the shop for the WHOLE
 * sentence ("i'm looking for a red running shoe under 3000 taka"), which can only match by luck. This extracts:
 *   - a budget  ("under 2000", "below 500 taka", "between 500 and 1000", "500-1000 tk", "2k", "৫০০ টাকার মধ্যে"),
 *   - a sort    ("cheapest", "top rated", "best selling", "latest", "on sale", "সস্তা", "জনপ্রিয়"),
 *   - the product words left once the request frame ("i want", "do you have", "please"…) is trimmed from the edges.
 * Pure + unit-tested. `terms` may be "" (e.g. "cheapest products") — the shop is then queried by filter alone.
 */
export function extractProductFilters(raw: string): ProductFilterQuery {
  let t = toAsciiDigits(raw.toLowerCase()).replace(/[’']/g, "");
  let minPrice: number | undefined, maxPrice: number | undefined, sort: ProductFilterQuery["sort"];
  const cut = (re: RegExp, on: (m: RegExpMatchArray) => void) => { const m = t.match(re); if (m) { on(m); t = t.replace(re, " "); } };
  // ranges first so "between 500 and 1000" is not read as two separate bounds
  cut(new RegExp(`\\b(?:between|from|within|range(?: of)?|price)\\s*${CUR_PRE}\\s*${NUM}\\s*(?:-|–|to|and)\\s*${CUR_PRE}\\s*${NUM}${CUR}`, "i"), m => { minPrice = numOf(m[1], m[2]); maxPrice = numOf(m[3], m[4]); });
  if (maxPrice === undefined) cut(new RegExp(`${CUR_PRE}\\s*${NUM}\\s*(?:-|–|to)\\s*${CUR_PRE}\\s*${NUM}\\s*(?:tk\\.?|bdt|taka|টাকা|৳)`, "i"), m => { minPrice = numOf(m[1], m[2]); maxPrice = numOf(m[3], m[4]); });
  const isMoney = (m: RegExpMatchArray, v: number | undefined) => !!v && (v >= 20 || /tk|bdt|taka|টাকা|৳/.test(m[0]));   // "within 2 days" is not a price
  cut(new RegExp(`\\b(?:under|below|less than|lower than|cheaper than|within|upto|up to|not more than|no more than|maximum|max|at most|budget(?: is| of)?)\\s*${CUR_PRE}\\s*${NUM}${CUR}`, "i"), m => { const v = numOf(m[1], m[2]); if (isMoney(m, v)) maxPrice = v; });
  cut(new RegExp(`${NUM}${CUR}\\s*(?:budget|max|maximum|or less|or below|or under|and below|and under)\\b`, "i"), m => { const v = numOf(m[1], m[2]); if (isMoney(m, v)) maxPrice = v; });
  cut(new RegExp(`${NUM}\\s*(?:(?:tk\\.?|bdt|taka|টাকা|৳)র?)?\\s*(?:এর\\s*)?(?:মধ্যে|নিচে|কমে|কম|পর্যন্ত)`, "i"), m => { const v = numOf(m[1], m[2]); if (v) maxPrice = v; });
  cut(new RegExp(`\\b(?:over|above|more than|at least|minimum|min|greater than|starting (?:from|at))\\s*${CUR_PRE}\\s*${NUM}${CUR}`, "i"), m => { const v = numOf(m[1], m[2]); if (isMoney(m, v)) minPrice = v; });
  const sorts: [RegExp, NonNullable<ProductFilterQuery["sort"]>][] = [
    [/\b(?:top|best|highest) rated\b|\bbest reviewed\b|\bhighest rating\b|\bbest rating\b|সেরা রেটিং/i, "rating"],
    [/\bbest ?sell(?:ing|er)s?\b|\bmost popular\b|\bpopular\b|\btrending\b|জনপ্রিয়/i, "popular"],
    [/\bcheapest\b|\blowest price\b|\bleast expensive\b|\blow price\b|\blow cost\b|\bbudget friendly\b|\baffordable\b|\bcheap\b|সস্তা|কম দামি|কম দামের/i, "price_asc"],
    [/\bmost expensive\b|\bhighest price\b|\bcostliest\b|\bexpensive\b|দামি/i, "price_desc"],
    [/\bnewest\b|\blatest\b|\bnew arrivals?\b|\bjust in\b|\brecently added\b/i, "newest"],
    [/\bon sale\b|\bdiscounted\b|\bsale items?\b/i, "sale"],
  ];
  for (const [re, key] of sorts) { if (re.test(t)) { if (!sort) sort = key; t = t.replace(new RegExp(re.source, "gi"), " "); } }
  // edge-trim the request frame
  const tokens = t.replace(/[?!.,;:।"()]/g, " ").split(/\s+/).filter(Boolean);
  while (tokens.length && LEAD_WORDS.has(tokens[0])) tokens.shift();
  while (tokens.length && TRAIL_WORDS.has(tokens[tokens.length - 1])) tokens.pop();
  const terms = tokens.join(" ").trim();
  return { terms, minPrice, maxPrice, sort, hasFilters: minPrice !== undefined || maxPrice !== undefined || sort !== undefined };
}
/** Just the product words of a sentence (see extractProductFilters). */
export const extractSearchTerms = (raw: string): string => extractProductFilters(raw).terms;

// ───────────────────────── V4.9 problem / solution ─────────────────────────
/**
 * Health / wellbeing vocabulary. Shared by problem detection (a statement
 * like "I have low energy" only counts as a PROBLEM when a word like
 * this — or the word "problem" itself — is present, so "I have a
 * question" / "I have a coupon" never route here) and by the solution
 * flow's medical-advice disclaimer decision.
 */
export const HEALTH_WORDS = /testosterone|hormone|diabet|blood (pressure|sugar)|hypertension|cholesterol|pain|ache|headache|migraine|fever|infection|disease|illness|symptom|depress|anxiety|insomnia|sleep|hair (fall|loss)|hairfall|dandruff|skin|acne|weight|fertility|pregnan|thyroid|vitamin|supplement|mineral|joint|muscle|energy|tired|fatigue|weak|digestion|gastric|allerg|cold|cough|flu|immunity|bone|stamina|stress|back pain|knee|shoulder|neck pain|চুল|ঘুম|ব্যথা|দুর্বল|ক্লান্ত|ওজন|সমস্যা/i;
const SOLUTION_ASK = /do you have (any|anything|something|some)[^.?!]{0,50}\b(for|to help|that helps|that can help)\b|is there (any|anything|something)[^.?!]{0,50}\bfor\b|\b(anything|something|any) (for|to help with)\b|\bany (solution|remedy|medicine|treatment)\b|\b(solution|remedy|medicine|treatment) for\b|\bproduct for\b|i need (something|anything)[^.?!]{0,40}\b(for|to)\b|looking for (something|anything)[^.?!]{0,50}\b(for|that|to help)\b|what (can|should) i (take|use|try|do) for\b|সমাধান|ওষুধ আছে|কিছু আছে কি/i;
const PROBLEM_STATEMENT = /\bi (have|suffer from|am suffering from|struggle with|am struggling with|deal with|am dealing with|was diagnosed with|have been diagnosed with|am facing|face|keep getting|keep having)\b/i;
const PROBLEM_NOUN = /\b(problem|issue|condition|deficiency|disorder|syndrome|levels?|concern)\b/i;
const HEALTH_GOAL = /\bi (want|need|would like|'d like) to (boost|increase|improve|reduce|lower|raise|lose|gain|grow|enhance|strengthen)\b/i;
const BN_PROBLEM = /আমার [^।?]{0,60}সমস্যা|সমস্যায় ভুগ|ভুগছি|সমাধান (আছে|চাই|দরকার)|কষ্ট পাচ্ছি|চুল পড়া/;
/** Commerce topics are the shop's problem, not the customer's body — a
 *  "problem with my order" is a complaint/tracking matter, UNLESS the
 *  message also carries a health word ("…and I have a headache"). */
const COMMERCE_TOPIC = /\b(my |the |this )?(order|delivery|parcel|package|coupon|payment|checkout|account|login|tracking|refund|invoice)\b/i;
/**
 * V4.9: does this message describe a PROBLEM / need / goal and ask (or
 * imply) whether the shop has something for it? Returns the problem text
 * (the full message — the AI reads the story) or null. Deliberately
 * conservative: a bare product name, a price ask, "I have a question"
 * and commerce complaints all return null and keep their old routes.
 */
export function parseProblem(msg: string): { problem: string } | null {
  const low = msg.toLowerCase();
  const health = HEALTH_WORDS.test(low);
  if (COMMERCE_TOPIC.test(low) && !health) return null;
  // Bengali commerce guard: "আমার অর্ডারে সমস্যা" is an order complaint,
  // not a health problem — unless a real health word rides along.
  if (/অর্ডার|ডেলিভারি|পার্সেল|কুপন/.test(msg) && !/চুল|ঘুম|ব্যথা|দুর্বল|ক্লান্ত|ওজন|টেস্টোস্টেরন/.test(msg)) return null;
  if (BN_PROBLEM.test(msg)) return { problem: msg };
  if (SOLUTION_ASK.test(low)) return { problem: msg };
  if (PROBLEM_STATEMENT.test(low) && (health || PROBLEM_NOUN.test(low))) return { problem: msg };
  if (HEALTH_GOAL.test(low) && health) return { problem: msg };
  return null;
}
/** V4.9: is this problem health-related (→ the gentle not-medical-advice
 *  line is appended to the answer, whatever the AI writes)? */
export const isHealthProblem = (text: string): boolean => HEALTH_WORDS.test(text);

/**
 * V5.2: is this a "show me the NEXT page of what you just showed"
 * request? Whole-message phrasings only (EN + BN) — a sentence that
 * merely CONTAINS "more" ("I want more information about this") is not
 * a listing continuation. The widget's "See more" button sends the
 * structured action instead; this covers typed text and Messenger.
 */
export function isSeeMoreMessage(low: string): boolean {
  const t = low.trim().replace(/[?!.।…]+$/g, "").trim();
  if (!t || t.length > 40) return false;
  if (/^(see|show|view|load|give|get|fetch|bring)( me)? more( (products?|results?|items?|options?|of (these|those|them|it)))?$/.test(t)) return true;
  if (/^more( (products?|results?|items?|options?|of (these|those|them|it)))?( please)?$/.test(t)) return true;
  if (/^(আরো|আরও)( (দেখান|দেখাও|দেখতে চাই|দিন|চাই|আছে|পণ্য))?$/.test(t)) return true;
  if (/^(আরো|আরও) পণ্য (দেখান|দেখাও)$/.test(t)) return true;
  return false;
}

/** V5.3: words that mean the "product query" is really a sentence TO the assistant (write / speak / translate /
 *  language names / "you" / "your"), never a product name — such a message is a conversation, not a catalogue search. */
const CONVERSATIONAL_TERM = /\b(write|writing|speak|talk|translate|translation|language|languages|bengali|bemgali|bengaly|bangla|bangali|english|inglish|reply|respond|answer|understand|yourself|you|your|youre|thanks|hello)\b/i;
export const isConversationalQuery = (terms: string): boolean => CONVERSATIONAL_TERM.test(terms);
