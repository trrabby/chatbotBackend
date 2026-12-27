# FEATURE-CHECKLIST — Advisor transcript improvement (backend)

Scope: backend (`~/workspace/chatbot-v6-build`), integrated with frontend card-display round and pushed 27 Dec 2026 (widget 6.6.0). Mirror advisor
must not push the highlighted one-time Professional ৳40,000 merely because it
is highlighted; it asks needs + monthly vs one-time/installation preference
and suggests the lowest sensible monthly Starter unless the user signals
one-time/scale. Licence keys: none added.

| # | Atomic feature | Plan reference | Evidence (code) | Live test | Status |
|---|---|---|---|---|---|
| 1 | Recommendation ignores `highlighted` alone (no "highlighted package" push, no score boost) | task: recommendation | `mirror.service.ts` advisorFallback + cardScore | exact prompt test | done |
| 2 | Default suggestion = lowest sensible monthly package (Starter) | task: lowest monthly | advisorFallback pick logic | exact prompt test | done |
| 3 | Closing asks needs (products/business) + monthly vs one-time/installation preference | task: ask needs + preference | advisorFallback closing (EN/BN/Banglish) | exact prompt + BN/Banglish unit | done |
| 4 | One-time signal → lowest sensible one-time suggestion, no re-asking preference | task: unless one-time signal | advisorFallback signal detection | unit + chat test | done |
| 5 | Scale signal (many/unlimited products, branches, vendors…) → scale-appropriate package, still asks payment preference if unstated | task: unless scale signal | advisorFallback signal detection | unit test | done |
| 6 | Feature group prefixes cleaned (`Storefront & Shopping:`, `Catalog:`, `Chatbot:` etc.) in advisor text | task: clean prefixes text | flattenFeatures + cleanFeatureText + cardFeatures | exact prompt test | done |
| 7 | Same prefixes cleaned in card data (incl. already-stored snapshot cards, no resync needed) | task: clean prefixes cards data | sanitiseCards | exact prompt cards + unit | done |
| 8 | Card dedupe: product card once per slug; same package+plan once in summary set | task: card dedupe | sanitiseCards keys | unit + exact prompt | done |
| 9 | Summary order monthly → one-time (price inside group); payload cards = at most one product card, NO package cards | task + owner addition | orderAdvisorCards + payload filter in mirrorAnswerFor | exact prompt assert | done |
| 10 | Limits: summary sanity cap 12 packages in text; card-list topics maxCards; packages answer ≤1 card | task: limit + owner addition | mirrorAnswerFor slice + payload filter | exact prompt assert | done |
| 11 | "Up to 30 days trial" (EN/BN) removed from text/cards unless source carries explicit trial proof (`trialDays`) | task: trial truth | cleanClaimText + builders + sanitiseCards | exact prompt (trial in tagline/CTA/features) | done |
| 12 | Gift mode / image-photo search features labelled future ("coming soon"), never claimed current, in text + cards | task: gift/img future | cleanFeatureText future labelling | exact prompt test | done |
| 13 | AI guard/SOP carry same rules; AI reply with highlighted-push/trial/prefix slips replaced by grounded fallback | task: recommendation/truth (AI path) | mirror guard facts + ai.sop + chat.service guard | SOP/guard unit asserts | done |
| 14 | Greeting concise (one short line, non-shop; AI long greeting replaced) | task: greeting concise | chat.service greeting | chat test "hi" | done |
| 15 | Exact prompt `what is elite store` end-to-end (mock mirror, no AI): intro, grouped packages, Starter suggestion, question, cards | task: exact prompt | full chat route | tests/advisor-transcript.mjs | done |
| 16 | Regression: typecheck + correction/correction3/phase2-mirror suites still pass | task: tests | npm scripts | run suites | done |
| 17 | Packages answer = text summary only (name+price, no feature dump except feature topic), conclude See packages link once + find-best-pick question; history restores no package cards | owner addition | advisorFallback + guard/SOP + chat.history | exact prompt + suites | done |

Evidence (integration, 27 Dec): advisor-transcript 47; correction 102; correction2 85; correction3 44; phase2-mirror 63; widget-display 81; answering 90; widget-theme 51; preset-lines 102; phase7-install 80 ok (stale `safeCards(j?.data?.cards)` assert fixed to 2-arg form; widget version bumped 6.5.0→6.6.0 in sync: ChatWidget, widget.version.ts, embed bundle+version file, chatbot-server/widget/cli packages, INSTALL.md); `npx tsc --noEmit` clean. Full live test: fresh Postgres DB (all migrations), production backend :5400 + production frontend :3400, mock WebCraft CMS mirror sync; exact prompts `hi how are you` (72-char one-line greeting, no cards) and `what is elite store` (monthly→one-time summary, Starter ৳1,000/month suggestion, needs + monthly vs one-time/installation question, no package cards — 1 product card, clean prefixes, no trial, See packages once) — 29 live assertions passed incl. history restore with no package cards. Licence keys: none added.
