# Chatbot Platform V6 — Feature Checklist (§17)
Owner approved 16 Dec 2026. Model (corrected 17 Dec): WebCraft OPTIONAL; embedded=parent project licence key/no separate chatbot key, standalone=own project key, admin-only=no key; one commander per client; one platform many clients.
Status: Done=end-to-end+tested here. Partial=honest limit.
| # | Feature | Test | Status |
|---|---|---|---|
|T-01|Per-client settings isolation+migration/backfill|v6|Done|
|T-02|Tenant queries clientKey-filtered, cross-client blocked|v6|Done|
|T-03|Domain allowlist+rate limit public clientKey|v6|Done|
|P-01|Portal users owner/staff/viewer hashed+session|v6|Done|
|P-02|SSO signed token expiry replay guard|v6|Done|
|P-03|Portal UI dashboard/usage/leads/conversations/unanswered|smoke|Done|
|P-04|Portal knowledge CRUD+upload, settings within licence|v6|Done|
|P-05|Portal channels, test simulator chunks, install snippet|v6|Done|
|K-01|KnowledgeEntry+Chunk manual+upload txt/md/pdf/docx|v6|Partial — txt/md/csv/json native, docx/pdf best-effort extract, no OCR|
|K-02|Chunk/embed TF-IDF, hash re-embed changed only|v6|Done|
|K-03|Publish/expiry/language/public-private|v6|Done|
|K-04|Retrieval top-k chat grounding token budget cache|v6|Done|
|K-05|Unanswered->suggest knowledge|v6|Done|
|W-01|Provisioning idempotent+owner invite|v6|Done|
|W-02|Licence push+suspend via licence|v55+v6|Done|
|W-03|Reporting usage/health/leads/conversations/channels|v6|Done|
|W-04|Admin licence read-only; break-glass pause audit|v6|Done|
|I-01|Script embed snippet|smoke|Done|
|I-02|packages widget React|inspect|Done|
|I-03|packages server SDK examples|inspect|Done|
|I-04|CLI init+ping|run|Done|
|C-01|FB per-client encrypted, webhook page_id|mock|Partial — per-client FB text/quick-reply/carousel/comments; order state machine/photo stay legacy env channel|
|C-02|FB OAuth connect+manual fallback health|mock|Done|
|C-03|WhatsApp per-client webhook send template 24h whatsappChannel|mock|Done|
|A-01|Generic REST connector; knowledge-only|v6|Done|
|A-02|WebCraft-app connector contract doc|doc|Done|
|D-01|README fully updated|inspect|Done|
|D-02|.env.example; node>=22; build generate+migrate+compile; port 5400|build|Done|
|D-03|Fresh DB migrations, suites, prod boot smoke, tsc|run|Partial — fresh DB all 6 migrations applied + prod boot/health/portal/admin/widget 200; prisma generate engine download ECONNRESET on this VM, deploy build runs it|
|D-04|Push main+read-back SHA or blocker+zip|github|Done — ba721ed|
|P-06|Admin portal invite button: per-client create/resend, email+role owner default, copy link, expiry, already-active, audit, cross-client guard|v6|Done|
|H-01|Public home at / Bengali-first EN toggle Galada glass, sections hero/how/channels/businesses/trust/FAQ, CTA WebCraft contact env|v6|Done|
|H-02|GET /api/public/stats real aggregate counts no PII cached DB-down available:false stats hidden zero|v6|Done|
|H-03|WEBCRAFT_CONTACT_URL README env table + .env.example 163 keys match, README public home section|inspect|Done|
|H-05|Portal+admin sidebar close/toggle (small overlay drawer+backdrop, md+ collapsible persisted), compact responsive header smaller title, logo links /, tables scroll-x hidden scrollbar, no 360px overflow|boot+inspect|Done|
|H-04|Small-device font sizes smaller base (home 14/portal 13.5/admin 13/widget 13.5), md+ restores current, tap>=40, inputs 16 small anti-iOS-zoom|boot+inspect|Done|
|S-01|Settings connection line + master rule: site client disabled without verified site ADMIN login (UI+backend 403+audit), write-through with site login, standalone master, source labels, settingsMaster override|v6-settings-connection 26|Done|
|H-06|Animated live-chat preview hero: gif-type CSS/JS loop, 3 scenarios story->product/photo/delivery-gift, typing+card+quick-reply tap, pause off-screen/button, reduced-motion static, BN/EN follows toggle, illustrative no fake price|v6+boot|Done|
|P-07|Portal login email+password only, multi-client picker after password verify, registered users table admin invite tab + portal owner page resend/disable/enable|v6|Done|
|H-07|Admin login tabs clarified Developer operator vs Admin key one shop; connection line deduplicated/shortened, disabled logic kept; site-upgrade docs README+WEBCRAFT-CONNECT|v6+inspect|Done|
|M-01|Portal memory page: entries/documents/website sources, published/draft, source, route type, chunks, updated, index status, filters, test-retrieval section|v6-memory-website|Done|
|M-02|Conversion status queued/processing/ready/failed in metadata + entryView; legacy derives ready only if chunks>0|v6-memory-website|Done|
|M-03|Developer all-clients memory API+admin page: filter client/source/status/search, open client memory, audit view; developer auth only (admin key/portal refused)|v6-memory-website|Done|
|M-04|Website memory portal+admin run; URL must match allowedDomains or connector/shop domain, none configured = clear refusal|v6-memory-website|Done|
|M-05|SSRF guard http/https, DNS private/loopback/link-local/metadata block, redirect same-domain re-validate, robots.txt, env limits pages/bytes/timeout/run, sitemap+link discovery|v6-memory-website|Done|
|M-06|Route classify product/category/about/delivery/return-policy/FAQ/contact/page; JSON-LD/OG product extract name/desc/category/brand/attributes/variants/usefulness; price/stock stale snapshot metadata only, body never live|v6-memory-website|Done|
|M-07|Dedupe canonical URL/product slug, hash refresh changed-only + unchanged count, run record counts/errors, delete source removes entries+chunks, delete by domain/run|v6-memory-website|Done|
|M-08|Scheduled refresh: scheduleHours+nextRunAt in source config, due listing, run-due, server timer (env interval, 0=off), manual refresh|v6-memory-website|Done|
Licence keys added: whatsappChannel (new). chatbotMessenger existed. S-01/H-06/P-07/H-07 and M-01..M-08 added none.

Counts: 49 rows — 46 Done, 3 Partial, 0 Pending. Tests: smoke + v54 + v55-contract 29 + v6-platform 81 + v6-settings-connection 26 + v6-memory-website 74 pass; tsc clean; widget 6.0.0; env cross-check 170 keys README=.env.example.

## V7 — cleanup + comprehensive schema (owner directive 17 Dec 2026, backend only, no licence keys)
Status: Done=end-to-end+tested here. Partial=honest limit. API contracts preserved for separate frontend; static pages kept as fallback until frontend parity.
| # | Feature | Test | Status |
|---|---|---|---|
|V7-01|Remove admin-key HUMAN login UI from public/admin.html; server service-key guard kept (CHATBOT_ADMIN_KEY env compat)|v7-schema-cleanup|Done|
|V7-02|Delete public/admin-classic.html + /admin/classic route + classic link|v7-schema-cleanup|Done|
|V7-03|Delete obsolete V3.x-V5.4 CHANGES + INTEGRATION-TEST-CHECKLIST + FEATURE-CHECKLIST-V5.5 (grep: only README history line + one dev.controller message, both updated); keep shop-patch/store-integration (referenced by README + widget/INSTALL)|v7-schema-cleanup|Done|
|V7-04|Remove dead duplicate isDeveloperRequest check in admin.auth; keep /api/admin/memory alias deprecated; add documented /api/internal/provision+report alias mount (was /api/platform only)|v7-schema-cleanup+tsc|Done|
|V7-05|Static admin/portal/setup/home kept as fallback with deprecation/fallback note (admin+portal+setup)|inspect|Done|
|V7-06|Schema redesign additive: OwnerUser/OwnerSession, ClientConfig tenant fields, ClientConnector, LicenceSnapshot/History, setting source fields, Knowledge/Memory source+index+soft-delete, ChannelIdentity, ChatSession linkage, OrderIntent, UsageDaily/Monthly, WebhookEvent, BackgroundJob, ExportJob, RateLimitBucket, ApiKey, Lead/Stock/Unanswered/Audit extensions, indexes/uniques/cascades|v7-schema-cleanup|Done|
|V7-07|Migration 20261218000000_v7_schema additive + backfills, no drops of live tables|v7-schema-cleanup (+PG if available)|Done|
|V7-08|Wire helpers: webhook idempotency, usage metering, owner bootstrap from env on dev login (best-effort), audit actor owner|v7-schema-cleanup+tsc|Done|
|V7-09|Docs SCHEMA.md + API-CONTRACT.md + V7-CHANGES.md + README/env sync|v7-schema-cleanup|Done|
|V7-10|No feature loss / no licence keys; tsc + v6-platform/v6-settings/v55/smoke/v6-memory suites|run|Done|
Licence keys added in V7: none.

## Backend audit — CORS/auth + architecture (17 Dec 2026, no licence keys)
Owner login "failed to fetch" root cause: `cors()` default sent
`Access-Control-Allow-Origin: *` without credentials, which browsers reject
for frontend `credentials:"include"` calls. Fixed + audited vs saved contexts.
| # | Feature | Test | Status |
|---|---|---|---|
|A-01|CORS reflects request Origin (never `*` with credentials), `Allow-Credentials: true`, OPTIONS preflight 204 on all routes, auth headers allowed; optional `CORS_ORIGINS` allowlist (frontend URL alone never restricts; loopback allowed)|cors-auth-errors|Done|
|A-02|Every JSON error `{success:false,message,code}` (401 UNAUTHORIZED/403 FORBIDDEN/404 NOT_FOUND/500 INTERNAL_ERROR/503 SERVICE_UNAVAILABLE…), unknown route JSON 404, malformed JSON 400, licence-sync keeps `synced:false` + gains success/code|cors-auth-errors|Done|
|A-03|Health `/health` + `/api/health` honest DB check; 503 carries message+code|cors-auth-errors|Done|
|A-04|5xx messages sanitised (dev/portal/platform/KB/memory/admin/settings/licence wraps log original, never leak)|cors-auth-errors+grep|Done|
|A-05|Serial 5: backend 5400/db 5401/frontend 3400 in scripts+README; generic plain-text root; script names unprefixed (migrate/deploy/studio/reset/push/status/format/validate/generate)|inspect+smoke|Done|
|A-06|Mandatory env only (PORT/NODE_ENV/DATABASE_URL/LICENSE_MODE/DEV_USERNAME/DEV_PASSWORD_HASH/DEV_TOKEN_SECRET/SETTINGS_ENCRYPTION_KEY/PUBLIC_BASE_URL; WEBCRAFT_LICENSE_KEY + CHATBOT_ADMIN_KEY optional), rest Settings/portal; `CHATBOT_FRONTEND_URL` optional; README env table = .env.example (172 keys)|script cross-check|Done|
|A-07|Licence contract flat/policy/FULL_LOCK exact copy, settings-master 403+audit, tenant isolation, audit trail, two doors (Owner Console + Client Portal, no admin-key human login)|v55-contract+v6-platform+v6-settings-connection|Done|
|A-08|README truth: no backend HTML (legacy public/*.html unserved), run/deploy/setup-status paths, CORS/error contract, mandatory env|inspect|Done|
Licence keys added in this audit: none. Tests: tsc clean; smoke; cors-auth-errors 35; v55-contract 29; v6-platform 77; v6-settings-connection 26; v7-schema-cleanup 85.

## Optional WebCraft + startup diagnostics (17 Dec 2026, no licence keys)
Owner log showed legacy single-shop blend. WebCraft dependency is optional:
embedded (feature in product project licence) / webcraft-standalone /
admin-only (Owner Console), exactly one licence commander per client.
| # | Feature | Test | Status |
|---|---|---|---|
|O-01|Startup log is platform diagnostics: port 5400, DB, migrations, clients by commander, licence enforce, WebCraft optional (unset=OK), Owner login, encryption, frontend URL, per-client channels/AI summary, READY unless true blocker|startup-diagnostics+smoke|Done|
|O-02|Legacy checks removed: CHATBOT_CLIENT_KEY required, single-shop LICENSE_MODE licence, SHOP_API_BASE_URL localhost:5100, shop reachable/config secret, global AI/vision/websearch/product-index, FB_* env, localhost setup/admin URLs, shop-patch refs in diagnostics|startup-diagnostics grep|Done|
|O-03|`licenceCommander` column (default webcraft-standalone for existing clients) + migration 20261219000000; WEBCRAFT_LICENSE_KEY optional in README/.env.example; legacy env (CHATBOT_CLIENT_KEY, SHOP_*, LICENSE_FEATURES/STATUS, FB_*) marked deprecated|inspect+env sync 172|Done|
Licence keys added: none.

## URL naming clarity (17 Dec 2026, no licence keys)
|U-01|Primary BACKEND_PUBLIC_URL (API, chatbotapi.*) + FRONTEND_URL (interface, chatbot.*); PUBLIC_BASE_URL/CHATBOT_FRONTEND_URL legacy aliases; frontend-looking PUBLIC_BASE_URL treated as frontend + startup warn with exact pair, never embed origin|url-naming+startup-diagnostics|Done|

|O-04|Licence key model corrected: embedded parent-project key, standalone own-project key, admin-only none; WEBCRAFT_LICENSE_KEY legacy fallback only; commander+key-source in Owner Console view; wrong key 401, admin-only push 403|tests/licence-key-modes.mjs|Done|

## Owner-managed model (locked 17 Dec 2026 evening, no licence keys)
Owner Portal wholly manages create/features/cap/rate/domain/channels/memory/
settings + client secret. Licence key mandatory: outsider = new WebCraft
issue, insider = parent project key; hashed, never shown. WebCraft push ONLY
status/billing/expiry/renewal/suspend/policy — never overwrites owner
features/cap/domain/rate. Domain required at create; submission issues public
clientID + install snippet + portal invite. Errors classified (code+message).
| # | Feature | Test | Status |
|---|---|---|---|
|OM-01|POST /api/dev/clients wizard {name,businessType?,mode insider\|outsider,licenceKey,domain,features,monthlyCap,rateLimit,ownerEmail?} -> client{clientId/clientKey,installSnippet,inviteUrl,clientSecret once}|owner-model|Done|
|OM-02|PATCH features/cap/rate/domain always owner-editable, all modes; status/validUntil WebCraft-only for insider/outsider (403 STATUS_MANAGED_BY_WEBCRAFT)|owner-model|Done|
|OM-03|Client secret issue/rotate/revoke, hashed, shown once, prefix only in views; wrong/revoked secret header rejected|owner-model|Done|
|OM-04|Push split fields: status/billing/expiry/policy applied, features/cap/domain/rate/shop ignored+reported, never overwritten|owner-model|Done|
|OM-05|Status lock/unlock enforcement (suspend locks, active unlocks, owner-created live before first push)|owner-model|Done|
|OM-06|Domain allowlist: copied clientID on wrong domain rejected 403 DOMAIN_NOT_ALLOWED; per-client rate limit 429 RATE_LIMIT_EXCEEDED|owner-model|Done|
|OM-07|Insider/outsider/wrong-key: parent vs own key bound hashed, wrong key 401 INVALID_LICENCE_KEY, missing key/domain classified 400s|owner-model|Done|
|OM-08|Audit create/update/secret/push; README/API-CONTRACT/env sync; existing suites+tsc+smoke|run|Done|
Licence keys added in owner-model round: none.

Owner-model tests: owner-model 51 + v54 + v55-contract 29 + v6-platform 77 + v6-settings 26 + v6-memory 74 + cors 36 + licence-keys + smoke; tsc clean. Licence keys added: none.

## Owner audit read fix (17 Dec 2026, no licence keys)
Gap (from frontend F-19 live test): Owner Portal audit read `GET /api/dev/memory/audit`, which filters to knowledge/memory.* only, so client/licence/owner actions never showed. Fixed both sides.
| # | Feature | Test | Status |
|---|---|---|---|
|OA-01|GET /api/dev/audit[?clientKey&limit] owner-only, unfiltered (client.create/update/secret.rotate, licence.push, owner.login null-clientKey, portal/knowledge/memory), newest first, limit default 50 max 200|tests/owner-audit.mjs 25|Done|
|OA-02|GET /api/dev/memory/audit unchanged knowledge/memory-only (+clientKey)|owner-audit + v6-memory-website 74|Done|
|OA-03|Frontend Owner audit (global + per-client) reads /api/dev/audit; no memory/audit reads left in frontend|grep + frontend tsc/lint/test:api 38|Done|
Licence keys added in owner-audit fix: none. Tests: tsc clean; owner-audit 25; owner-model 51; v6-memory-website 74.

## Owner update 17 Dec evening — backend half (no licence keys)
Locked model preserved: Owner Portal wholly manages clients/features/cap/rate/domains; licence key mandatory at create (outsider new, insider parent), hashed; WebCraft push only status/billing/expiry/suspend, never features; domain required, clientID public. Errors classified `{success:false,code,message,messageBn}`.
| # | Feature | Test | Status |
|---|---|---|---|
|OU-01|Portal user create without email-invite dependency: email and/or username + name + preset defaultPassword (editable, min length, scrypt-hashed), mustChangePassword=true; owner + portal-owner endpoints; client wizard owner preset; invite link remains optional|owner-update-17dec|Done|
|OU-02|Suggested preset password (domain/client slug + date, e.g. Elite@17Dec26), suggestion only, never from licence key; owner + portal endpoints|owner-update-17dec|Done|
|OU-03|Portal login (email or username) returns mustChangePassword; portal APIs blocked 403 MUST_CHANGE_PASSWORD except me/change-password/logout; change-password validates current, clears flag, revokes other sessions; owner reset to new preset; audit|owner-update-17dec|Done|
|OU-04|Per-client connector route definitions stored: backendBaseUrl/websiteUrl, routes productList/productDetail/productSearch/categoryList/orderTrack/delivery/policy/faq/about/contact/sitemap + pagePatterns, method, auth header name + secret set-not-shown (encrypted), field mapping JSON paths; presets elite-store/generic-rest/knowledge-only/custom via API (owner+portal)|owner-update-17dec|Done|
|OU-05|Test-route endpoint: SSRF guard, timeout, status/sampleKeys/count/sample, classified Bangla/English errors|owner-update-17dec|Done|
|OU-06|Memory website fetch uses defined routes (API product/category entries via field mapping, price/stock stale-snapshot metadata only) + crawl seeded from page routes/patterns; no routes/no URL = classified explanation; knowledge-only/manual still works|owner-update-17dec|Done|
|OU-07|Memory storage real view API (owner+portal): totals entries/documents/website sources/chunks/approx bytes, by source/status/category/language, last fetch run|owner-update-17dec|Done|
|OU-08|Manual memory CRUD owner+portal: title/body/category/language/publish edit/delete + test retrieval (gaps filled: owner entries CRUD, category, publish alias)|owner-update-17dec|Done|
|OU-09|Settings registry editable: platform (owner only) + per-client — AI provider/model/key secret, greeting/title/colour/language, support, gift fees, rate/cap defaults, channel toggles, connector routes, feature defaults; secrets set-not-shown + encrypted at rest, audit|owner-update-17dec|Done|
|OU-10|Settings-master preserved in registry (site client read-only unless verified site ADMIN, write-through then); draft autosave server-side with secrets stripped|owner-update-17dec|Done|
|OU-11|Additive migration (portal username/mustChangePassword/passwordChangedAt, knowledge category), README + API-CONTRACT + .env.example sync, tsc + new/existing suites + boot smoke, push chatbotBackend main + read-back SHA|run|Done|
Licence keys added in owner update: none.

Owner-update counts: 11 rows — 11 Done, 0 Partial, 0 Pending. Tests: owner-update-17dec 62 + smoke + cors 36 + v55 29 + v6-platform 77 + v6-settings 26 + v6-memory 74 + owner-model 51 + owner-audit 25 + licence-keys + v7 85; tsc clean; fresh Postgres all migrations incl 20261220000000 + production boot/health/owner-login smoke; env sync 175 keys README=.env.example. Frontend c799b4fe contract aligned exactly (defaultPassword, mustChangePassword, change-password, admin reset-password, connector test-route, config preset/routes/endpoints preserve, owner memory entries, portal settings catalog, dev logout revoke). Licence keys added: none.

## Elite Store catalog — backend (17 Dec 2026, no licence keys)
Verified against Elite Store source `store-build/backend/src/app/modules/*/*.route.ts`
(mounted under `/api`). Backend only; frontend consumes `catalog`/`disabledModules` from the view.
| # | Feature | Test | Status |
|---|---|---|---|
|EC-01|Catalog metadata file: 82 entries key/module/method/path/auth public-customer-admin-secret/usage live-memory-both/enabled default/purpose/fieldMappingHints/verified (API entries true; website pages false)|elite-catalog|Done|
|EC-02|Exact Elite preset: products/categories/brands/vendors/flash/search/coupons/cart/wishlist/orders/guest/payments/shipments/returns/reviews/notifications/site-settings/homepage/banners/designs; backendBaseUrl origin, paths include /api, trailing /api stripped; variant field mapping (variants.0.price/stock, publicId)|elite-catalog mock|Done|
|EC-03|Disabled modules with reasons: auth/users/vendors-admin/vendor-withdrawals/inventory/wallet/facebook/internal-license/fraud/access-roles/tracking-admin/activity-logs/design-admin/homepage-admin/banner-admin/payment-callbacks|elite-catalog|Done|
|EC-04|Methods GET/POST/PATCH/DELETE (PUT rejected); per-route enabled flag preserved across saves, catalog default when omitted; memory fetch skips disabled product/category routes|elite-catalog+owner-update|Done|
|EC-05|Test-route: enabled GET executes (SSRF/timeout/sample); destructive or disabled = dry-run only, never executed; placeholder defaults for every {var}|elite-catalog mock hits|Done|
|EC-06|View includes catalog (defined/enabled merged) + disabledModules; README updated; tsc + existing suites; push chatbotBackend main + read-back|run|Done|
Licence keys added in Elite catalog round: none.

## Settings functional + email + own client (17 Dec 2026, no licence keys)
Owner: settings functional, all emails/configs set+tested, no raw JSON.
Platform's own chatbot client admin-only WITHOUT licence key; other clients
unchanged mandatory. Full installation guide in README.
| # | Feature | Test | Status |
|---|---|---|---|
|SE-01|Registry sections ai/appearance/support/gift/channels/connection/limits/connector/email/advanced: per-section load/save/reset (owner platform+client, portal client non-secret), entries carry section+defaultValue, value validation classified, settings-master + audit preserved|settings-email-own|Done|
|SE-02|Platform SMTP config host/port/secure/user/password (encrypted, set-not-shown, blank=keep)/from name+email/reply-to; SMTP_* env fallback only; email-status configured/missing|settings-email-own mock SMTP|Done|
|SE-03|Per-client support/notification/lead/alert emails; invite/lead/alert toggles (default ON, platform+client) + subject templates; invite email on invite create, lead email on new lead only, toggle-off honest skip, audit|settings-email-own|Done|
|SE-04|POST test-email real nodemailer SMTP attempt (send + verifyOnly), classified auth/host/port/TLS/timeout/recipient/not-configured, no fake success|settings-email-own mock SMTP|Done|
|SE-05|Test AI key / test channel / test webhook endpoints classified (real provider prompt / Graph probe / SSRF-guarded POST), unsaved overrides, blank secret=saved, portal secret overrides stripped|settings-email-own mocks|Done|
|SE-06|Configs editable AI/appearance/support/gift/cap/rate/routes/channels/notifications/platform defaults via sections; secrets never returned|settings-email-own|Done|
|SE-07|Own client seed idempotent: stable clientID webcraft-chatbot, admin-only no licence key, domains chatbot.webcraft.com.bd+localhost, seeded README-truth knowledge (no invented pricing), knowledge-only, lead capture, Owner Console settings like any client; startup seed + owner endpoint|settings-email-own|Done|
|SE-08|Own chat flow answers on own domain + localhost, wrong domain 403 DOMAIN_NOT_ALLOWED; insider/outsider licence key still mandatory, wizard admin-only refused|settings-email-own|Done|
|SE-09|README full installation step-by-step (deploy/db/env/Dokploy/domains, owner hash login, insider/outsider create, script/npm/SDK/CLI/generic REST/knowledge-only, routes preset/custom, memory, settings/email test, FB/WA, portal preset, own-site, troubleshooting codes) + env sync 191 + API-CONTRACT|inspect+env script|Done|
Licence keys added in settings/email/own round: none.

## Orbit launcher + preset lines — backend (17 Dec 2026, no licence keys)
Owner: classy orbit launcher like WebCraft mobile orbit button; per-client
preset lines/quick queries editable in settings (Appearance), defaults by
businessType, public widget config + chat start use them.
| # | Feature | Test | Status |
|---|---|---|---|
|OP-01|Widget launcher orbit style in widget source + rebuilt public/embed/widget.js: plum/pink disc, orbit ring + scatter discs, hover/tap scale, unread/typing pulse, mobile safe-area on-screen, reduced-motion, focus-visible; version bump synced|preset-lines-orbit (build contains orbit classes)|Done|
|OP-02|Preset lines storage per client: chatbot_preset_lines JSON setting (no migration), validated (max 12, label/query length, unique slug id, icon allowlist, action send-query/open-link/lead, URL safety http(s)/relative only), BN/EN label+query, enabled, order|preset-lines-orbit|Done|
|OP-03|Defaults by businessType ecommerce/informative/school/apartment/generic (aliases normalised; platform=informative), virtual seed when unset, explicit empty list respected, reset-to-defaults|preset-lines-orbit|Done|
|OP-04|Public widget config returns enabled presets (lang-resolved + BN/EN fields) + quickReplies derived from presets; widget chat-start renders preset chips (icon, send-query sends, open-link opens, lead starts lead capture)|preset-lines-orbit + widget build grep|Done|
|OP-05|Owner + portal preset APIs: get/replace/add/edit/delete/reorder/reset; settings-master rules (site client read-only unless verified site admin, write-through), audit, classified BN/EN errors|preset-lines-orbit|Done|
|OP-06|Settings registry: presets in Appearance section (type json, value=array), sections/entries carry labelBn + searchText metadata; section save/reset works for presets|preset-lines-orbit|Done|
|OP-07|Chat lead action: structured action type "lead" asks name+phone/email, pending lead ask consumed by existing capture, never blocks chat; leadCapture off = honest reply|preset-lines-orbit|Done|
|OP-08|README + API-CONTRACT + .env.example sync (CHATBOT_PRESET_LINES), tsc + new/existing suites + smoke, push chatbotBackend main + read-back SHA|run|Done|
Licence keys added in orbit/preset round: none.

Orbit/preset counts: 8 rows — 8 Done, 0 Partial, 0 Pending. Tests:
preset-lines-orbit 92 + smoke + cors 36 + owner-model 51 + owner-audit 25 +
licence-keys + owner-update 62 + settings-email-own 65 + elite-catalog 89 +
v55 29 + v6-platform 77 + v6-settings 26 + v6-memory 74 + v7 85 +
v54-license + startup-diagnostics + url-naming 11 + dev-login 26; tsc clean;
widget 6.1.0 rebuilt (orbit classes in bundle); env sync 192 keys.
Licence keys added: none.

## Answering process — backend (17 Dec 2026, no licence keys)
Owner-locked: human problem → AI core words/entities + core product/search
queries → saved quick index (memory+product+FAQ) → ALL matched saved data →
AI unified answer. NO hardcoded/preset answer wording; stored answer only on
matched stored FAQ; learning into FAQ after accuracy/time thresholds.
Additions: clarifying-question confidence gate, expired-FAQ refresh,
approval default ON, thumbs feedback → accuracy, Banglish synonym memory.
| # | Feature | Test | Status |
|---|---|---|---|
|AP-01|Pipeline module: FAQ exact/semantic high-confidence match first (freshness/expiry; live price/stock/order facts re-fetched via routes/connector or downgraded to pipeline, never stale)|answering-process|Done|
|AP-02|AI query extraction: core words, entities, multiple BN/EN/Banglish search queries, synonym suggestions; keyword fallback on no-AI/failure|answering-process|Done|
|AP-03|Multi-query saved-index search: memory chunks + product index + FAQ merged/deduped/ranked, context items+chars capped; live route facts + live product revalidation|answering-process|Done|
|AP-04|AI unified grounded answer (no invented facts, internal citations stored, cards/actions preserved); template-first informational/problem/product paths replaced; deterministic only money/order/security steps|answering-process+smoke+v49|Done|
|AP-05|Learning log Q/A/sources/queries/confidence/feedback; candidate FAQ promotion by repeats+age+confidence+accuracy thresholds; approval required default ON (auto only when OFF)|answering-process|Done|
|AP-06|FAQ CRUD owner+portal: list/get/create/edit/delete/disable/enable/approve/reject, expiry+revalidation fields, stale/expired refresh with new timestamp|answering-process|Done|
|AP-07|Confidence gate: low match confidence → AI asks ONE clarifying question instead of guessing (answering_clarify_enabled/threshold)|answering-process|Done|
|AP-08|Thumbs up/down POST /api/chat/feedback (answerLogId from chat reply) feeding accuracy used in promotion; synonym suggestion can ride feedback|answering-process|Done|
|AP-09|Banglish synonym memory per client: seeded dam=price/ase=available/…, editable owner+portal API, applied in extraction/search/FAQ matching; learned suggestions candidate until approved|answering-process|Done|
|AP-10|Settings answering_* (20 keys) in registry section "answering", platform+client, defaults+validation, platform inheritance|answering-process+settings-email-own|Done|
|AP-11|Prisma FaqEntry+AnswerLearningLog+SynonymEntry, additive migration 20261221000000, in-memory fallback when DB/tables unavailable|prisma validate+answering-process|Done|
|AP-12|README answering diagram (easy words) + API-CONTRACT; chat reply answerLogId/feedbackId/faqEntryId/answering meta (message+stream)|inspect|Done|
Licence keys added in answering-process round: none.

## PWA §18.10 offline queue sync — backend (21 Dec 2026, no licence keys)
Frontend PWA queues draft writes offline (IndexedDB) and replays them on
reconnect. Backend half only: server-side idempotency dedupe + version
conflicts + online-only rejection. Draft kinds map to existing stores:
settings-draft = settings-registry draft autosave (secrets stripped),
reply-draft = FAQ entry held as candidate (never auto-approved),
memory-draft = KnowledgeEntry held as draft (never auto-published).
| # | Feature | Test | Status |
|---|---|---|---|
|OS-01|Checklist rows appended before build (this section)|inspect|Done|
|OS-02|POST /api/portal/offline-sync (portal staff+) + POST /api/dev/offline-sync (owner): single op or batch<=50 {idempotencyKey,kind,baseVersion?,payload,queuedAt?}; auth required, viewer 403, portal bound to own client|offline-sync|Done|
|OS-03|Idempotency: client-generated key scoped per actor, processed key+request hash+result stored (OfflineSyncOperation, additive migration, 30d retention); replay same key+payload returns stored result (status replayed) with NO duplicate write; same key+different payload 409 IDEMPOTENCY_KEY_REUSED; in-flight claim 409 retry|offline-sync|Done|
|OS-04|settings-draft sync via registry draft (secrets stripped+reported), draft version counter increments; stale baseVersion 409 VERSION_CONFLICT with serverVersion+server draft, no overwrite|offline-sync|Done|
|OS-05|reply-draft sync creates/updates FAQ candidate only (status forced candidate); memory-draft sync creates/updates KnowledgeEntry draft only (status forced draft, re-indexed); version token = updatedAt#offlineVersion, stale baseVersion 409 with server state|offline-sync|Done|
|OS-06|Audit log entries offline_sync.applied/replayed/conflict/rejected/key_reused/online_only_rejected (actor, clientKey, kind, idempotencyKey, version; no secret/payload values)|offline-sync|Done|
|OS-07|Online-only guard: offline-queued flag (x-offline-queued header or offlineQueued/queuedOffline body) on any mutating endpoint except offline-sync + registry-draft save explicitly rejected 409 OFFLINE_QUEUED_NOT_ALLOWED with category licence/billing/channel/client/test/other; reads unaffected|offline-sync|Done|
|OS-08|Additive Prisma model+migration (no destructive change), in-memory fallback pre-migration; README+API-CONTRACT documented; tsc+new suite+relevant existing suites|run|Done|
Licence keys added in PWA offline-sync backend round: none.

Offline-sync counts: 8 rows — 8 Done, 0 Partial, 0 Pending. Tests:
offline-sync 93 (replay dedupe memory/reply/settings/batch, key-reuse,
version conflict x3 kinds + conflict replay, audit applied/replayed/
conflict/key_reused/rejected/online_only_rejected, online-only
licence/billing/channel/client/test/other, auth 401/viewer 403/
cross-client 403, owner platform+client sync) + smoke + cors 36 +
owner-model 51 + owner-audit 25 + answering 90 + settings-email-own 69
+ v6-platform 77 + v6-settings-connection 26 + owner-update 62;
tsc clean; prisma validate ok; additive migration 20261222000000.
Not pushed (no .git in this tree; parent handles delivery).
Licence keys added: none.
| PUSH-01 | Dashboard notifications + web-push subscriptions AND Phase 5 sender (VAPID ES256 + RFC8291 aes128gcm, lead/unanswered fan-out owner+bound portal, 410 prune, POST /api/push/test); no licence keys | owner 22 Dec 2026, sender Phase 5 26 Dec | src/app/modules/Push | test:push + test:phase5 (mock push, decrypt-verified) | Done (mock-proven; real browser receipt = owner live step) |
| P0-01 | Phase 0 backend truth+safety: FB/WA cap+enabled+show gates (cap=0 blocks, no usage increment); stock-alert never notified without real send (pending + honest status, retried); Gemini key x-goog-api-key header (grep clean); crypto-random verbal preset password; invite single-use + INVITE_INVALID_OR_EXPIRED, SSO classified codes, change-password token:null/sessionKept contract; settings reset unknown section/key changes nothing + delete failures surface; connector preset confirmReplace + unloadable-routes confirmOverwrite guards; ports 3400/5400/5401 aligned docs/env/defaults; README Phase 0 truth section. Licence keys: none | Phase 0 26 Dec 2026 | Channels, StockAlerts, Ai, Portal, Settings, Connector, README/API-CONTRACT | tests/phase0-truth-safety.mjs + tsc + prisma validate (mock; not live-proven) | Done (backend; live proof = Phase 1) |
| P0-02 | Phase 0 reconciliation (26 Dec): connector editor sends confirmReplace:true only after accepted dirty-preset confirm; confirmOverwrite:true only after explicit overwrite confirm on backend 409 CONNECTOR_ROUTES_LOAD_FAILED (one retry); backend saveConfig honours confirmOverwrite and runs the routes guard BEFORE any write (refused save changes nothing, legacy connector included); connector route wrap honours ClassifiedError status (409 was flattened to 500 — fixed) + BN messages for both confirm codes. Licence keys: none | Phase 0/1 26 Dec 2026 | Connector service/route, shared/errors, frontend ops.tsx/ops-logic.ts | phase0 50 + frontend test:api 248 + live corrupt-routes 409→confirm→200 | Done |
| P1-01 | Phase 1 live proof (26 Dec, local): fresh PostgreSQL 16 temp cluster :5401, 14 migrations applied, backend prod :5400, frontend prod :3400 (NEXT_PUBLIC_CHATBOT_API_URL=http://localhost:5400 baked pre-build, verified in .next chunk). E2E 39/39 via API + served pages (/, /owner, /portal 200): owner login wrong user/password classified + right; insider+outsider create (licence key hashed/not returned, domain, cap 5000, rate 120, secret/snippet once); preset-password portal login, dashboard 403 MUST_CHANGE_PASSWORD, forced change, dashboard loads, old password dead; settings greeting save/reload, unknown-section reset 404 + nothing changed; preset multiword BN save/reload exact; connector save/reload, preset 409 without confirmReplace, applies with it, knowledge-only save; widget config allowed domain 200 enabled, wrong domain 403 DOMAIN_NOT_ALLOWED, embed/widget.js 200; problem question answered built-in/no-AI (local mock shop catalogue + seeded memory), thumbs feedback 200 with answerLogId; lead pitch→phone→portal leads list (1 lead); mock SMTP (local protocol server) test email delivered; AI own-key invalid classified AI_AUTH_FAILED (local 401 mock; real provider earlier AI_TIMEOUT). Real SMTP/AI/domain/Dokploy NOT proven — owner live steps remain. Licence keys: none | Phase 1 26 Dec 2026 | whole platform | E2E script 39/39, IDs in plan checklist | Done (local); Dokploy/real-service proof pending owner |
| V44/V45 | Pre-existing failures triaged 26 Dec (not Phase 0): v44-stub (chat + vision-off) fails only at "setup has a vision line" — SetupService was rewritten per-client and legacy ai_vision check intentionally removed (smoke/startup-diagnostics assert its absence); all earlier v44 assertions incl. vision-derived pass, menu assertion unreached. v45-transcript fails at V4.5/E browse bullet-duplication — locked answering pipeline (17 Dec) unified answer echoes product list from facts; offers assertion before it passes, remaining ~50 assertions unreached. Neither touched by Phase 0 files; fixing = update v44 test to per-client setup + decide browse-list behaviour in answering (Phase 6), not done here | triage 26 Dec 2026 | tests/v44-stub.mjs, tests/v45-transcript.mjs | run vs fresh dist | Documented, pre-existing |

## Phase 2 — WebCraft mirror own-bot, BACKEND only (26 Dec 2026, no licence keys)
Plan: chatbot-comprehensive-plan EXECUTION-PLAN Phase 2; checklist rows 49/64.
Public base https://api.webcraft.com.bd/api; list endpoints only; no private/admin data.
| # | Feature | Test | Status |
|---|---|---|---|
|P2-01|Server-side mirror sync: poll scheduler (per-client interval, due check) + hash diff per endpoint/item; products/packages/services/portfolio/testimonials/team + selected site-settings into client memory (KnowledgeEntry sourceType=mirror, indexed) + structured card data in metadata; unchanged items not rewritten|phase2-mirror|Done|
|P2-02|Last snapshot on 503/failure: failed endpoint keeps previous entries/cards, status degraded + lastError + snapshotServed, other endpoints still sync; master seed remains fallback when no snapshot|phase2-mirror|Done|
|P2-03|Dashboard-editable per-client mirror settings via registry section "mirror" (no raw JSON): enabled, public API base, endpoint paths (products/services/portfolio/testimonials/team/site-settings), sync interval, display-name mapping (line format), site base + package link template, max cards; defaults seeded for own client|phase2-mirror|Done|
|P2-04|SSRF guard on dashboard URLs: https public only (no credentials/private/loopback/link-local/metadata/.local/.internal, DNS-resolved check at sync, redirect re-validate), endpoint paths list-only (must end /public, no placeholders/traversal/scheme)|phase2-mirror|Done|
|P2-05|Owner + portal mirror status + sync-now endpoints (portal staff+ for sync, own client only; owner any client), audit|phase2-mirror|Done|
|P2-06|Chat answering for mirror-enabled client: product/pricing/package/feature/service questions return unified answer (answering pipeline, skip stale FAQ) + cards[] {type product/package/service,image,name,nameBn,price,comparePrice,planType,features,featuresBn,ctaUrl,slug,tagline...}; package CTA = siteBase + /packages/{productSlug}; BN/EN|phase2-mirror|Done|
|P2-07|FAQ/process/contact/why-us from site-settings snapshot (allowlisted keys only, pipe-delimited parsed); no snapshot -> master fallback (existing seed/pipeline)|phase2-mirror|Done|
|P2-08|Quick presets WebCraft business type seeded (products, pricing, chatbot demo, school, apartment, contact; URL action where suitable) + own-client preset migration from previous seeded set|phase2-mirror+preset-lines-orbit|Done|
Licence keys added in Phase 2: none.
Phase 2 counts: 8 rows — 8 Done, 0 Partial, 0 Pending. Tests:
phase2-mirror 61 (mock WebCraft API: sync/memory/cards, hash-diff unchanged,
price-change 500->550 quoted, 503 snapshot served + degraded status,
dashboard URL change -> 650 from new base, SSRF/list-only guards, owner+portal
status/sync-now, card answers BN/EN, FAQ/process/contact snapshot, master
fallback pre-snapshot, poll due-check, WebCraft presets) + full existing
suites (all pass except pre-existing documented v44-stub/v45-transcript);
tsc clean; prisma validate ok; no migration. Licence keys added: none.
Not pushed (coordinator pushes).

## Phase 2 reconciliation + FULL LIVE TEST (26 Dec 2026, no licence keys, pushed with this commit)
| # | Feature | Test | Status |
|---|---|---|---|
|P2-R01|Frontend reconciled to exact backend contract: canonical keys mirror_enabled/mirror_public_api_base/mirror_site_base_url/mirror_package_link_template/mirror_sync_interval_minutes/mirror_max_cards/mirror_*_path/mirror_display_name_map (was mirror_base_url/mirror_link_base_url/mirror_settings_path/mirror_display_mapping + missing template/max-cards = duplicate assumed fields + unknown-key save); alias-tolerant read kept, backend key preserved; display mapping line format RAW=Display\|বাংলা read/encode; status snapshotServed/lastSuccessAt/counts incl cards+site-settings/created+updated+removed; sync primary POST .../mirror/sync, sync-now 404 fallback; cards featuresBn zipped + tagline/demo/highlighted rendered|test:mirror 28/28 + FE logic vs REAL registry payload (13 fields, 0 assumed, exact savePayload)|Done|
|P2-R02|Embed widget.js renders cards[] safely (widget 6.2.0): stream meta/done + non-stream fallback capture, React-text only, safe http(s)/same-site URLs, image/price/compare/plan/features BN-EN/CTA/demo/highlighted; sources links sanitised|build:widget 260KB, served /embed/widget.js 200, stream meta+done cards live|Done|
|P2-R03|Live-found fixes: BN CTA-sentence nameBn rejected; product synonyms name/slug-only (apartment query 6 mixed -> 2 exact); mirror-cards-v2 fingerprint so card-builder fixes refresh snapshot|phase2-mirror 62 + live re-ask|Done|
|P2-L01|FULL LIVE: fresh PostgreSQL 16 temp cluster, all migrations applied, backend prod 5400, frontend prod 3400 (NEXT_PUBLIC_CHATBOT_API_URL=http://localhost:5400), own client webcraft-chatbot seeded mirror-enabled, REAL https://api.webcraft.com.bd/api sync state ok counts products22/services4/portfolio7/testimonials2/team1/site-settings5 cards26 created41, re-sync unchanged41|live script|Done|
|P2-L02|Chat BN+EN live cards/prices/links: products 4, pricing 6, chatbot EN 4 (Starter ৳500/mo cmp1000, Standard 999, Premium 1999, Owner ৳10,000), chatbot BN 4 (৳৫০০/মাস BN features), school BN 4 (700/mo,1500/mo,30k,40k), apartment 2 exact, elite BN 6, contact/process from snapshot, presets 6 in public-config (products/pricing/chatbot-demo open-link/school/apartment/contact), stream cards|live script|Done|
|P2-L03|Dashboard URL change proof: section save mirror_public_api_base -> local mock (MIRROR_ALLOW_PRIVATE_URLS test-only) + max_cards/display map, sync ok, bot quoted mock ৳650; mock products 503 -> sync degraded snapshotServed=true lastError HTTP 503 counts/cards preserved, bot still ৳650; restore real base -> sync ok cards26, bot back to ৳500|live script|Done|
|P2-L04|Portal live: portal user created, forced password change, GET /api/portal/mirror/status 200 ok cards26, registry section mirror 13 exact keys, POST /api/portal/mirror/sync 200 unchanged41; owner status/sync + registry 13 exact keys|live script|Done|
Licence keys added in reconciliation: none.
Finisher re-verification (26 Dec 2026, this commit): fresh PostgreSQL cluster on
5401, 14 migrations via `npm run build` (prisma generate + migrate deploy + tsc),
backend prod 5400 + frontend prod 3400, own client seeded, REAL
api.webcraft.com.bd sync ok (products22/services4/portfolio7/testimonials2/
team1/site-settings5, cards26), BN+EN products/pricing/chatbot(500)/school(700)/
apartment(1000)/elite(1000) cards with /packages/{slug} links, dashboard URL
change to mock quoted 650, mock 503 degraded+snapshotServed still 650, restore
real 500, portal status/registry/sync 200, presets products/pricing/chatbot-demo/
school/apartment/contact, widget 6.2.0 cards[] (rebuild byte-identical).
48/48 live assertions; all backend test:* suites pass (phase2-mirror 62);
frontend test:api + typecheck + lint (0 errors) + prod build pass.

## Phase 3 — Per-type presets + client URLs + preview/tap-test, BACKEND only (26 Dec 2026, no licence keys)
Plan: per-type preset sets ecommerce/informative/school/apartment/
webcraft-agency/generic with send-query/open-link/lead actions and
per-type URL placeholders; client URLs/public API base editable in the
dashboard with scheme-allowlist validation; preview tap-test.
Audit first: preset sets/actions/CRUD, mirror URL validation and
connector website/backend URLs already existed — gaps were open-link
missing from 5 of 6 sets (lead missing from webcraft), no URL
placeholders/resolution, URLs scattered over 3 editors (partial
connector save wiped routes), no preview/tap-test, credentials allowed
in preset/registry URLs.
| # | Feature | Test | Status |
|---|---|---|---|
|P3-01|Per-type sets ecommerce/informative/school/apartment/webcraft-agency (canonical webcraft, alias accepted)/generic, EVERY set send-query+open-link+lead, BN+EN; catalog with labels/aliases/defaults in preset view for the type picker|phase3-presets-urls|Done|
|P3-02|Per-type URL placeholders: ecommerce {websiteUrl}/shop, informative /services, school /admission, apartment /login, generic /, webcraft contact {websiteUrl}/contact (+real demo URL, +callback lead; untouched Phase 2 own seed migrates, owner edits kept)|phase3+phase2+master-data|Done|
|P3-03|Scheme allowlist open-link: https/http/tel/mailto/site-relative/{websiteUrl\|siteBaseUrl\|backendBaseUrl\|publicApiBase} template; javascript/data/ftp///host/credentials/unknown placeholder refused classified BN/EN; registry backend/AI/messenger URLs same credential/scheme rule|phase3|Done|
|P3-04|Placeholder resolution in public-config (url final + urlTemplate + urlResolved; unresolved degrades site-relative) against editable client URLs with domain/site fallbacks|phase3|Done|
|P3-05|Unified client-urls API owner+portal (staff writes, viewer reads): websiteUrl/backendBaseUrl/publicApiBase/siteBaseUrl partial edit, storage unchanged (connector + mirror rows, both-ways with mirror section), routes/preset/auth preserved, validate-before-write, explicit clear never resurrects defaults, audit|phase3|Done|
|P3-06|Client URL validation: website/backend http(s) no credentials no private/local (dev escape hatches only); public API/site base https public only (mirror rule); unknown field/empty refused CLIENT_URL_INVALID BN/EN|phase3|Done|
|P3-07|Preview endpoint owner+portal (viewer ok): draft or saved set, per-row errors never throw-first, lang-resolved tap effect per action, warnings disabled/unresolved-placeholder/lead-capture-off, unsaved clientUrls overrides, simulation boundary sideEffects all false|phase3|Done|
|P3-08|Tap-test endpoint owner+portal: saved presetId or draft presetLine, single simulated tap, 404 classified; no message/lead/URL-open/fetch|phase3|Done|
Licence keys added in Phase 3: none.
Phase 3 counts: 8 rows — 8 Done, 0 Partial, 0 Pending. Tests:
phase3-presets-urls 100 (pure sets/allowlist/resolution/preview +
owner/portal API client-urls/preview/tap-test/public-config/audit) +
preset-lines-orbit 92 + phase2-mirror 62 + webcraft-master-data 150 +
owner-update 62 + v6-settings-connection 26 + phase0 50 + smoke + cors
36; tsc clean; no migration. Frontend editor/preview UI is the
frontend phase (backend contract in API-CONTRACT Phase 3). Not pushed.

## Phase 3 integration — backend ↔ frontend reconciliation (26 Dec 2026, no licence keys)
Gaps found + fixed: frontend saved {siteUrl} presets the backend
rejected; public-config carried no clientUrls for the own-widget;
dashboard URL save wrote only mirror keys (connector websiteUrl could
stay stale); embed widget opened preset url unchecked.
| # | Feature | Test | Status |
|---|---|---|---|
|P3-I01|Canonical tokens {websiteUrl}/{siteBaseUrl}/{backendBaseUrl}/{publicApiBase}; aliases {siteUrl}/{apiBase} accepted on save/preview/tap-test/resolution, canonicalised on save (urlTemplate canonical); urlPlaceholders carry aliases[]|phase3 108|Done|
|P3-I02|public-config clientUrls{websiteUrl,siteBaseUrl,backendBaseUrl,publicApiBase,siteUrl,apiBase} resolved values; preset url final + urlTemplate + urlResolved|phase3 + live|Done|
|P3-I03|client-urls aliases: siteUrl writes websiteUrl+siteBaseUrl together, apiBase/mirror keys map to fields, alias-vs-canonical conflict refused; view/resolved carry siteUrl/apiBase|phase3|Done|
|P3-I04|Widget 6.3.0: tap re-resolves urlTemplate against public-config clientUrls, scheme guard https/http/tel/mailto/relative only (javascript/data/// never opens)|build:widget + live bundle check|Done|
|P3-L01|FULL LIVE fresh PostgreSQL 16 :5401, 14 migrations, backend prod :5400, frontend prod :3400 (API URL baked): each business type (ecommerce/informative/school/apartment/webcraft/generic) applied via frontend dashboard save plan (unified client-urls + registry presets), reload canonical, public-config chips resolved + clientUrls shape, own-widget logic resolved, tap-test every chip, preview alias+unsaved override; dashboard URL change -> widget immediate, connector routes/backendBaseUrl + other mirror row preserved; javascript preset/client-url/preview rejected, saved set unchanged; embed widget.js 6.3.0. 104/104 live assertions|live E2E script|Done (local)|
Licence keys added in Phase 3 integration: none. All backend test:*
suites + smoke pass (phase3 108, preset-lines 92, phase2 62,
master-data 150, answering 90, offline 93, phase0 50, cors 36, …);
tsc clean; no migration.

## Phase 4 — Portal completeness: inbox, channels, memory documents (26 Dec 2026, backend, no licence keys)
Rows 21/40/51/52/53/6 (+22 lead handling) of the comprehensive checklist.
Additive migration `20261226000000_phase4_lead_note` (`leads.note`).
| # | Feature | Test | Status |
|---|---|---|---|
|P4-01|Inbox tabs leads/conversations/unanswered: search+status filters, page/pageSize, filtered total + tenant counts (unanswered=open), classified BN/EN bad tab/status, tenant isolation|phase4-portal|Done|
|P4-02|Lead detail + PATCH status (validated)/assignedTo/note (CONTACTED stamps lastContactedAt, viewer 403, foreign 404) + tenant-scoped CSV export (formula-guarded)|phase4-portal|Done|
|P4-03|Conversation thread by sessionId chronological + messageCount/truncated, foreign 404|phase4-portal|Done|
|P4-04|Unanswered→FAQ candidate approval flow (answer optional/needsAnswer, idempotent per question, handled + count drops, audit)|phase4-portal|Done|
|LEARN-01|Learning loop: unknown question queues (deduped, occurrenceCount); owner+portal answer-and-learn POST .../unanswered/:id/answer {answer} → APPROVED FAQ + published indexed memory + resolved + audit in one step (typed answer = approval, no second approval); re-answer updates in place; tenant isolation/viewer/empty-answer refusals; next same/similar question uses stored answer answering.kind=faq (saved-FAQ badge)|unanswered-learn 25/25 + phase4/answering/phase6|Done|
|P4-05|Portal channels status FB+WA: connected, masked page/number, webhook url+status, lastTest/lastEvent, licensed+gate+cap, NO secrets in any response|phase4-portal|Done|
|P4-06|FB/WA connect (staff, feature-gated chatbotMessenger/whatsappChannel, AES-GCM token at rest, FB webhook subscribe best-effort reported) / disconnect (token cleared) / test = real Graph identity call, classified token/unreachable/graph errors persisted, no fake success|phase4-portal (mock Graph)|Done (mock-proven; real Page/number = Phase 5)|
|P4-07|Memory document upload multipart txt/md/csv/json/pdf/docx ≤5MB classified type/size/no-text, entry+chunks indexed published-searchable by default, list paginated+counts, delete, reindex, foreign 404|phase4-portal|Done|
|P4-08|Website sources manager: list with progress (run status/pages/chunks/errors/lastFetch), POST {url} start crawl 202 (wait=true awaits), refresh, delete; approved-domain/SSRF unchanged|phase4-portal (local site)|Done|
|P4-09|Memory counts/pagination backend totals correct >500 (memory list, documents, knowledge ?page, stats groupBy/count)|phase4-portal (520 bulk)|Done|
|P4-10|Canonical install snippet single generator: dashboard always carries install+installSnippet, install-snippet endpoint, owner create/rotate/embed, own-client — data-chatbot-key + data-api-url matching embed auto-mount|phase4-portal|Done|
Licence keys added in Phase 4: none. Tests: phase4-portal 76 +
all backend test:* suites + smoke pass; tsc clean.
Finisher 26 Dec 2026 (reconcile + FULL LIVE, LOCAL ONLY — owner: no push until end of all remaining phases): frontend aligned
to backend canonical lead statuses NEW|CONTACTED|CONVERTED|CLOSED
(conversations active|closed|archived, unanswered
open|resolved|handled|ignored; unknown preserved, BN/EN labels),
5 MB upload cap + type guard, canonical snippet
data-chatbot-key+data-api-url="{base}/api" only, masked channel
ids display-only, object lastMessage/occurrenceCount/conversion
status shapes; backend blank-token reconnect keeps saved token for
the same Page/number only. FULL LIVE fresh PostgreSQL :5401, 15
migrations (incl. phase4 lead note; prisma generate in build),
backend prod :5400, frontend prod :3400 (API URL baked): owner
create (chatbotMessenger+whatsappChannel), portal login, seeded
lead/conversation/unanswered, inbox tabs/search/pagination, lead
detail/patch/CSV, thread, unanswered->FAQ candidate, channels
connect/test/disconnect vs mock Graph (bad token classified),
document txt upload searchable via test-bot + chat, documents
pagination/search, website crawl progress/refresh/delete, canonical
snippet in dashboard payload + frontend bundle — 71/71 live
assertions. Real Meta = Phase 5.

## Phase 5 — Channels live backend (26 Dec 2026, LOCAL ONLY, no push, no licence keys)
Rows 68 + 89 of the comprehensive plan + stock/email/parity. Mock Meta
Graph + mock push service + mock SMTP + mock shop; real Page/number/
browser/App Review = owner live steps.
| # | Feature | Test | Status |
|---|---|---|---|
|P5-01|Web-push sender node:crypto only: VAPID ES256 JWT, RFC8291 aes128gcm encryption, TTL/urgency/topic, https-only (loopback http for mocks), timeout|phase5 decrypt+JWT verify|Done (mock-proven)|
|P5-02|Lead + unanswered push fan-out: owner all clients, portal bound client only, 404/410 prune, delivery/failure stamps, POST /api/push/test, config senderReady|phase5|Done (mock-proven)|
|P5-03|Stock alert real send: email SMTP / WhatsApp template-or-24h / Messenger session, staff push heads-up only, pending-disabled/no-provider/failed, attempt stamps, retry|phase5 (mock SMTP+Graph)|Done (mock-proven)|
|P5-04|FB moderation settings per client (spam/abuse/link/phone/competitor × off/approval/hide/delete, word lists, registry Channels section, platform defaults, own-domain link exempt, complaint ≠ abuse)|phase5 pure+HTTP|Done (mock-proven)|
|P5-05|Moderation queue+audit+decisions approve/hide/delete/restore(unhide), Graph failure stays failed+502, deleted restore 409, viewer 403, cross-client 404|phase5 mock Graph|Done (mock-proven; real Page needs pages_manage_engagement + App Review)|
|P5-06|Per-client FB order+photo parity + complaint priority + cap message; WhatsApp order (buttons) + photo (media download) parity; shared order-flow, client shop context, honest lead fallback|phase5 mock Graph/shop|Done (mock-proven)|
|P5-07|Email delivery status log (invite/lead/alert/test/stock-alert, masked recipient) + owner/portal list endpoints + email-status summary|phase5 mock SMTP|Done (mock-proven)|
|P5-08|Migration 20261227000000 additive (push stamps, stock attempt columns, fb_comment_moderation, email_deliveries); README/API-CONTRACT/.env.example sync|fresh PG16 migrate deploy 16/16, prisma validate, tsc|Done|
|P5-09|Finisher dashboard aliases (Channels/phase5-alias.ts): owner `/api/dev/clients/:id` + portal `/api/portal` comment-moderation GET/PUT (global off/approval/auto + 5 frontend rules <-> canonical per-rule modes, snapshot preserves actions, canonical edits win), queue pending-only + approve=execute/reject=keep, audit decided-only + restore (deleted 409, Graph 502 classified), owner channels mirror + checkedAt, stock-alerts/status (failed inside pending), GET /api/push/status + scoped push test (portal test = portal devices only; owner+clientId = owner+that client) with ok/sentCount/lastTestAt|phase5-channels G2 + phase5-dashboard-live|Done (mock + fresh-DB live)|
Licence keys added in Phase 5: **none** (rides chatbotMessenger /
whatsappChannel / chatbotStockAlerts / chatbotImageSearch).
Tests: phase5-channels 86 + all test:* suites + smoke pass; tsc clean.
Finisher LIVE (26 Dec 2026, LOCAL ONLY, NO PUSH): fresh PostgreSQL 16
on 5401, 16 migrations, backend prod 5400, frontend prod 3400 (API URL
baked), mock Meta Graph/push/SMTP/shop — tests/phase5-dashboard-live.mjs
36/36 (client cmy3f0d810001zsawjjyheyae / ck_MezXafCqweZclIc1zy9VDSny):
FB/WA connect, channel status both scopes, approval queue via signed
webhook -> approve hide -> audit -> restore, reject keep, auto
hide/delete + deleted-restore 409, counts, 11 fb.moderation.* audit
rows, push status/test both scopes, stock send notified + SMTP-reject
stays pending (notified=false in DB), frontend / /owner /portal 200.
Gaps (owner live): real FB Page message/comment + moderation permission/
App Review, real WA session+template, real browser push receipt, real
SMTP inbox, Dokploy deploy of migration. No SMS provider bundled.

## Phase 6 — Answering quality loop (26 Dec 2026, LOCAL ONLY, no push, no licence keys)
Locked answering process unchanged (clarify/none now log-only for the
funnel, never candidate FAQ; golden runs skip learning).
| # | Feature | Test | Status |
|---|---|---|---|
|P6-01|Analytics owner+portal: thumbs accuracy/coverage, avg confidence+buckets+low-confidence, unanswered funnel (asked/answered/faq/clarify/none, unanswered open/resolved/occurrences/top), clarify rate, FAQ candidate/approved/disabled/rejected+ready/stale/expired/duplicate counts, synonym counts, usage vs cap + rollup, 30d trend, period days|phase6-quality|Done|
|P6-02|Own-key cost visibility per client: provider/model, keySource client-own/platform/none, estimated AI calls/tokens (pipeline-shape estimate, labelled), estimated amount ONLY with caller rates, billedByUs false, key never returned; owner cross-client overview rows+totals|phase6-quality|Done|
|P6-03|FAQ bulk approve/reject/disable/enable by ids or where{status,promotionReady,search}, max 100, per-id results, empty where = no-op, viewer 403, audit|phase6-quality|Done|
|P6-04|Duplicate warning detection: create/update/list duplicateWarnings (exact/high/similar, answer similarity, merge suggestion, non-blocking) + GET faq/duplicates pairs|phase6-quality|Done|
|P6-05|Synonyms search/filter (search/status/language/source/canonical) owner+portal + synonyms/summary counts|phase6-quality|Done|
|P6-06|Golden sets 50/type x ecommerce/informative/school/apartment/webcraft/generic (25 topics EN+BN, seeded kind+keyword expectations) + catalog endpoint|phase6-quality|Done|
|P6-07|Golden runner through locked pipeline (skipLearning, concurrency 3, limit/custom questions), stored report golden_set_runs + migration 20261228000000, accuracy/avgScore/byTopic, runs list/get tenant-isolated|phase6-quality|Done|
|P6-08|Wrong -> FAQ/synonym/knowledge fix suggestions; apply endpoint saves candidates only (FAQ needs written answer), viewer cannot run/apply|phase6-quality|Done|
Licence keys added in Phase 6: **none**.
Tests: phase6-quality 91 + answering 90 + phase4 76 + phase5 86 + smoke; tsc clean; prisma validate ok.

## Phase 7 — Install surfaces, BACKEND/widget half (26 Dec 2026, LOCAL ONLY, no push, no licence keys)
Rows 61/62/63/80/81/86 of the comprehensive checklist. Frontend PWA polish
(precache/update prompt/offline retry/mobile nav/Playwright CI) is the
frontend phase, not this repo.
| # | Feature | Test | Status |
|---|---|---|---|
|P7-01|Embed duplicate guards: duplicate script include ignored (first window.ChatbotWidget wins), duplicate mounts ref-counted/idempotent (auto-mount + Next component + StrictMode = one host/launcher), unmount only at zero, stray host reused, state() diagnostics, no SW on client origin|phase7-install (bundle in fake DOM, script run twice)|Done|
|P7-02|Script attrs: canonical data-chatbot-key+data-api-url auto-mount; data-language/data-default-language, data-show=false loads without mounting, data-title/greeting/primary-color; bare-origin apiUrl normalised to /api|phase7-install|Done|
|P7-03|Next/React install guards: copy-one-file ChatbotEmbed (widget/ + store-integration/, identical) and @webcraft/chatbot-widget — show=false loads nothing, toggle back mounts, duplicate components one widget, bare-origin apiUrl, load failure silent|phase7-install (source+bundle contract)|Done|
|P7-04|Language end-to-end: normalise bn/bn-BD/bangla/en/en-US, prop/script/server-config, config refetch on prop change, voice follows config until toggled, language sent with stream/message/action/photo; image-search explicit language wins over caption|phase7-install|Done|
|P7-05|Cards/photo/history parity fallback (backend widget): stream done + non-stream fallback + action + photo replies all keep cards/sources/recommendations/actions/checkout/quick/session; GET /api/chat/history tenant-scoped restore (cards+quote, foreign=empty, read-only) and widget restores only while untouched|phase7-install|Done|
|P7-06|SDK chatbot-server 6.4.0: clientSecret (config+CHATBOT_CLIENT_SECRET) as x-chatbot-client-secret, verified secret satisfies domain allowlist incl. strict no-Origin, wrong/revoked 401 classified; frontendUrl (config+env) portalSsoUrl on frontend origin, throws without it (never backend base); history()+embedSnippet(); shipped dist/ (gitignore exception + prepack build)|phase7-install (dist import + live local server)|Done|
|P7-07|CLI 6.4.0: init script = canonical one-liner byte-shape, next/react = self-contained component (no private package needed) + env/notes with domain prerequisite; ping live = health + embed bundle + public-config with classified refusal, exit codes|phase7-install (init temp dirs + ping vs local server)|Done|
|P7-08|Canonical snippet + README truth: one snippet shape in portal/owner/own-client/CLI/SDK/README; install <5min section with domain prerequisite stated, private-package truth (copy-one-file path), NEXT_PUBLIC rebuild warning; widget 6.4.0 everywhere; env sync incl. CHATBOT_CLIENT_SECRET|phase7-install + v7 env sync|Done|
Licence keys added in Phase 7: **none**.
Phase 7 counts: 8 rows — 8 Done, 0 Partial, 0 Pending (backend/widget half).
Tests: phase7-install 80 (real headless Chromium fresh-HTML duplicate/show/
refcount/history-card, SDK dist live local, CLI init+ping live, guard/history
units) + typecheck + smoke + phase4 76 + phase2 62 + phase3 108 +
preset-lines 92 + owner-model 51 + cors 36 + v54 + v7 85 + phase5 86 +
phase6 91 + answering 90; build:widget 6.4.0 (263 KB) + build:packages;
npm pack dry-run both packages include dist. Not pushed (owner: push once
at end). Licence keys added: none.

## Phase 8 — Scale/security hardening, BACKEND (26 Dec 2026, LOCAL ONLY, no push, no licence keys)
| # | Feature | Test | Status |
|---|---|---|---|
|P8-01|Durable webhook dedupe: envelope (webhook_events) + per-event FB comment/message + WA message claims (clientKey-scoped keys) + legacy env-FB claims; failed delivery reclaimable, processed dedupes; payload secret-redacted + size-capped; 30d cleanup|phase8 restart simulation (memory cleared, DB rows remain)|Done|
|P8-02|Durable owner-token revocation: revoked_tokens (hash only, additive migration 20261229000000), owner routes DB-check, other guards 30s cache refresh (startup + REVOCATION_CACHE_TTL_MS)|phase8 logout->401, cache-clear+refresh->still 401|Done|
|P8-03|Durable rate buckets: public per-(client,IP) atomic DB increment (window in unique key), owner dev-login + portal portal-login lockouts in rate_limit_buckets; in-memory fallback only on DB failure|phase8 bucket restart/window/isolation + lockout restart|Done|
|P8-04|Strict domain default: DOMAIN_ALLOWLIST_STRICT unset = strict in production, relaxed in dev; verified client secret satisfies allowlist; explicit false opts out (warned)|phase8 guard prod/dev/opt-out|Done|
|P8-05|CORS prod warning + startup security warnings (CORS unset/*, TRUST_PROXY=true, strict opt-out, LICENSE_MODE, plain DEV_PASSWORD) in startup log + /api/dev/system securityWarnings|phase8 warning units|Done|
|P8-06|Audit pagination/filters: canonical page/pageSize/q/action/actorType/clientKey + legacy limit/search aliases (canonical wins), actionPrefix/entity/from/to, q over action/entity/entityId/actorType/actorId/clientKey, data array + total/page/pageSize/counts/pagination; metadata redacted on write+read|phase8 audit HTTP|Done|
|P8-07|Client list pagination/search: canonical page/pageSize/q/status/mode (insider/outsider/legacy) + legacy limit/search aliases (canonical wins), counts KPI {total,returned,active,insider,outsider,legacy,capRisk,missingDomain} over filtered set, q over name/clientKey/businessType/shop URL/domain substring/portal email, session counts scoped to page keys, secret hash never returned|phase8 500-client seed/list/search/filter/counts/perf|Done|
|P8-08|Secrets grep/redaction: audit metadata, registry drafts (deep nested), webhook payloads, memory-audit reads redacted; README/API/.env.example/connect samples grep clean each run|phase8 redaction + sample grep|Done|
|P8-09|Single-instance constraint removed for dedupe/revocation/rate/lockout; remaining per-instance items documented (schedulers interval=0 on extras, flow state, OAuth nonces, activity log, <=30s caches) in README Phase 8|phase8 docs assertions|Done|
|P8-10|XFF spoof/trust proxy: TRUST_PROXY default 1 hop, trusted req.ip only (never raw x-forwarded-for/-proto) for rate/lockout/audit/base-url|phase8 spoofed-prefix lockout + clientIp unit|Done|
|P8-11|Cross-client isolation: dedupe keys, rate buckets, client secret, domain allowlist, audit clientKey filter all client-scoped|phase8 isolation sections|Done|
Licence keys added in Phase 8: **none**.
Tests: phase8-scale-security 90 (mock DB + restart simulation + 500-client
seed/list/search/filter/perf + XFF spoof + isolation + secrets grep) +
ALL test:* suites + smoke pass; tsc/prisma validate clean. LIVE fresh
PostgreSQL 5401 (db chatbot_phase8, 18 migrations incl. phase8), backend
prod 5400 NODE_ENV=production, 500 clients seeded: list page1 100/total500
in ~0.1s, search needle=1 (sessions 30), audit actionPrefix total15
metadata redacted, CORS+plain-password startup warnings, strict no-Origin
403 / allowed 200, rate limit 200/200/429, webhook replay = 1 row,
logout->401, XFF-spoof lockout 429; after RESTART revoked token 401,
lockout 429, rate bucket 429, webhook replay still 1 row. Canonical
frontend params page/pageSize/q/status/mode + audit
action/actorType/clientKey with total+counts verified. Not pushed.

## Correction round — live WebCraft mirror failures, BACKEND (26 Dec 2026, no licence keys, NOT pushed)
| # | Feature | Test | Status |
|---|---|---|---|
|C-01|Business-type routing guard: webcraft/agency/informative/school/apartment/mirror clients never route to shop catalogue/flash/coupon/cart/stock/delivery; mirror-first list/offers/pricing/entity, knowledge pipeline (nonShop: no live shop search/product index/flash routes) or honest lead offer|correction-mirror|Done|
|C-02|List prompts (BN products+services, Show me products, ki ki ponno ache, পণ্য দেখান, show me all products) return mirror product/service cards; What offers are running = current package offers/prices, discounted first|correction-mirror|Done|
|C-03|Per-message language/script: clear English/Bengali/Banglish signal beats widget-supplied language + sticky; Banglish replies in Roman Bangla (replyScript en/bn/banglish, language stays bn/en); ambiguous yes/name keeps previous script|correction-mirror|Done|
|C-04|Fuzzy core-word expansion + Banglish synonyms (cahtbot/sotre/waver/packege, ponno/seba/dam/kinte) in keyword extraction, mirror topics and intent routing|correction-mirror|Done|
|C-05|Session context: lastEntity/lastTopic/pendingLeadOffer — elite store only narrows, tell me more about this uses last entity, yes. after offer continues lead capture, take-it/kinte-chai captures name (incl. "my name it Towfiq"), phone optional, lead created/updated on contact|correction-mirror|Done|
|C-06|Contact verification: is-this-number-correct checked against mirrored site-settings contact (phone/email, +880 normalised), yes/no with published source; domain payer answered only from mirrored data, else honest unknown + lead offer, no cards|correction-mirror|Done|
|C-07|Sources deduped/capped (<=4, only used/relevant), cards deduped by id, tagline==name cleared (no duplicate title/subtitle), entity/one-time card filtering, discount/waiver polite current-offer + custom-quote lead, no unauthorized discount|correction-mirror|Done|
Licence keys added in correction round: **none**.
Tests: correction-mirror 93 (exact prompts, mock mirror, no AI, widget language bn forced) + phase2-mirror 62 + answering 90 + phase3 108 + preset-lines 92 + master-data 150 + phase4 76 + phase6 91 + smoke + phase5 86 + phase7 80 + phase8 101 + owner-model 51 + elite-catalog 89 + cors 36 + v48 + v53 + v47 + v49 + v6-memory; tsc clean. Not pushed (coordinator pushes once).

Final combined live test (26 Dec 2026, correction round): embed widget
rebuilt 6.4.0 (display guards/sources/cards dedupe, WhatsApp voice bar,
footer language switch, quick-row prev/next verified in bundle +
test:widget-display 34). FULL LIVE fresh PG 5401 (18 migrations),
backend prod 5400, frontend prod 3400 (API baked): exact owner prompt
sequence BN/EN/Banglish products, offers, e-commerce, one-time packege,
elite sotre only, domain payer, number correct, webcraft, school er
jonno, cahtbot, kinte chai, large waver, yes, Towfiq+phone — no
catalogue/shop/flash/coupon language, language/script match, cards +
sources deduped/capped, lead persisted; learning loop unknown ->
unanswered queue -> Save & learn (approved FAQ) -> re-ask exact taught
answer (fix: "available"-only taught answers reuse, no Saved-FAQ label
in no-AI fallback); home/owner/portal 200, served /embed/widget.js
guards present — 113/113 live assertions. Backend ALL test:* pass
(correction 100, unanswered-learn 25, widget-display 34, phase2 62,
answering 90, phase6 91, phase8 101, master-data 150, preset-lines 102,
rest as listed) + smoke, tsc clean. Stray .js none, secrets scan clean.
Licence keys: none.

## Correction round 2 — lead separate/support/Banglish/public URL types, BACKEND (26 Dec 2026, no licence keys)
| # | Feature | Test | Status |
|---|---|---|---|
|C2-01|Lead name/phone separate messages after support/yes./take-it: "Name: Towfiq" then "Mobile; 016…" (also name,phone one message, my name it Towfiq); saved confirm name+phone, lead persisted, never generic help|correction-round2 + live|Done|
|C2-02|support / I need support gives real mirrored contact (phone+email) + optional name/phone lead offer|correction-round2 + live|Done|
|C2-03|Banglish "chatbot somporke bolo" Roman Bangla reply (replyScript banglish, no Bengali script, chatbot cards only, product-detail data used)|correction-round2 + live|Done|
|C2-04|Dashboard-editable public API URL types each own source/status/memory+index: products, product-details {slug}, services, service-details {slug}, site-settings, about, terms, policies, faq (defaults /site-settings/public), categories (default blank), portfolio/testimonials/team; path or full https URL, list/page/detail shape + SSRF validation; status {path,status,count,lastSyncAt,error,url} + sourceUrls; edited URL refresh re-answers from new source|correction-round2 + live|Done|
|C2-05|Duplicate card titles/tagline==title/sources deduped in backend payload|correction-round2 + live|Done|
Licence keys added in correction round 2: **none**.
Tests: correction-round2 85 + correction 100 + phase2-mirror 63 + ALL
test:* suites + smoke pass, tsc clean. INTEGRATION LIVE (26 Dec):
fresh PostgreSQL 5401 (18 migrations), backend production 5400,
frontend production 3400 (API baked 127.0.0.1:5400), mock public API:
50/50 live assertions — registry defaults every URL type, sync state ok,
per-type endpoints ok with counts (products 4, product-details 2,
services 1, service-details 1, site-settings 2, about 1, terms 1,
policies 2, faq 1; categories 2 after edit), terms/privacy/about from
memory, Banglish, dedupe, support + 4 lead sequences persisted
(inbox tab + DB rows), edited about path/full terms URL refresh
(About-v2/Terms-v2), categories answer, memory storage 200;
frontend /, /owner, /portal 200, CORS preflight 204.

|FONT-01|Owner fonts (26 Dec 2026): script-aware widget title (Nunito English / Galada Bengali only); Nunito + Noto Sans Bengali widget body/UI, host fonts blocked; Google Fonts preconnect+stylesheet injected once (data-chatbot-fonts), bundle rebuilt|widget/ChatWidget.tsx, public/embed/widget.js|test:widget-display 41/41, tsc, headless host page font link inserted|Done|

- Widget display correction (26 Dec): header/footer Galada chrome, body Nunito/Noto; avatar each turn; Sources hidden, one reference link when useful; safe **bold**/bullets/links in replies. Screenshot + widget-display 48/48. Licence keys: none.
- Swipe-to-reply (26 Dec): Messenger-style pointer drag (touch/mouse/pen) on embed bubbles — reply disc reveals behind bubble, arms pink at 52px with haptic tick, rubber-band resistance, spring-back release, quoted composer + replyTo send context; vertical scroll wins (pan-y), links/buttons never drag, long-press + hover ↩ kept, reduced-motion snaps. Live Chromium mock host: mid-drag transform/icon armed, quote bar, replyTo body, touch pointer, reduced motion PASS; screenshot/video ~/workspace/chatbot-swipe-reply/. widget-display 52/52. Licence keys: none.
- Swipe additions (26 Dec): avatar at message start/top; any mirror package/product card + shop product card swipe-replies with entity context (replyTo.entity type/id/slug/productSlug/name/price/plan/url validated, session lastEntity/contextProduct set, mirror narrows to swiped card, AI quote line names exact entity, history preserves); name/phone lead prompts BN/EN/Banglish no optional wording (implicit); composer textarea Enter=line break, auto-height 5 lines then scroll. Live Chromium: avatar top diff 2px, Enter newline not send, height cap, card swipe quote + entity body PASS. Licence keys: none.
- Composer scrollbar + Enter reversal (26 Dec, owner): embed composer grows to 5 lines with NO scrollbar; past 5 lines it scrolls inside and a very thin 4px scrollbar appears (.composer-scrollable; border-box height fix — box no longer "scrolls" 2px on one line). Enter=send, Shift+Enter=line break (supersedes Enter=line break above; IME-composition Enter never sends). Client portal leads verified for every client (tenant-scoped /api/portal/inbox, no licence/feature gate; leads = inbox default tab) — nav/heading renamed "Leads & Inbox" in frontend. Widget rebuilt. Licence keys: none.
- Reply button removed (26 Dec, owner): no visible ↩ button/icon on any answer or product/package card in the embed widget; swipe-right (mouse/touch/pen) + long-press gesture/animation and the transient swipe disc remain, quoted composer unchanged. Licence keys: none.

## Own-client lead forwarding to WebCraft, BACKEND (26 Dec 2026, no licence keys)
| # | Feature | Test | Status |
|---|---|---|---|
|WLF-01|Only the platform's own client (`webcraft-chatbot`, OWN_CLIENT_KEY env CHATBOT_OWN_CLIENT_KEY/OWN_CLIENT_KEY default) forwards leads to POST https://api.webcraft.com.bd/api/contact (WEBCRAFT_LEAD_API_URL override); payload name/email/phone/projectType=interest/message>=10/utmSource=chatbot/landingPage; other clients never forward, portal lead always saved first|webcraft-lead-forward|Done|
|WLF-02|Proper summary in message/projectType: interest/product/package, contact name/phone/email, language (en/Bangla/Banglish), source page (query/hash stripped)/domain/channel/source tag, cautiously inferred intent+urgency, recent sanitised conversation turns (phone/email/secrets redacted, capped); chat passes history+script+channel+pageUrl (body pageUrl or Referer/Origin)|webcraft-lead-forward|Done|
|WLF-03|Endpoint needs valid email + name>=2: phone-only/invalid-email/short-name leads never sent, never a fake email — durable BackgroundJob queue type webcraft.lead.forward, dedupeKey per lead, status/reason/error stored in payload, awaiting recheck hourly (90-day close), later email+name update sends the same job once|webcraft-lead-forward|Done|
|WLF-04|Email leads send immediately (background attempt, chat reply never blocked); failure queues retry backoff 1m/5m/15m/1h/6h max 5 attempts, retry processor/scheduler (WEBCRAFT_LEAD_FORWARD_INTERVAL_SEC default 60, stale-running reclaim, fresh lead re-read, deleted lead cancels); success marks job done with sent status/httpStatus in payload|webcraft-lead-forward|Done|
|WLF-05|No duplicates: same-contact lead update never re-forwards (contact fingerprint); new contact info (added phone/email/name) re-arms the same deduped job row and re-forwards once|webcraft-lead-forward|Done|
|WLF-06|Portal lead note/summary: short summary stored in lead.note [chatbot-summary] block on create/update when conversation context supplied (all clients), staff note text outside markers preserved, total <=2000 chars|webcraft-lead-forward|Done|
|WLF-07|Safety enablement: forwarding on in production by default, WEBCRAFT_LEAD_FORWARD_ENABLED true/false forces, WEBCRAFT_LEAD_API_URL set also enables; off in dev/tests so real leads never post by accident; .env.example/README/API-CONTRACT documented|webcraft-lead-forward|Done|
Licence keys added in own-client lead forwarding: **none**. No migration (background_jobs + leads.note already exist).
Tests: webcraft-lead-forward 75 (mock fetch, fake prisma) + tsc clean.
- Phone-only save keeps the lead ask open carrying name+phone (26 Dec integrated): a later email-only message ("my email is …") merges into the same lead (name never overwritten by the email label) and the queued forward then sends once. correction-mirror 102.
INTEGRATED LIVE (26 Dec): fresh PostgreSQL 5401 (18 migrations) + backend production 5400 + frontend production 3400 + mock WebCraft contact/mirror (5499, validates email + name>=2 like the real endpoint): 28/28 — webcraft lead summary forwarded (interest/contact/language/source/intent/urgency/recent turns, projectType, utmSource=chatbot), phone-only lead queued not sent/no fake email, later email sends it once, other client lead portal-inbox only with no forward job; frontend /, /owner, /portal 200. Headless Chromium widget 17/17: embed + own fallback composer (1-line no scrollbar, capped 5 lines, scrollable past), Enter send/Shift+Enter newline, avatar each turn, bot/user avatar modals + pen profile localStorage, open locks host scroll, outside click closes + exact restore. ALL backend test:* (27 suites) + smoke pass, tsc clean; stray .js none, secrets scan clean. Licence keys: none.
- Host scroll lock (26 Dec, owner): open embed panel locks host page scroll (wheel/touch scroll the chat only, overscroll contained), click/tap outside panel+launcher closes, previous html/body overflow + scrollbar-compensation padding restored exactly on close/unmount. Licence keys: none.
- Avatar profile modal (26 Dec, owner): bot avatar (header + turns) opens client-aware bot/WebCraft summary (client title/greeting + Built by WebCraft); user avatar title আপনি (BN)/You (EN) opens modal with pen edit of name+bio (name+bio together max 20 words, counter+error), stored in localStorage per clientKey, shown in the modal only. Licence keys: none.

- Project backend-route presets (26 Dec 2026): School, Apartment, WebCraft, Real Estate, Ecommerce/Elite Store (elite-store; ecommerce alias), Generic REST, Knowledge-only, Custom; preselected by client businessType (config/view businessType+recommendedPreset); real-estate propertyList/detail/search, areaList, visitBooking + title/price/location/area/bedrooms/bathrooms/size/status fields + quick messages (properties/areas/price/book-visit/support/website). connector-presets 79, all backend suites, live fresh PG5401/backend5400/frontend3400 18/18. Licence keys: none.
- Custom connector routes (26 Dec 2026): Add new route name+example URL, URL format generator (nexasoft packages/retail-pos?tab=YEARLY -> /packages/{slug}?tab={tab}, slug/tab variables, GET, field mapping), selectable custom list enable/test/delete, preset preserves, memory crawl custom GET. connector-custom-routes 53, all suites, live PG5401/5400/3400 11/11. Licence keys: none.

## Parent licence summary + widget theme (26 Dec 2026, BACKEND+EMBED, no licence keys, NOT pushed)
| # | Feature | Test | Status |
|---|---|---|---|
|PL-01|Portal licenceSummary.parentLicence + dev ClientView.parentLicence (viewOf/env) one contract {applicable,isInsider,hasParentLicence,keyBound,chatbotFeature boolean\|null,status raw,displayStatus active\|suspended\|expired\|cancelled\|past-due\|trial\|not-connected\|not-applicable,mode,reason,validUntil,expired,daysRemaining,source{type,projectId,projectName,businessType,domain},lastPushAt,lastPushSource,syncError,renewalGuidance{action,text}}; insider=embedded, has=key hash bound, outsider/admin/env explicitly not-applicable|parent-licence-status|Done|
|PL-02|Insider push captures flat features as bookkeeping parentFeatures + parent identity (parentProjectId/Name, projectId/Name, productName) as parentSource without applying owner features/cap/domain; status-only push keeps snapshot, rejected push syncError surfaces, mode/key rebind clears snapshot; outsider identity keys ignored + nothing parent stored|parent-licence-status|Done|
|TH-01|Public config (/api/license/public-config + /api/config) theme {primary,accent,primaryColor,accentColor,businessType,source,primarySource,accentSource}; settings chatbot_primary_color/chatbot_accent_color (new, per-client, env CHATBOT_ACCENT_COLOR) > host site branding (site-master only, no cross-client leak) > business-type defaults (school green/blue not red/pink, WebCraft plum/pink); invalid colours rejected|widget-theme|Done|
|TH-02|Embed widget 6.5.0 icon/header/footer (+presets/links/focus/avatar/send) adopt theme via CSS variables, no fixed plum/pink, neutral pre-config fallback; host-page theme (meta theme-color/CSS vars incl. hsl triplet) only over business-type default; primaryColor/accentColor props + data-primary-color/data-accent-color win; bundle rebuilt|widget-theme + headless Chromium screenshots ~/workspace/chatbot-theme-evidence/ (school green/blue, WebCraft plum/pink, custom purple/amber, host-page teal/amber; DOM theme attrs verified)|Done|
Licence keys added in parent-licence + widget-theme round: **none**. No migration (bookkeeping JSON + settings key).
Tests: parent-licence-status 168 + widget-theme 51 + tsc clean (relevant regressions listed in delivery report).
|PL-03|Portal licence/dashboard/usage payloads: explicit clientMode insider/outsider/admin-only + licenceCommander/isInsider, ACTUAL owner cap monthlyMessageCap/capUnlimited/messagesThisMonth/remainingMessages from stored features (locked/expired still shows real cap, never Unlimited/0), features[] {group,valueType,included,active} owner-approved split; dashboard shopName/businessType/clientMode + usage cap actual|parent-licence-status + live|Done|
INTEGRATED LIVE (26 Dec 2026): fresh PostgreSQL 5401 (18 migrations), backend production 5400, frontend production 3400: insider school client (cap 500) created, parent pushes ACTIVE chatbot true/false, SUSPENDED, EXPIRED, ACTIVE restore — portal+owner parentLicence correct each state, owner features/cap untouched, cap 500 in licence+dashboard even locked/expired; outsider portal/owner not-applicable, cap 1000; public-config + /api/config school theme #166534/#2563eb not pink; frontend /, /owner, /portal 200 — 57/57 live assertions. Headless Chromium screenshots ~/workspace/chatbot-portal-evidence/ (portal dashboard+licence desktop/mobile, school widget green/blue) 16/16 DOM checks, no mobile overflow. Backend ALL 32 test:* suites + smoke pass (parent-licence 178, widget-theme 51), tsc clean. Licence keys: none.
