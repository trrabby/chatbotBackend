// WebCraft master data in own-site memory (17 Dec 2026): seed content,
// pricing truth, no private leakage, doc mirror, version-aware seeding
// decisions, domain guard for webcraft.com.bd/www/chatbot subdomains,
// informative presets, retrieval sanity (EN + BN).
// Run AFTER `npx tsc`: node tests/webcraft-master-data.mjs
import assert from "node:assert";
import fs from "node:fs";
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

const M = await import("../dist/app/modules/Platform/own-client.js");
const G = await import("../dist/app/modules/Platform/public.guard.js");
const P = await import("../dist/app/modules/Presets/preset-lines.js");
const seed = M.OWN_KNOWLEDGE_SEED;
const byKey = Object.fromEntries(seed.map((e) => [e.seedKey, e]));
const all = seed.map((e) => `${e.title}\n${e.body}`).join("\n\n");

/* structure: categories + BN+EN in every entry */
ok(M.OWN_KNOWLEDGE_SEED_VERSION >= 2, "seed version bumped");
for (const k of ["about-webcraft", "expertise", "product-elite-store", "pricing-elite-store",
  "product-school", "product-apartment", "what-is", "channels-features", "how-it-works",
  "licence-modes", "product-webcraft-platform", "implementation-process", "faq", "contact-lead"])
  ok(byKey[k], "entry " + k);
ok(new Set(seed.map((e) => e.seedKey)).size === seed.length, "seedKeys unique");
for (const e of seed) {
  ok(/[\u0980-\u09FF]/.test(e.body), e.seedKey + " has Bangla");
  ok((e.body.match(/[A-Za-z]/g) || []).length > 200, e.seedKey + " has English");
  ok(e.category && e.title.length >= 2, e.seedKey + " categorised");
}
for (const c of ["About", "Expertise", "Products", "Pricing", "Process", "FAQ", "Contact"])
  ok(seed.some((e) => e.category === c), "category " + c);

/* public facts present */
for (const s of ["webcraft.com.bd/contact", "Safe Arrival & Pickup Guardian", "probashi",
  "bKash", "Nagad", "multivendor", "POS", "flash sale", "coupon", "fraud",
  "24/7", "product search by photo", "need-to-product", "checklist", "row by row",
  "Live test", "training", "renewal", "client portal", "support ticket", "backup"])
  ok(all.toLowerCase().includes(s.toLowerCase()), "fact: " + s);

/* Elite pricing exact, complete, only pricing quoted */
const pricing = byKey["pricing-elite-store"].body;
for (const s of ["Elite Start: ৳799/month promo", "Elite Pro: ৳2,000/month promo",
  "Elite Start: ৳24,000 one-time promo", "Elite Pro: ৳60,000 one-time promo",
  "monthly ৳500 / ৳999 / ৳1,999, one-time ৳10,000",
  "promo rate holds first 6 months", "৳5,500/year", "৳6,500/year", "৳1,000/year"])
  ok(pricing.includes(s), "price " + s);
ok(!/৳2,00,000|200,000/.test(all), "no Full Source price quoted");
const taka = [...all.matchAll(/৳[\d,]+/g)].map((m) => m[0].replace(/,$/, ""));
ok(taka.every((t) => ["৳499","৳500","৳599","৳700","৳799","৳999","৳1,000","৳1,200","৳1,500","৳1,999","৳2,000","৳2,500","৳5,000","৳5,500","৳6,500","৳10,000","৳24,000","৳30,000","৳32,000","৳40,000","৳60,000","৳80,000"].includes(t)),
  "only verified taka amounts: " + [...new Set(taka)].join(" "));

/* rules: no package-feature attribution, no source pitch, quote others */
ok(!/source code (is )?included in (any|the)|full source/i.test(all) && /Source code is not included in any package/.test(all), "source code in no package");
ok(!/(Starter|Standard|Premium|Enterprise|Basic|Professional|Business)[^\n]{0,60}(includes|feature|package includes)/i.test(all),
  "no package-feature attribution");
for (const k of ["product-school", "product-apartment", "what-is"])
  ok(/quote/i.test(byKey[k].body), k + " quote-via-contact");

/* no private leakage: ports, IPs, keys, internal hosts */
ok(!/\b(3[0-9]{3}|5[0-9]{3})\b/.test(all.replace(/৳[\d,]+/g, "")), "no port-like numbers");
ok(!/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/.test(all), "no IP addresses");
ok(!/api[_-]?key|(?:secret|password|token)\s*[:=]|BEGIN [A-Z ]*KEY|sk-[A-Za-z0-9]|ghp_/i.test(all), "no secret values");
ok(!/hostinger|dokploy|prisma|postgres|vps/i.test(all), "no infra internals");
ok(!/01[3-9]\d{8}/.test(all), "no invented phone number");

/* doc mirrors seed verbatim + unknowns + embed */
const doc = fs.readFileSync(new URL("../docs/WEBCRAFT-MASTER-DATA.md", import.meta.url), "utf8");
for (const e of seed) ok(doc.includes(e.body) && doc.includes(e.seedKey), "doc mirrors " + e.seedKey);
ok(/## Unknowns/.test(doc) && /office address/i.test(doc) && /Phone/.test(doc), "doc unknowns section");
ok(doc.includes('data-chatbot-key="webcraft-chatbot"') && doc.includes('data-api-url="https://chatbotapi.webcraft.com.bd/api"') && doc.includes("chatbotapi.webcraft.com.bd/embed/widget.js"),
  "doc embed snippet for WebCraft frontend");

/* version-aware seed decisions */
ok(M.seedAction(null) === "create", "missing -> create");
ok(M.seedAction({ metadata: { seedVersion: 1 } }) === "update", "v1 -> update");
ok(M.seedAction({ metadata: {} }) === "update", "no version -> update");
ok(M.seedAction({ metadata: { seedVersion: M.OWN_KNOWLEDGE_SEED_VERSION } }) === "skipped", "current -> skipped");
ok(M.seedAction({ metadata: { seedVersion: 1, ownerEdited: true } }) === "preserved", "owner edit preserved");
ok(M.seedAction({ metadata: { seedVersion: 1, ownerEdited: true } }, true) === "update", "force overrides");
const kb = fs.readFileSync(new URL("../src/app/modules/KnowledgeBase/knowledgebase.service.ts", import.meta.url), "utf8");
ok(kb.includes("ownerEdited: true") && kb.includes("prevMeta.seedKey"), "KB update marks ownerEdited on seeded entries");

/* same bot on WebCraft site: domains + guard */
const domains = M.OWN_CLIENT_DOMAINS();
for (const d of ["webcraft.com.bd", "www.webcraft.com.bd", "chatbot.webcraft.com.bd", "localhost"])
  ok(domains.includes(d), "domain " + d);
for (const h of ["webcraft.com.bd", "www.webcraft.com.bd", "chatbot.webcraft.com.bd"])
  ok(G.domainAllowed(h, domains), "guard allows " + h);
for (const h of ["evil.example.com", "webcraft.com.bd.evil.com", "fakewebcraft.com.bd", "shop.example.com"])
  ok(!G.domainAllowed(h, domains), "guard rejects " + h);

/* presets: Phase 3 WebCraft type (Phase 2 six + callback lead) */
const presets = P.validatePresetLines(M.OWN_PRESET_LINES);
ok(presets.length === 7 && presets.map((p) => p.id).join(",") === "products,pricing,chatbot-demo,school,apartment,contact,callback"
  && presets.some((p) => p.action === "open-link") && presets.some((p) => p.action === "lead"),
  "own presets valid + URL/lead actions");
ok(presets.every((p) => p.labelBn && p.queryBn && p.labelEn && p.queryEn), "presets BN+EN");
ok(P.normaliseBusinessType("platform") === "informative", "platform -> informative presets family");
const src = fs.readFileSync(new URL("../src/app/modules/Platform/own-client.ts", import.meta.url), "utf8");
ok(src.includes('chatbot_title: "WebCraft"') && src.includes("chatbot_preset_lines"), "title/presets seeded");
ok(src.includes("OWN_SETTINGS_PREVIOUS_DEFAULTS"), "old greeting/title migrate only if untouched");

/* retrieval sanity: token-overlap top hit (EN + BN queries) */
const toks = (s) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 2));
const topHit = (q) => {
  const qt = toks(q);
  return seed.map((e) => [e.seedKey, (e.title + " " + e.title + " " + e.body).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => qt.has(t)).length])
    .sort((a, b) => b[1] - a[1]).slice(0, 2).map((x) => x[0]);
};
ok(topHit("Elite Store pricing monthly subscription cost").includes("pricing-elite-store"), "retrieve pricing EN");
ok(topHit("Safe Arrival Pickup Guardian invoices dues attendance results").includes("product-school"), "retrieve school EN");
ok(topHit("apartment rent expense owner abroad monthly statement").includes("product-apartment"), "retrieve apartment EN");
ok(topHit("how does WebCraft implement a project checklist live test").includes("implementation-process"), "retrieve process EN");
ok(topHit("Elite Store মূল্য কত মাসিক").some((k) => ["pricing-elite-store", "faq"].includes(k)), "retrieve pricing BN");
ok(topHit("যোগাযোগ webcraft.com.bd/contact").some((k) => ["about-webcraft", "contact-lead"].includes(k)), "retrieve contact BN");

console.log(`webcraft-master-data: ${n} checks passed`);
