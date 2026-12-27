# School / no-memory fallback + memory-add audit — 27 Dec 2026

Licence keys added: **none**. No push (parent decides).

| # | Row (atomic) | Evidence | Live test | Status |
|---|---|---|---|---|
| 1 | School no-memory admission/fees/notices/classes/contact: honest "not in my memory yet", school topics, lead/contact school office; never Elite/WebCraft/products/packages | tests/school-memory-fallback.mjs | exact transcript prompts via HTTP, fake DB, no AI | done |
| 2 | School greeting/help/menu/about: school assistant, admission/fees/notices/classes/contact only | same | "Hello", "help", "what can you do?" | done |
| 3 | Apartment no-memory: rent/service charge, maintenance, notices, visitor/gate, manager lead; no products/packages | same | exact prompts | done |
| 4 | Agency (webcraft) no-memory: products/services/packages/pricing + team lead (appropriate there) | same | exact prompts | done |
| 5 | Generic/informative no-memory: services/pricing/contact + team lead; never Elite/WebCraft named offers; explicit generic + knowledge-only are non-shop (unset legacy shop unchanged) | same | exact prompts | done |
| 6 | Real-estate no-memory: properties/areas/prices/visit lead | same | exact prompt | done |
| 7 | Cross-business leak guard: contaminated memory/FAQ/AI/mirror reply naming Elite/WebCraft products/packages on school/apartment (generic/informative/real-estate: named Elite/WebCraft offers) is replaced, cards cleared; mirror never serves school/apartment | same | seeded contaminated entry | done |
| 8 | Unified route live pull in answering pipeline runs for non-shop too (was shop-only): school admission/fees (incl. bare "fees")/notices/classes/contact fetch botPublicAll live when configured | same | mock school backend /api/bot/public/all | done |
| 9 | AI SOP + pipeline compose instructions are business-type specific (school ≠ agency packages) | same (prompt unit asserts) | n/a | done |
| 10 | Suggestion chips per business type (apartment/generic/real-estate no longer "Show all products/Package pricing") | same | unit | done |
| 11 | Lead wording per type: school office / apartment manager / agency+generic team; no "confirm the package" for school | same | yes→name→phone transcript | done |
| 12 | Memory add — manual: portal POST /portal/knowledge + owner POST /dev/memory/clients/:key/entries default **published** (explicit draft respected), indexed + retrievable | same | HTTP both doors | done |
| 13 | Memory add — documents: portal upload/list/reindex/delete (existing) + **owner** upload/list/reindex/delete (was missing); knowledge upload default published | same | HTTP multipart both doors | done |
| 14 | Memory add — website: portal sources/run + owner run/refresh/schedule/delete (existing) + owner sources/runs list parity; `urls:[…]` alias honoured | same | HTTP mock site | done |
| 15 | Memory add — unified route sync explicit: portal POST /portal/memory/sync (+/portal/knowledge/website/sync) and owner POST /dev/memory/clients/:key/sync (+/website/sync) pull connector routes incl. botPublicAll with no URL typed; classified error when no routes/knowledge-only | same | HTTP mock school backend | done |
| 16 | After memory added (manual/document/website/unified), same school question answers from that memory (no fallback) | same | transcript before/after | done |
| 17 | tsc clean; related existing tests still pass (school-quick, advisor/correction if runnable) | command output | — | done |

| 18 | Website fetch diagnosis schoolos: Next streamed shell (`<main>` = Suspense loading only, text 0–31 chars; real content streamed in body) — body-fallback extraction (header/footer/nav stripped, loading chrome dropped, deduped), `shellOnly`/`extractedFrom` recorded | tests/school-website-memory-discovery.mjs | live exact URL (below) + mock shell | done |
| 19 | Sitemap discovery: robots Sitemap + defined sitemap route + `/sitemap.xml` + `/sitemap_index.xml`, discovered count in summary | same | live sitemap 10 URLs | done |
| 20 | Fallback backend discovery on zero meaningful memory: configured backendBaseUrl first, then derived hosts only (schoolos→schoolapi os→api, www→api, api.<host>, <site>api, same-host unless robots disallows /api/) probing unified `/api/bot/public/all` with configured connector secret (`x-chatbot-client-secret`); knowledge-only / explicitly-disabled bot route respected | same | mock pure-shell + wrong-backend-with-secret | done |
| 21 | Public API fallback: unified 404 on discovered school backend → school section routes (school/admissions/classes/notices/fees/achievements) | same | mock | done |
| 22 | Never silent zero: zero entries = run **failed** + classified code (`BOT_ROUTE_AUTH_REQUIRED` / `WEBSITE_JS_SHELL_NO_CONTENT` / `MEMORY_EMPTY`) with counts, discovery attempts and configure guidance; meta-only flagged `WEBSITE_META_ONLY`; summary {created/updated/unchanged/total/pages/backend/shell/meta/sitemap/discovery/warnings/message} on run + response; controllers surface summary message | same | mock 403 + meta-only | done |
| 23 | Preset website-page audit (school): only verified pages (live sitemap /, /about, /admission, /notices, /achievements, /leaderboard, /gallery, /downloads, /faq, /contact); terms/privacy/delivery/policy + product/category/shop/`/pages/{slug}`/`/classes/{slug}` patterns removed; saved configs self-heal exact old defaults | same + connector-presets + preset-audit-bot | preset/view unit | done |
| 24 | Labelling: website entries `label="HTML memory fetch — …"`, `memorySource="html-memory-fetch"`; botPublicAll `label="Unified bot route (preferred)"`, `preferred:true`, first+enabled; school catalog purpose has no Elite text; school view endpoints carry no product/package keys | same | catalog view unit | done |

## Evidence (27 Dec 2026)
- `npx tsc` + `npx tsc --noEmit`: clean.
- `node tests/school-memory-fallback.mjs`: **110/110** — exact transcript
  school/apartment/agency/generic/real-estate/knowledge-only no-memory,
  greeting/help/about, cross-business asks, contaminated school memory,
  school lead yes→name→phone→office, manual/document/website memory
  portal+owner, unified-route live fees + portal/owner explicit sync,
  classified sync errors, chips + SOP per type.
- Regressions: school-quick-messages 16/16, advisor-transcript 47,
  correction-mirror 102, phase4-portal 76, owner-update-17dec 62,
  connector-presets 100, preset-audit-bot 28, answering-process 90,
  v50-index passed, v6-memory-website 74.
- Licence keys added: **none**. Not pushed.
- Caveat: frontend UI not wired to new owner documents/sync endpoints
  (backend-only task); portal MemoryPanel still asks a URL in UI though
  the API now syncs connector routes with no URL.

## Evidence addendum — website fetch / discovery / preset audit (27 Dec 2026, later)
- Diagnosis (live): `https://schoolos.webcraft.com.bd` + 9 sitemap pages
  return 200 HTML where `<main>` contains only the Suspense loading
  fallback (extracted text 0–31 chars, below the 40-char skip
  threshold) and real content streams later in the body
  (body text ~400–3,000 chars). Every page was skipped, yet
  `fetched > 0` made the run report ready with 0 created and no
  errors — the silent zero. Sitemap/robots are healthy
  (10 URLs; robots disallows `/api/` on the frontend host).
  `https://schoolapi.webcraft.com.bd/api/bot/public/all` exists and
  answers 403 without the client secret (expected).
- Live exact-URL run after fix (fake DB, real fetcher;
  `MEMORY_WEBSITE_ALLOW_PRIVATE=true` only because this machine's DNS
  is fake-IP 198.18.x): **ready, 10 created, 2 unchanged, 12 pages,
  sitemapDiscovered=10, 0 errors** — home/about/admission/notices/
  achievements/leaderboard/gallery/downloads/faq/contact memorised
  (body-fallback/article extraction).
- `node tests/school-website-memory-discovery.mjs`: **26/26** —
  streamed-shell extraction, candidate derivation, school preset
  audit/self-heal/labelling, mock sitemap shell run, discovered
  unified route, 403 failed-with-guidance, school section fallback,
  configured-secret-to-discovered-host, meta-only flag.
- Regressions: v6-memory-website 74, school-memory-fallback 110/110,
  preset-audit-bot 28, connector-presets 100, answering-process 90,
  school-quick-messages 16/16. `npx tsc` clean.
- Licence keys added: **none**. Not pushed.
- Caveat: discovery probes only deterministic hosts derived from the
  approved website host / configured backendBaseUrl (SSRF-checked);
  a backend on an unrelated host still needs backendBaseUrl configured.
  Frontend may want to render `summary`/`label`/`preferred` (backend
  now returns them; UI untouched in this backend task).
