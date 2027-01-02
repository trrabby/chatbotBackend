// Replanned package terms (2 Jan 2027), no licence keys.
// Run AFTER `npx tsc`: node tests/package-terms-2jan.mjs
import assert from "node:assert";
const MS = await import("../dist/app/modules/Mirror/mirror.service.js");
const OC = await import("../dist/app/modules/Platform/own-client.js");
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const card = (o) => ({ id: String(Math.random()), type: "package", slug: "chatbot", productSlug: "chatbot",
  name: "Starter", nameBn: "স্টার্টার", tagline: "", taglineBn: "", price: 500, comparePrice: 1000,
  planType: "SUBSCRIPTION", features: [], featuresBn: [], ctaUrl: "https://webcraft.com.bd/packages/chatbot",
  demoUrl: null, sortOrder: 1, highlighted: false, trialDays: null, ...o });

const monthly = card({});
const oneTime = card({ name: "Owner", price: 10000, comparePrice: 15000, planType: "ONE_TIME" });
const source = card({ name: "Full Source License", price: 200000, planType: "ONE_TIME" });
const reply = MS.advisorFallback({ topic: "pricing", script: "en", cards: [monthly, oneTime, source], message: "chatbot packages" });
ok(/promotional: the promo rate holds for the first 6 months, then the regular price/.test(reply), "subscription promo 6 months:\n" + reply);
ok(/includes hosting, a free subdomain, backups, security updates and support; a custom domain's renewal cost is yours/.test(reply), "subscription hosting included");
ok(/One-time prices shown are promotional and valid for 1 year, with features and terms unchanged/.test(reply), "one-time promo 1 year");
ok(/No monthly platform fee; use your own hosting or WebCraft-managed hosting — the first year of hosting, updates, backups and support is included/.test(reply), "one-time hosting first year");
ok(/managed-hosting renewal is ৳1,000\/year/.test(reply), "chatbot year-2 renewal 1000");
ok(/rates may change with hosting costs; you will be notified before renewal/.test(reply), "rate change notify");
ok(/domain and business data remain yours and exportable/.test(reply), "data exportable");
ok(/Source code is not included in any package/.test(reply), "no source statement");
ok(!/Full Source License|200,000/.test(reply), "source licence never listed");
ok(MS.sanitiseCards([source]).length === 0, "source licence card filtered");
ok(MS.yearlyRenewalFor(card({ slug: "e-commerce-website", productSlug: "e-commerce-website", name: "Elite Start" })) === 5500, "elite start renewal");
ok(MS.yearlyRenewalFor(card({ slug: "e-commerce-website", productSlug: "e-commerce-website", name: "Elite Pro" })) === 6500, "elite pro renewal");
ok(MS.yearlyRenewalFor(card({ slug: "school-os", productSlug: "school-os", name: "School Shine" })) === 6500, "school shine renewal");
ok(MS.yearlyRenewalFor(card({ slug: "apartment-owner-os", productSlug: "apartment-owner-os", name: "Per Building" })) === 5000, "apartment renewal");
ok(MS.yearlyRenewalFor(card({ slug: "unknown-x", productSlug: "unknown-x", name: "Mystery" })) === null, "unknown product no invented rate");
const bn = MS.packageTermsNote("bn", [monthly, oneTime]);
ok(/প্রথম ৬ মাস/.test(bn) && /৳১,০০০\/বছর/.test(bn) && /সোর্স কোড অন্তর্ভুক্ত নয়/.test(bn), "BN terms:\n" + bn);
ok(MS.cleanFeatureText("Image search by photo") === "Image search by photo", "photo search current claim");
ok(/coming soon/.test(MS.cleanFeatureText("Gift mode")), "gift future labelled");
const seed = OC.OWN_KNOWLEDGE_SEED.map((e) => e.body).join("\n");
ok(/Elite Start: ৳1,000\/month/.test(seed) && /Elite Pro: ৳80,000 one-time/.test(seed), "seed replanned elite");
ok(!/Standard: ৳1,500|Enterprise|Professional: ৳40,000/.test(seed), "seed old tiers gone");
ok(/Chatbot package prices are quoted by the team/.test(seed) && /৳1,000\/year/.test(seed), "chatbot prices not invented, yearly stated");
ok(!/Chatbot Starter — ৳500|৳999|৳1,999/.test(seed), "no unconfirmed chatbot prices in seed");
console.log(`package-terms-2jan: ${n} assertions passed`);
