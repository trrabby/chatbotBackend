# FEATURE-CHECKLIST — Transcript consistency round (backend, 28 Dec 2026)

Scope: `~/workspace/chatbot-v6-build`. Licence keys: none added. No push (parent snapshots).

| # | Atomic feature | Evidence | Live/exact test | Status |
|---|---|---|---|---|
| 1 | Identity intent ("tell about yourself" + BN/Banglish variants) answers identity, never product dump/cards | chat.intent `isIdentityMessage`, chat.service about branch deterministic, mirror skipped | tests/transcript-consistency.mjs exact sequence | done |
| 2 | Language intent incl. typo "bemgali" answers language + switches, no previous-answer product rewrite | language.ts directive variants, chat.service language branch deterministic | exact sequence | done |
| 3 | Package list deterministic grounded selection/order (monthly→one-time, price asc, stable tie-breaks, context entity for generic follow-up) | mirror.service ordering/selection, deterministic mirror answers | exact sequence repeated | done |
| 4 | Prices/compare recomputed from numeric price (BN 1500 = ৳১,৫০০, never ৳১,১৫০০); stale stored labels fixed on read | mirror.service sanitiseCards/cardPrice | unit + exact BN sequence | done |
| 5 | Links/sources reference the entity product only (no wrong-product package/demo/source link) | mirror.service advisorFallback links + sources | exact sequence (Elite vs School) | done |
| 6 | Lead buy echo: "আমি স্কুল ওএস কিনতে চাই" acknowledged naturally, sentence never used as name/echoed; interest = named product | leads.ts name guard, chat.intent buy filler, chat.service buy lead | exact sequence + unit | done |
| 7 | Answer fluctuation deterministic: mirror/identity/language/lead answers verbatim grounded; AI temperature 0 elsewhere | mirror deterministic flag, ai.client | exact sequence repeated identical | done |
| 8 | Regression suites pass | advisor/correction/phase2 etc. | npm test:* runs | done |

Evidence (28 Dec): transcript-consistency 41; advisor-transcript 47; correction-mirror 102; correction-round2 85; correction-round3 44; phase2-mirror 63; v53-conversation all; answering-process 90; school-memory-fallback 110; webcraft-lead-forward 75; preset-lines-orbit 102; platform-preset-lines 41; connector-presets 100; preset-audit-bot 28; widget-display 86; smoke all; unanswered-learn 25; npx tsc --noEmit clean. Exact sequence in one session: elite packages -> tell about yourself -> can you write in bemgali -> BN elite packages (twice, identical) -> packages? follow-up -> school packages/link -> আমি স্কুল ওএস কিনতে চাই -> BN name -> phone. Licence keys: none added.
