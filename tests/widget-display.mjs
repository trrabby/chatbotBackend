// Embed widget (/embed/widget.js source) display guards — mirrors the
// frontend chat-display guards (26 Dec correction round): deduped
// sources capped at 4 with single-source hide, duplicate card
// title/subtitle dropped, compact many-cards layout, replyScript
// chrome, lead action prompt, WhatsApp voice bar, footer language
// switch, quick-row prev/next on large devices. Pure helpers are
// bundled from widget/ChatWidget.tsx with esbuild and exercised.
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "widget-display-"));
const outfile = path.join(dir, "widget.mjs");
await build({
  entryPoints: ["widget/ChatWidget.tsx"], bundle: true, format: "esm",
  platform: "node", jsx: "automatic", outfile, logLevel: "silent",
  define: { "process.env.NODE_ENV": '"production"',
    "process.env.NEXT_PUBLIC_CHATBOT_API_URL": "undefined",
    "process.env.NEXT_PUBLIC_CHATBOT_KEY": "undefined" },
});
const w = await import(outfile);

// duplicate title/subtitle + duplicate cards/features (via dedupe + sameDisplayText)
ok(w.sameDisplayText("Chatbot Starter", "chatbot starter package"), "subtitle = title + generic word");
ok(!w.sameDisplayText("Elite Store", "Elite Store for fashion shops"), "genuine tagline kept");
const cards = w.dedupeMirrorCards([
  { name: "Chatbot Starter", nameBn: "চ্যাটবট স্টার্টার", price: 500, planType: "subscription", slug: "s" },
  { name: "Chatbot Starter", nameBn: "চ্যাটবট স্টার্টার", price: 500, planType: "subscription", slug: "s" },
  { name: "Chatbot", price: 999, planType: "subscription", slug: "" },
  { name: "Chatbot", price: 500, planType: "subscription", slug: "" },
]);
ok(cards.length === 3, "duplicate cards collapse, tiers survive");

// compact many cards
ok(w.cardLayout(2).compact === false && w.cardLayout(8).compact === true
  && w.cardLayout(8).initialVisible === 4 && w.cardLayout(8).featureCap === 3
  && w.cardLayout(2).featureCap === 6, "compact layout >2 cards, first 4, fewer bullets");

// sources dedupe / cap 4 / hide single / card repeats / unsafe stripped
const sources = w.dedupeSources([
  { title: "Chatbot packages", url: "https://webcraft.com.bd/packages/chatbot?utm_source=fb" },
  { title: "Chatbot packages", url: "https://webcraft.com.bd/packages/chatbot/" },
  { title: "School pricing", url: "https://webcraft.com.bd/packages/school" },
  { title: "School pricing", url: "" },
  { title: "Apartment OS", url: "https://webcraft.com.bd/packages/apartment" },
  { title: "Elite Store", url: "https://webcraft.com.bd/packages/elite" },
  { title: "Portfolio", url: "https://webcraft.com.bd/portfolio" },
  { title: "Evil", url: "javascript:alert(1)" },
]);
ok(sources.length === 6 && sources.every((s) => !s.url.startsWith("javascript:")),
  "sources deduped, unsafe URL stripped");
const shown = w.displaySources(sources, []);
ok(shown.shown.length === 4 && shown.extra === 2 && !shown.hidden, "sources cap 4 + remainder");
ok(w.displaySources([{ title: "Only", url: "https://x.example/a" }]).hidden, "single source hides");
ok(w.displaySources(sources.slice(0, 2),
  [{ name: "Chatbot packages", ctaUrl: "https://webcraft.com.bd/packages/chatbot" }]).hidden,
  "card-repeating sources hide");
ok(w.displaySources([]).hidden, "no sources hides");

// replyScript / language chrome
ok(w.replyScriptOf({ replyScript: "banglish" }) === "banglish", "replyScript banglish");
ok(w.replyScriptOf({ replyScript: "bn", language: "en" }) === "bn", "replyScript wins");
ok(w.replyScriptOf({ language: "en" }) === "en"
  && w.replyScriptOf({ answering: { lang: "Bangla" } }) === "bn"
  && w.replyScriptOf({ reply: "hi" }) === null, "language spellings / absent null");

// lead action prompt (+ link/message, menu items untouched, unsafe dropped)
const acts = w.replyActionsOf({ actions: [
  { type: "lead_capture", label: "Contact me", prompt: "Leave your phone.", interest: "Chatbot" },
  { type: "lead_capture", label: "Contact me", prompt: "Leave your phone." },
  { type: "open_url", label: "See demo", url: "https://chatbot.webcraft.com.bd" },
  { type: "open_url", label: "Evil", url: "javascript:alert(1)" },
  { type: "quick_reply", label: "School pricing?", message: "School package price?" },
  { id: "offers", label: "Today's offers", message: "What offers are running?" },
  { type: "delete_everything", label: "Nope" },
] });
ok(acts.length === 3 && acts[0].kind === "lead" && acts[0].interest === "Chatbot"
  && acts[1].kind === "link" && acts[2].kind === "message",
  "lead deduped, safe link/message kept, menu/unsafe/unknown dropped");
ok(w.replyActionsOf({ intent: "lead_capture" })[0]?.kind === "lead", "lead_capture intent prompt");
ok(w.replyActionsOf({ leadCapture: true })[0]?.kind === "lead"
  && w.replyActionsOf({ reply: "x" }).length === 0, "lead flag / none");

// source wiring: guards used on every reply path + UI corrections
const src = fs.readFileSync("widget/ChatWidget.tsx", "utf8");
for (const t of ["referenceSource(msg.sources", "cardLayout(matched.cards.length",
  "cb-leadprompt", "noteReplyScript(data)", "noteReplyScript(j?.data)",
  "safeSources(data.sources)", "safeSources(j?.data?.sources)",
  "cb-recbar", "cb-recdot", "cb-recwave", "cancelVoice", "finishVoice",
  "cb-langswitch", "cb-scrollnav", "@media (min-width: 768px)",
  "presetLines.map", "ScrollRow", "cb-input",
  "background: #fff !important; color: #111 !important",
  ".cb-input::placeholder { color: #6b7280 !important",
  "-webkit-text-fill-color: #111", "caret-color: #111"])
  ok(src.includes(t), `widget wiring: ${t}`);
ok(!src.includes("langBadge"), "language switch not on voice button");
const bundle = fs.readFileSync("public/embed/widget.js", "utf8");
ok(bundle.includes("cb-recbar") && bundle.includes("cb-langswitch")
  && bundle.includes("cb-leadprompt") && bundle.includes("cb-input")
  && bundle.includes("#6b7280"), "built /embed/widget.js carries the guards + UI");

// owner fonts script-aware: Nunito Latin first, Galada Bengali title only, Noto Bengali body
ok(src.includes("family=Galada&family=Noto+Sans+Bengali:wght@100..900&family=Nunito:ital,wght@0,200..1000;1,200..1000&display=swap")
  && src.includes("data-chatbot-fonts") && src.includes("fonts.gstatic.com")
  && src.includes("'Nunito', 'Noto Sans Bengali'")
  && src.includes(".cb-chrome") && src.includes("headerTitle: { fontFamily: \"'Galada'")
  && src.includes("[data-chatbot-widget] button") && !/Hind Siliguri/.test(src), "widget header/footer Galada chrome, body Nunito/Noto, host fonts blocked");
// avatar each turn, no Sources, reference sometimes, rich markdown
ok(w.referenceSource(sources, [])?.url.includes("/packages/chatbot"), "reference picks useful detail link");
ok(w.referenceSource([{title:"Only",url:"https://x.example/a"}], [{name:"Only",ctaUrl:"https://x.example/a"}]) === null, "card-repeat reference hides");
ok(w.referenceSource([{title:"A",url:"https://x.example/a"}], [{name:"B",ctaUrl:"https://x.example/b"}]) === null, "single extra beside cards hides");
const rich = w.parseRichText("Intro:\n• **Chatbot** – ৳500 [detail](https://webcraft.com.bd/packages/chatbot)\n• [bad](javascript:alert(1)) https://example.com/a.");
ok(rich[1].bullet && rich[1].parts.some(x=>x.bold && x.text==="Chatbot") && rich[1].parts.some(x=>x.href?.includes("/packages/chatbot")), "bold bullet link parsed");
ok(!JSON.stringify(rich).includes("javascript:"), "unsafe markdown link stripped");
ok(src.includes("cb-turnavatar") && src.includes("cb-msgrow") && src.includes("<RichText text={msg.text}")
  && src.includes("To know in detail, please visit") && !src.includes('t3("Sources:"'), "avatar/rich/reference wiring, Sources hidden");
ok(bundle.includes("cb-turnavatar") && bundle.includes("cb-reference") && bundle.includes("cb-chrome"), "bundle carries avatar/reference/chrome");
ok(bundle.includes("Noto+Sans+Bengali") && bundle.includes("Nunito") && bundle.includes("Galada"), "built bundle carries owner fonts");

// Messenger-style swipe-to-reply: motion helpers + pointer wiring
ok(w.SWIPE_REPLY_THRESHOLD === 52 && w.swipeReplyOffset(0) === 0
  && w.swipeReplyOffset(-20) === 0 && w.swipeReplyOffset(30) === 30
  && w.swipeReplyOffset(52) === 52 && w.swipeReplyOffset(200) === 76,
  "swipe offset free then rubber-band capped");
ok(!w.swipeReplyArmed(51) && w.swipeReplyArmed(52), "swipe arms at threshold");
ok(["onSwipePointerDown(msgQuote(msg)", "onSwipePointerMove(",
  "setPointerCapture", "navigator.vibrate", "cb-swipeicon", "cb-swipebubble",
  "springing", "touch-action: pan-y", "prefers-reduced-motion: reduce",
  "cb-quotebar", "requestAnimationFrame(() => inputRef.current?.focus())"]
  .every((t) => src.includes(t)), "swipe pointer/icon/spring/reduced-motion wiring");
ok(bundle.includes("cb-swipeicon") && bundle.includes("cb-swipebubble")
  && bundle.includes("data-swipe-reply-icon"), "bundle carries swipe-to-reply");

// avatar at start/top, product/package card swipe + entity, textarea
ok(src.includes(".cb-msgrow { display: flex; align-items: flex-start")
  && src.includes("margin-top: 2px"), "avatar aligned to message top");
ok(["cb-cardswipe", "entity: { type: c.type", "productSlug: c.productSlug",
  "entity: { type: \"product\""].every((t) => src.includes(t)),
  "mirror + product cards swipe with entity quote (no reply button)");
ok(bundle.includes("cb-cardswipe"), "bundle carries card swipe");
ok(!/completely optional|fully optional|সম্পূর্ণ ঐচ্ছিক|sompurno oichhik/i.test(src),
  "lead prompt has no optional wording");
ok(src.includes("<textarea ref={inputRef}") && src.includes("rows={1}")
  && src.includes("maxHeight: 132") && src.includes('resize: "none"')
  && src.includes("el.scrollHeight"), "composer textarea auto-height 5 lines");
ok(bundle.includes("cb-input"), "bundle carries textarea composer");
// composer scrollbar: hidden while growing to 5 lines, very thin past it
ok(src.includes(".cb-input { scrollbar-width: none; -ms-overflow-style: none; }")
  && src.includes(".cb-input::-webkit-scrollbar { width: 0; height: 0; }")
  && src.includes(".cb-input.composer-scrollable { scrollbar-width: thin;")
  && src.includes(".cb-input.composer-scrollable::-webkit-scrollbar { width: 4px; }")
  && src.includes("setInputScrollable(needed > 132.5)")
  && src.includes("el.scrollHeight + (el.offsetHeight - el.clientHeight)"),
  "composer scrollbar hidden to 5 lines, 4px thin past it");
ok(bundle.includes("composer-scrollable"), "bundle carries composer scrollbar gate");
// Enter = send, Shift+Enter = line break (owner reversal, 26 Dec)
ok(src.includes('e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing')
  && src.includes("e.currentTarget.form?.requestSubmit()")
  && src.includes("Enter to send · Shift+Enter for a new line")
  && !src.includes("send is the button"),
  "composer Enter sends, Shift+Enter newline, IME-safe");
ok(bundle.includes("requestSubmit"), "bundle carries Enter-to-send");
// no visible reply button/icon on any answer; swipe gesture/animation stays
ok(!src.includes("cb-replybtn") && !src.includes("↩")
  && src.includes("cb-swipeicon") && src.includes("onSwipePointerDown"),
  "no per-answer reply button, swipe-to-reply remains");
ok(!bundle.includes("cb-replybtn"), "bundle has no reply button");
// open panel: host scroll locked, click outside closes, restored on close/unmount
ok(src.includes('html.style.overflow = "hidden"')
  && src.includes('body.style.overflow = "hidden"')
  && src.includes("html.style.overflow = prev.htmlOverflow")
  && src.includes("body.style.paddingRight = prev.bodyPaddingRight")
  && src.includes('document.addEventListener("pointerdown", onPointerDown, true)')
  && src.includes("panelRef.current?.contains(t) || fabRef.current?.contains(t)")
  && src.includes('overscrollBehavior: "contain"'),
  "host scroll lock + outside-click close + exact restore");
ok(bundle.includes("pointerdown"), "bundle carries scroll lock/outside close");
// avatar profile modal: bot summary client-aware; user name+bio pen/localStorage/20 words
ok(src.includes("cb-profileoverlay") && src.includes("openProfile(msg.role")
  && src.includes('openProfile("bot")')
  && src.includes("chatbot_user_profile:${clientKey}")
  && src.includes("wordCount(name) + wordCount(bio) > 20")
  && src.includes("cb-profilepen") && src.includes("Built by WebCraft")
  && src.includes('bnChrome ? "আপনি" : "You"'),
  "avatar modal bot summary + user pen/name/bio/localStorage/20-word cap");
ok(bundle.includes("cb-profileoverlay"), "bundle carries avatar modal");

// 27 Dec display correction: title dedupe, feature prefixes, trial
// truth, reply order/limit, concise greeting (frontend parity).
ok(w.cleanCardTitle("Chatbot Starter — Chatbot Starter") === "Chatbot Starter"
  && w.cleanCardTitle("Chatbot Starter Chatbot Starter") === "Chatbot Starter"
  && w.cleanCardTitle("Elite Store — Fashion & Electronics")
    === "Elite Store — Fashion & Electronics", "title repeats collapse");
ok(w.stripTitlePrefix("Chatbot Starter — answers 24/7", ["Chatbot Starter"])
    === "answers 24/7", "tagline title prefix remainder only");
ok(w.cleanFeatureText("✓ Feature: 24/7 answers") === "24/7 answers"
  && w.cleanFeatureText("✅ সুবিধা: দিনরাত উত্তর") === "দিনরাত উত্তর"
  && w.cleanFeatureText("Free delivery: nationwide")
    === "Free delivery: nationwide", "feature prefixes cleaned");
ok(w.stripTrialClaim("Answers 24/7. 7-day free trial included.", false)
    === "Answers 24/7."
  && w.stripTrialClaim("Start free trial", false) === ""
  && w.stripTrialClaim("7-day free trial", true) === "7-day free trial"
  && w.stripTrialClaim("No free trial — paid from day one", false)
    === "No free trial — paid from day one"
  && w.cardTrialOf({ trialDays: 7 }) && !w.cardTrialOf({}),
  "trial claim only with explicit trial field");
const pool27 = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"].map((n, i) =>
  ({ name: `${n} Plan`, price: (i + 1) * 100, slug: `${n.toLowerCase()}-plan` }));
ok(w.cardsForReply(pool27, "Gamma Plan first, then Alpha Plan.").cards
    .map((c) => c.name).join(",") === "Gamma Plan,Alpha Plan"
  && w.cardsForReply(pool27, "Gamma Plan first, then Alpha Plan.").limited,
  "reply enumeration order + limit");
ok(w.cardsForReply(pool27, "Here are 3 packages.").cards.length === 3
  && w.cardsForReply(pool27, "আপনার জন্য ৩টি প্যাকেজ আছে।").cards.length === 3
  && w.statedCardCount("Monthly price is 500 taka.") === null,
  "stated count caps EN/BN");
ok(w.cardsForReply(pool27, "Gamma Plan suits you.").cards[0].name === "Gamma Plan"
  && w.cardsForReply(pool27, "Gamma Plan suits you.").cards.length === 5,
  "single mention reorders only");
const bilingual27 = "আসসালামু আলাইকুম! আমি সহকারী। জিজ্ঞেস করুন। / Ask me about pricing.";
ok(w.conciseGreeting(bilingual27, "bn").startsWith("আসসালামু")
  && !w.conciseGreeting(bilingual27, "bn").includes("Ask me")
  && w.conciseGreeting(bilingual27, "en") === "Ask me about pricing."
  && w.conciseGreeting("Hello! Ask me. More. Even more.", "en")
    === "Hello! Ask me.", "greeting concise + single language");
ok(src.includes("cardsForReply(msg.cards, msg.text)")
  && src.includes("matched.limited")
  && src.includes("safeCards(data.cards, data.reply)")
  && src.includes("conciseGreeting(")
  && src.includes("greetingOnlyRef"), "27 Dec wiring in widget source");


// Owner addition: no auto-scroll on response + package summary conclusion.
ok(w.isNearBottom({ scrollTop: 900, clientHeight: 400, scrollHeight: 1300 })
  && !w.isNearBottom({ scrollTop: 200, clientHeight: 400, scrollHeight: 1300 }),
  "near-bottom threshold");
ok(!src.includes("bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight }); }, [msgs, open, vp.h])")
  && src.includes("nearBottomRef") && src.includes("cb-newbelow")
  && src.includes('scrollBodyToBottom("smooth")')
  && src.includes("onBodyUserScrollIntent"),
  "no auto-scroll wiring + down-arrow indicator");
const pkgPool27 = ["Starter", "Growth", "Pro"].map((n, i) => ({
  type: "package", name: `Chatbot ${n}`, price: 500 + i, planType: "subscription",
  slug: `chatbot-${n.toLowerCase()}`,
  ctaUrl: "https://webcraft.com.bd/packages/chatbot" }));
const summary27 = "Monthly packages:\n\u2022 Chatbot Starter \u2014 \u09f3500/month\n\u2022 Chatbot Growth \u2014 \u09f3999/month\n\u2022 Chatbot Pro \u2014 \u09f31,999/month";
ok(w.isPackageTextSummary(pkgPool27, summary27)
  && !w.isPackageTextSummary(pkgPool27, "Chatbot Growth first, then Chatbot Starter.")
  && w.packagesUrlOf(pkgPool27) === "https://webcraft.com.bd/packages/chatbot",
  "package summary detected, short intro not, shared packages URL");
ok(src.includes("isPackageTextSummary(msg.cards, msg.text)")
  && src.includes("cb-pkgconclude") && src.includes("See packages")
  && src.includes("Find best pick"), "conclusion wiring in widget source");

// reopen history: question above answer (equal ts / shuffled / legacy),
// merge dedupes, streaming placeholder stays last, pair stamps monotonic
const histMerged = w.mergeWidgetHistory(
  [{ role: "assistant", text: "Hello!" }],
  [{ role: "assistant", text: "500", id: "c2", ts: 1000 },
   { role: "user", text: "price?", id: "c1", ts: 1000 },
   { role: "user", text: "price?", id: "c1", ts: 1000 }]);
ok(histMerged.map((m) => m.text).join("|") === "price?|500",
  "history merge: equal-ts question above answer, id dupe collapsed, greeting dropped");
const histLegacy = w.mergeWidgetHistory([], [
  { role: "assistant", text: "legacy answer", ts: 500 },
  { role: "user", text: "legacy question", ts: 500 }]);
ok(histLegacy[0].role === "user", "legacy equal-ts no-id: question above answer");
const histLive = w.mergeWidgetHistory(
  w.appendWidgetMsgs([{ role: "assistant", text: "Hello!" }],
    [{ role: "user", text: "price?" }, { role: "assistant", text: "" }], 9000),
  [{ role: "user", text: "old?", id: "c1", ts: 1000 },
   { role: "assistant", text: "old answer", id: "c2", ts: 1001 },
   { role: "user", text: "price?", id: "c3", ts: 9500 }]);
ok(histLive.map((m) => `${m.role}:${m.text}`).join("|")
  === "user:old?|assistant:old answer|user:price?|assistant:",
  "history merge: sent turn deduped once, streaming placeholder last");
const pairStamped = w.appendWidgetMsgs(
  [{ role: "user", text: "q1", ts: 100, seq: 5 }],
  [{ role: "user", text: "q2" }, { role: "assistant", text: "a2" }], 50);
ok(pairStamped[1].ts === 101 && pairStamped[1].seq === 6
  && pairStamped[2].ts === 102 && pairStamped[2].seq === 7,
  "append stamps monotonic past existing, question before answer");
ok(src.includes("mergeWidgetHistory(prev, restored)")
  && src.includes("appendWidgetMsgs(prev,"),
  "history merge + stamped appends wired in widget");

console.log(`widget-display: ${n} pass, 0 fail`);
