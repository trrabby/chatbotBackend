# API Contract — for the separate frontend (V7)

Backend base: same origin in production, port **5400** locally.
All JSON responses use `{ success: boolean, data?: …, message?: string }`;
every error is `{ success: false, message, code }` with a stable code
(`UNAUTHORIZED`/`FORBIDDEN`/`NOT_FOUND`/`INTERNAL_ERROR`/
`SERVICE_UNAVAILABLE`/…) — including unknown routes (404). CORS reflects
the request Origin with `Access-Control-Allow-Credentials: true` (never
`*` with credentials) and answers `OPTIONS` preflight on every route, so
frontend `credentials: "include"` calls work cross-origin; optional
`CORS_ORIGINS` restricts the reflected allowlist.
unless noted (webhooks, health, exports, SSE stream). **V7 changed no
route, method, or response shape** — only additive fields (dev-login
`user.id`/`user.role`) and the removals listed at the end. **Generic
backend root:** `GET /` and `GET /api` answer plain text only —
`Chatbot backend server is running at port 5400` (actual configured
port), no HTML. The separate frontend (`chatbotFrontend`, port 3400)
shows everything: public home `/`, Owner Console `/owner`, Client
Portal `/portal`. Backend `/admin`, `/portal`, `/setup` redirect to the
frontend when `FRONTEND_URL` (alias `CHATBOT_FRONTEND_URL`) is set, else answer a plain
pointer message. `/health` + `/api/health` stay JSON; `/embed/*`
widget script unchanged.

## Auth modes

| Caller | Credential | Notes |
|---|---|---|
| Owner/developer (human) | `POST /api/dev/login` {username,password} → Bearer token (8h, `x-dev-token` also accepted) | Env `DEV_USERNAME`/`DEV_PASSWORD_HASH`. Only human console login. |
| Client portal user | `POST /api/portal/login` {email,password} → Bearer session; or SSO `POST /api/portal/sso`; invite `POST /api/portal/invite/accept` | Roles owner/staff/viewer; multi-client picker after password verify. |
| Shop admin (integrated) | header `x-shop-jwt` | Verified against the shop; ADMIN/SUPER_ADMIN only; bound to its client. |
| Server service key | header `x-chatbot-admin-key` (or `x-admin-key` on channels/connector) = `CHATBOT_ADMIN_KEY` | **Server-to-server only — no human login UI (removed V7).** Fail-closed 503 when unset. |
| WebCraft | `Authorization: Bearer <licence key>` on `/api/internal/*` + `/api/platform/*` | Embedded = parent product project licence key (no separate chatbot key/project); standalone = own chatbot project key; admin-only = no key, pushes 403. Per-client hashed binding primary; WEBCRAFT_LICENSE_KEY env deprecated legacy fallback only. |
| Public widget | `clientKey` (+ domain allowlist/rate limit guard) | Never a secret; licence enforced server-side. |
| Meta webhooks | HMAC `x-hub-signature-256` + verify token handshake | Always fast 200; V7 durable idempotency dedupes exact retries. |

## Routes

### Public / widget
`GET /health`, `GET /api/health` · `GET /api/public/stats` ·
`GET /api/config` · `GET /api/license/public-config` ·
`POST /api/chat/message` · `POST /api/chat/stream` (SSE) ·
`POST /api/chat/image-search` · `POST /api/chat/stock-alerts` ·
`GET /api/knowledge/usefulness` · `GET /api/setup/status`
(setup status is public, never secrets; `POST /api/setup/test-ai` is admin-guarded)

### Owner/developer (`/api/dev`, Bearer dev token)
`POST /login` (public) · `GET /me` · `GET /catalog` ·
`GET|POST /clients` · `PATCH|DELETE /clients/:id` ·
`POST /clients/:id/rotate-key` · `PUT /clients/:id/settings` ·
`POST /clients/:id/break-glass-pause|break-glass-resume` · `GET /system` ·
`GET /audit[?clientKey&limit]` (unfiltered owner audit: client/licence/
owner/portal/knowledge/memory actions, newest first, limit default 50
max 200; no clientKey includes owner-level rows like `owner.login`) ·
Memory (all clients): `GET /api/dev/memory`, `/clients`, `/audit`
(knowledge/memory actions only),
`GET /clients/:clientKey`, `POST /clients/:clientKey/website/run`,
`POST /clients/:clientKey/test-retrieval` (developer-only).

### Admin (`/api/admin`, dev token OR shop JWT OR server service key)
`GET /analytics` · `GET /unanswered` · `GET|POST /clients` ·
`POST /clients/:id/break-glass-pause|break-glass-resume` ·
`POST /clients/:id/portal-invite` · `GET /clients/:id/portal-users` ·
`PATCH /clients/:id/portal-users/:userId` ·
`GET /settings/catalog` · `GET|POST /settings` ·
`GET|POST /stock-alerts`, `POST /stock-alerts/check` ·
`GET /leads`, `PATCH /leads/:id` · `GET /exports/:dataset`, `/exports/backup` ·
`GET /product-index/status`, `POST /product-index/rebuild`
Settings responses carry the `connection` master/line object; site-master
clients refuse override saves with 403 + audit (see README).

### Portal (`/api/portal`, Bearer portal session)
`POST /login|sso|invite/accept|logout` · `GET /me|dashboard|usage|licence`
(alias `/license`) · `GET /leads`, `PATCH /leads/:id` (staff+) ·
`GET /conversations[/:id]` · `GET /unanswered`,
`PATCH /unanswered/:id`, `POST /unanswered/:id/suggest-knowledge` (staff+) ·
`GET|PUT|PATCH /settings` (staff+ to write) · `GET /channels` ·
`GET /install-snippet` · `POST /test-bot` ·
`GET /users`, `POST /users/invite`, `PATCH /users/:id` (owner) ·
Knowledge: `GET|POST /knowledge`, `POST /knowledge/upload`,
`GET|PUT|PATCH|DELETE /knowledge/:id` (also mounted `/api/knowledge-base`) ·
Memory (mounted on the knowledge router): `GET /knowledge/website/sources|runs|due`,
`POST /knowledge/website/run`, `POST /knowledge/website/sources/:id/refresh`,
`PATCH|DELETE /knowledge/website/sources/:id`,
`POST /knowledge/website/delete-source`, `POST /knowledge/test-retrieval`
(aliases `/knowledge/sources`, `/knowledge/runs`).

### Channels / connector
`GET|POST /api/channels/config` · `GET /api/channels/health|activity` ·
`GET /api/channels/facebook/connect-url` ·
`POST /api/channels/facebook/oauth|manual-token` ·
`GET|POST /api/channels/facebook/webhook` ·
`GET|POST /api/channels/whatsapp/webhook` · `POST /api/channels/whatsapp/send` ·
Legacy single-page: `GET|POST /api/facebook/webhook`, `GET /api/facebook/activity` ·
`GET|POST /api/connector/config`, `POST /api/connector/test`
(auth: portal session bound to client, or server service key).

### Owner clients (owner session, locked model)
`POST /api/dev/clients` wizard `{name, businessType?, mode:"insider"|"outsider",
licenceKey, domain, features, monthlyCap, rateLimit, ownerEmail?}` → 201
`{clientId/clientKey, clientSecret (once), installSnippet, inviteUrl, mode,
domain, monthlyCap, rateLimit, features, licenceKeySet, clientSecretSet/
Prefix, ownerEditable:true, statusManagedBy}`. Domain + licence key
mandatory (outsider = new WebCraft issue, insider = parent key; hashed,
never shown). `PATCH /api/dev/clients/:id` — features/monthlyCap/rateLimit/
domain/name/businessType always owner-editable, all modes; status/validUntil
for insider/outsider = 403 `STATUS_MANAGED_BY_WEBCRAFT`.
`POST /api/dev/clients/:id/secret/rotate|revoke` (aliases `rotate-secret`/
`revoke-secret`); secret shown once, presented as `x-chatbot-client-secret`.
Classified errors: `DOMAIN_REQUIRED/INVALID`, `LICENCE_KEY_REQUIRED/INVALID`,
`MODE_INVALID`, `UNKNOWN_FEATURE`, `MONTHLY_CAP_INVALID`, `RATE_LIMIT_INVALID`,
`OWNER_EMAIL_INVALID`, `CLIENT_NOT_FOUND` — always `{success:false,code,message}`.

### WebCraft (licence key)
`POST /api/internal/provision` (also `/api/platform/provision`) ·
`POST /api/internal/license-sync[/:clientKey]` ·
`GET /api/internal/license-sync/:clientKey` ·
`GET /api/internal/license-status[/:clientKey]` ·
`GET /api/platform/report/:clientKey` (also `/api/internal/report/:clientKey`).
Flat licence payload, policy fields first-class. Push applies ONLY
status/billing/expiry/renewal/suspend/policy; owner features/cap/domain/rate
are never overwritten (response `appliedFields`/`ignoredFields`). Unknown
client = 404 `CLIENT_NOT_FOUND` (create in Owner Portal first) unless
`WEBCRAFT_AUTO_PROVISION=true`. Wrong key = 401 `INVALID_LICENCE_KEY`. See
`WEBCRAFT-CONNECT.md` + `docs/WEBCRAFT-LICENSE-SYNC.md`.

## Deprecated / removed

| Item | State |
|---|---|
| `GET /api/admin/memory…` | **Deprecated alias** of `/api/dev/memory…`, kept for contract compat; still developer-only (service key refused). New frontend: use `/api/dev/memory`. |
| `GET /api/portal/license` | Alias of `/licence`, kept. |
| `/api/knowledge-base…` | Alias mount of portal knowledge, kept. |
| `GET /admin/classic` + `public/admin-classic.html` | **Removed in V7** (was a fallback console; `/admin` remains). |
| Admin-key human login tab in `/admin` | **Removed in V7.** Service-key header auth above is unchanged for servers/scripts/tests. |
| V3.x–V5.4 `*-CHANGES.md`, `INTEGRATION-TEST-CHECKLIST.md` | **Removed in V7** (history superseded by README/V5.5/V6/V7 changes). |

**Licence keys added in V7: none.**

## Owner update 17 Dec 2026 (backend, no licence keys)
Errors: `{success:false, code, message, messageBn}` (Bangla + English).
- Portal preset users: wizard `ownerEmail|ownerUsername + defaultPassword`;
  `POST /api/admin/clients/:id/portal-invite {email,role,defaultPassword}`
  and `POST /api/portal/users/invite {email,role:staff,defaultPassword}`
  create sign-in-ready users (`mustChangePassword:true`); invite link optional.
  `GET|POST /api/dev/clients/:id/portal-users`,
  `POST /api/admin/clients/:id/portal-users/:userId/reset-password {defaultPassword}`,
  `POST /api/dev/portal-password-suggestion {domain|name}` → `{suggestedPassword}`.
  Login `{email|username,password}` + `GET /api/portal/me` return
  `mustChangePassword`; portal APIs 403 `MUST_CHANGE_PASSWORD` except
  me/change-password/logout. `POST /api/portal/change-password
  {currentPassword,newPassword}` clears flag, revokes other sessions.
  `POST /api/dev/logout` revokes the owner token.
- Phase 0 token contract (26 Dec 2026, no licence keys):
  `suggestedPassword` is crypto-random verbal (`Elite@Tiger4829!`),
  different on every call — Regenerate really changes it, never derived
  from name/domain/date. Invite accept is single-use (atomic claim);
  invalid/expired/replayed invite → 401 `INVITE_INVALID_OR_EXPIRED`
  (client must clear the stored invite and offer normal login).
  SSO is `POST /api/portal/sso {token}` body-only (never a GET/URL
  contract); nonce single-use; errors `SSO_NOT_CONFIGURED` /
  `SSO_TOKEN_INVALID` / `SSO_TOKEN_EXPIRED` / `SSO_TOKEN_REPLAYED`.
  Change-password does NOT rotate the session: response
  `{changed:true, token:null, tokenRotated:false, sessionKept:true}` —
  keep using the existing token.
- Phase 0 channel gates: Facebook = master `chatbot` +
  `chatbotMessenger` + `chatbot_fb_enabled` + `chatbot_show` + monthly
  cap; WhatsApp = master + `whatsappChannel` +
  `chatbot_whatsapp_enabled` + `chatbot_show` + monthly cap. Cap 0 (or
  usage at cap) blocks handling and never increments usage.
- Phase 0 stock alerts: no real sender yet. Subscribe returns
  `status:"waiting-stock", deliveryStatus:"pending-no-provider"`;
  list status `waiting-stock|ready-pending-send|notified`; check
  returns `{checked,ready,notified,pending[{id,status,reason}]}` and
  `notified` is set only after a real send (never yet).
- Connector routes: `GET|PUT /api/dev/clients/:id/connector-routes`,
  `POST …/connector-routes/preset {preset,backendBaseUrl,websiteUrl,confirmReplace?}`
  (Phase 0: preset over saved/edited routes without `confirmReplace:true`
  → 409 `CONNECTOR_PRESET_CONFIRM_REQUIRED`, nothing changed; save over
  unloadable stored routes without `confirmOverwrite:true` → 409
  `CONNECTOR_ROUTES_LOAD_FAILED`, nothing overwritten),
  `POST …/connector-routes/test {routeKey}`; portal mirrors under
  `/api/portal/connector-routes[/preset|/test]`; `GET|PUT /api/connector/routes`,
  `POST /api/connector/routes/preset|test`, and exact frontend
  `POST /api/connector/test-route {clientKey,route,connector,query,sampleId}`
  → `{ok,routeKey,url,status,ms,count,sampleKeys,sample,error{code,message,messageBn}}`.
  `GET|POST /api/connector/config` preserves `preset`+`routes` and the
  `endpoints` mirror (aliases: preset `elite|generic`, route `categories`).
  Config shape: `{preset,backendBaseUrl,websiteUrl,routes{productList,
  productDetail,productSearch,categoryList,categoryProducts,orderCreate,
  orderTrack,delivery,policy,faq,about,contact,sitemap},pagePatterns[],
  fieldMapping{listPath,itemPath,fields},auth{headerName,secret|envName,secretSet}}`
  (secret write-only, encrypted, never returned).
- Memory: `GET /api/portal/memory/storage` (+`/knowledge/storage`),
  `GET /api/dev/clients/:id/memory/storage`,
  `GET /api/dev/memory/clients/:clientKey/storage` → `{totals{entries,
  documents,manualEntries,websiteEntries,websiteSources,chunks,published,
  draft,approxBytes},bySource,byStatus,byCategory,byLanguage,sources,lastFetchRun}`.
  Owner manual CRUD `GET|POST /api/dev/memory/clients/:clientKey/entries`,
  `GET|PUT|PATCH|DELETE …/entries/:id` (title/body/category/language/publish);
  portal CRUD `/api/portal/knowledge[/:id]` same fields. Website run with no
  URL uses defined routes; none = 422 `MEMORY_ROUTES_NOT_DEFINED`,
  knowledge-only = 422 `MEMORY_KNOWLEDGE_ONLY`.
- Settings registry: `GET|PUT|PATCH /api/dev/settings-registry?scope=platform|client&clientKey=`,
  `GET|PUT|PATCH /api/dev/clients/:id/settings-registry`,
  `GET|PUT|PATCH /api/portal/settings-registry` (non-secret),
  drafts `…/settings-registry/draft` (secrets stripped). Entries
  `{key,label,group,type,scope,secret,isSet,value?,source,editable,help}`.
  `GET /api/portal/settings` includes `catalog`.

## Settings sections / email / tests / own client (17 Dec 2026, no licence keys)
- Sections: `ai|appearance|support|gift|channels|connection|limits|connector|email|advanced`.
  Owner: `GET|PUT|PATCH /api/dev/settings-registry/sections/:section?scope=platform|client&clientKey=`,
  `POST …/sections/:section/reset`, `POST /api/dev/settings-registry/reset {section?|keys[]}`,
  per-client mirrors `/api/dev/clients/:id/settings-registry/sections/:section[/reset]`.
  Portal (client scope, staff writes, non-secret): `/api/portal/settings-registry/sections/:section[/reset]`.
  Section view `{scope,clientKey,connection,section{id,label,description,test},entries[]}`;
  registry view gains `sections[]`; entries gain `section`, `defaultValue?`.
  Reset → `{resetKeys,skippedSecretKeys,entries,sections}` (this scope only;
  portal secret keys skipped; site-master chatbot_* refused 403).
  Bad values → 400 `SETTINGS_VALUE_INVALID`; unknown section → 404
  `SETTINGS_SECTION_UNKNOWN`; key outside section → 400 `SETTINGS_KEY_UNKNOWN`.
- Email keys: platform `smtp_enabled/host/port/secure/user/password(secret)/
  from_name/from_email/reply_to`; client `client_notification_email`,
  `client_lead_notification_email`, `client_alert_email`; both scopes
  `email_invite/lead/alert_enabled` (default true) + `email_*_subject`
  templates (`{{clientName}}` etc.). `GET /api/dev/settings-registry/email-status[?clientKey=]`
  → `{smtp{enabled,host,port,secure,user,passwordSet,fromName,fromEmail,replyTo,configured,missing[],source},routing{toggles,subjects,recipients}}`.
  Invite creation returns `inviteEmail{ok,code,skipped,message}|null` + `inviteUrl`.
- Tests (real attempts; result `{ok,code,message,messageBn,latencyMs,…}`,
  HTTP 200 with `ok:false` on classified failure; unsaved `values` overrides,
  blank secret = saved; portal secret overrides stripped):
  `POST …/settings-registry/test-email {to?,verifyOnly?,values?}` →
  `EMAIL_SENT|SMTP_VERIFIED|SMTP_NOT_CONFIGURED|SMTP_DISABLED|SMTP_AUTH_FAILED|SMTP_HOST_NOT_FOUND|SMTP_PORT_CLOSED|SMTP_TLS_FAILED|SMTP_TIMEOUT|SMTP_RECIPIENT_REJECTED|EMAIL_RECIPIENT_INVALID|EMAIL_RECIPIENT_NOT_SET` (+`messageId,accepted,rejected,smtp{passwordSet,…}`);
  `POST …/test-ai {values?}` → `AI_TEST_OK|AI_NOT_CONFIGURED|AI_AUTH_FAILED|AI_MODEL_NOT_FOUND|AI_RATE_LIMITED|AI_TIMEOUT|AI_UNREACHABLE` (+`provider,model,reply?`);
  `POST /api/dev/clients/:id/settings-registry/test-channel {channel?}` and
  portal `POST /api/portal/settings-registry/test-channel` →
  `CHANNEL_TEST_OK|CHANNEL_NOT_CONNECTED|CHANNEL_TOKEN_INVALID|CHANNEL_UNKNOWN` (+`channels[]` probe);
  `POST …/test-webhook {url,secret?,event?}` →
  `WEBHOOK_TEST_OK|WEBHOOK_URL_INVALID|WEBHOOK_SSRF_BLOCKED|WEBHOOK_HTTP_ERROR|WEBHOOK_TIMEOUT|WEBHOOK_UNREACHABLE`.
  Owner paths under `/api/dev/settings-registry/…` (scope/clientKey) and
  `/api/dev/clients/:id/settings-registry/…`; portal under
  `/api/portal/settings-registry/…` (staff).
- Own client: `GET /api/dev/own-client`, `POST /api/dev/own-client/seed {forceKnowledge?}`
  → `{clientKey:"webcraft-chatbot",clientId,created,licenceKeyRequired:false,licenceCommander:"admin-only",domains,features,knowledge{seeded,skipped,total},settingsSeeded,installSnippet}`.
  Also seeded idempotently at startup. Chat: `POST /api/chat/message` with
  `x-chatbot-client-key: webcraft-chatbot` from `chatbot.webcraft.com.bd`
  or localhost; other origins 403 `DOMAIN_NOT_ALLOWED`.

## Orbit launcher + preset lines (17 Dec 2026, no licence keys)
- Widget 6.3.0 (Phase 3: preset tap re-resolves urlTemplate against public-config clientUrls, scheme guard; 6.2.0 mirror cards[] rendering (safe URLs, React text) + orbit launcher (`cb-orbit` plum/pink disc, ring + scatter
  discs, hover/tap scale, typing/unread pulse + badge, safe-area,
  reduced-motion) in `widget/ChatWidget.tsx`, rebuilt `public/embed/widget.js`.
- Preset line (canonical): `{id,labelEn,labelBn,queryEn,queryBn,icon,
  action:"send-query"|"open-link"|"lead",url:string|null,enabled,order}`.
  Max 12/client; label ≤60, query ≤300 chars; id unique slug 2–40;
  icons `chat box truck tag phone calendar home book wallet bell link user
  star clock pin shield gift search help check`; open-link url must be
  `https://…`, `http://…` or site-relative `/path` (no `javascript:`/`data:`/
  `//host`). Input aliases accepted (`label`,`query`/`message`,`href`,
  action `query|link|lead-capture`) and normalised. Storage:
  `chatbot_preset_lines` setting (JSON, no migration) — settings-master
  rules apply (site client 403 `SETTINGS_SITE_MASTER` unless verified site
  ADMIN/SUPER_ADMIN write-through). Defaults seeded by businessType
  `ecommerce|informative|school|apartment|generic` (aliases normalised,
  `platform`→informative) when unset; saved `[]` = no presets.
- Owner: `GET|PUT|PATCH|POST /api/dev/clients/:id/preset-lines`,
  `POST …/preset-lines/reorder {ids[]}`, `POST …/preset-lines/reset {businessType?}`,
  `PATCH|PUT|DELETE …/preset-lines/:presetId`. Portal mirrors (staff writes):
  same under `/api/portal/preset-lines…`. Bodies: replace `{presetLines:[…]}`,
  add/edit one preset object (or `{presetLine:{…}}`), edit is a patch
  (e.g. `{enabled:false}`). View: `{clientKey,businessType,source:
  "client"|"platform"|"default",isSet,presetLines[],defaults[],max:12,
  icons[],actions[],editable,lockedReason?}`. Errors 400/404
  `PRESET_LINES_INVALID|PRESET_LINES_TOO_MANY|PRESET_LINE_DUPLICATE_ID|
  PRESET_LINE_URL_INVALID|PRESET_LINE_NOT_FOUND` with `message`+`messageBn`.
  Wizard `POST /api/dev/clients` accepts `presetLines[]` (validated before
  create) and returns `presetLines` (saved or businessType defaults).
- Registry: `chatbot_preset_lines` is in the `appearance` section,
  `type:"json"`, value = preset array (defaults when unset, `isSet:false`,
  `source:"default"`); section save/reset work as usual. Sections and
  entries now carry `labelBn` (+ `descriptionBn` on sections) and
  `searchText` for tab/search UI.
- Public: `GET /api/license/public-config?clientKey=&lang=bn|en` gains
  `presetLines[]` (enabled only, lang-resolved `label`+`query` plus both
  languages), `presetLinesSource`, `businessType`; `quickReplies`/
  `quickRepliesBn`/`quickRepliesEn` derive from send-query/lead presets
  (classic starters when no presets). Widget renders preset chips at chat
  start: send-query sends `query`, open-link opens `url` in a new tab,
  lead sends `query` with chat action `{type:"lead",presetId}` — server
  asks name+phone/email (optional, never blocks) and the existing
  value-first capture saves the lead with source `preset:<id>`.

## Phase 3 — Per-type presets, client URLs, preview/tap-test (26 Dec 2026, no licence keys)
- Sets: `ecommerce|informative|school|apartment|webcraft|generic`
  (`webcraft-agency`/`agency` alias → `webcraft`); EVERY set has
  `send-query` + `open-link` + `lead`. Open-link defaults are per-type
  placeholders: ecommerce `{websiteUrl}/shop`, informative
  `{websiteUrl}/services`, school `{websiteUrl}/admission`, apartment
  `{websiteUrl}/login`, generic `{websiteUrl}/`, webcraft contact
  `{websiteUrl}/contact` (+ real chatbot-demo URL, + callback lead;
  untouched Phase 2 own seed migrates). Scheme allowlist for open-link
  `url`: `https://|http://|tel:+…|mailto:…|/path|{websiteUrl}|{siteBaseUrl}|{backendBaseUrl}|{publicApiBase}` + optional
  `/path`; credentials/`javascript:`/`data:`/`//host`/unknown
  placeholders → 400 `PRESET_LINE_URL_INVALID` (BN+EN). Canonical
  tokens are those four; frontend spellings `{siteUrl}` (=`{websiteUrl}`)
  and `{apiBase}` (=`{publicApiBase}`) are accepted on input everywhere
  (save/preview/tap-test/public-config resolution) and canonicalised on
  save — both sides accept both spellings, one meaning.
- Preset view gains `businessTypes[{type,label,labelBn,aliases,defaults[]}]`,
  `urlSchemes:["https","http","tel","mailto"]`,
  `urlPlaceholders[{token,field,aliases[],label,labelBn,help}]`,
  `clientUrls`. Public-config preset lines resolve placeholders:
  `url` = final, `urlTemplate` = canonical template (or null),
  `urlResolved` bool; unresolved → site-relative remainder.
  Public-config also carries `clientUrls{websiteUrl,siteBaseUrl,
  backendBaseUrl,publicApiBase,siteUrl,apiBase}` (resolved values,
  canonical + frontend aliases) so the frontend own-widget resolves
  chips against the current dashboard URLs on every open.
- Client URLs: owner `GET|PUT|PATCH /api/dev/clients/:id/client-urls`,
  portal `GET|PUT|PATCH /api/portal/client-urls` (staff writes, viewer
  reads). Body partial `{websiteUrl?,backendBaseUrl?,publicApiBase?,
  siteBaseUrl?,confirmOverwrite?}` (`null`/`""` clears; unknown field
  refuses all; aliases `siteUrl` = websiteUrl+siteBaseUrl together,
  `apiBase`/`mirror_public_api_base` = publicApiBase,
  `mirror_site_base_url` = siteBaseUrl; alias vs canonical conflict
  refuses). Dashboard save uses this unified API for the website box
  (both fields together, never drift) + publicApiBase. Storage unchanged: website/backend =
  connectorRoutes (routes/preset/auth preserved), publicApi/siteBase =
  `mirror_public_api_base`/`mirror_site_base_url` rows (same as the
  mirror registry section). Validation before any write: website/
  backend http(s), no credentials, no private/local host (dev env
  escape hatches only); publicApi/siteBase https public only (mirror
  rule). Errors 400 `CLIENT_URL_INVALID`, 404 `CLIENT_NOT_FOUND`,
  409 `CONNECTOR_ROUTES_LOAD_FAILED`. View: `{clientKey,websiteUrl,
  backendBaseUrl,publicApiBase,siteBaseUrl,sources{…:connector|mirror|
  domain|shop-api|unset},siteUrl,apiBase,fields[{field,label,labelBn,
  schemes,placeholder,help,storage}],resolved{…,siteUrl,apiBase}}` (`resolved` = placeholder
  values with domain/site fallbacks; saved values never invented).
  Audit `client-urls.update` (field names only).
- Preview: `POST …/preset-lines/preview {presetLines?|lines?,lang?,
  clientUrls?}` (owner + portal, viewer ok; no draft = saved/default
  set) → `{clientKey,source:"draft"|"saved",valid,lang,count,
  enabledCount,lines[{index,id,valid,line,label,query,action,enabled,
  tap,errors[],warnings[]}],errors[{index,code,message,messageBn}],
  simulated:true,sideEffects{messageSent:false,leadCreated:false,
  urlOpened:false,networkChecked:false}}`. Tap: send-query
  `{type,message,effectEn,effectBn}`; open-link `{type,url,urlTemplate,
  urlResolved,target:"_blank",…}`; lead `{type,message,
  chatAction:{type:"lead",presetId},…}`. Warning codes
  `PRESET_DISABLED|PRESET_URL_PLACEHOLDER_UNRESOLVED|LEAD_CAPTURE_DISABLED`.
  Unsaved `clientUrls` overrides validate like a save, persist nothing.
- Tap-test: `POST …/preset-lines/tap-test {presetId}` (saved set) or
  `{presetLine:{…}}` (draft), same `lang?/clientUrls?` → preview shape
  for one line + `line` + `tap`. Missing id 404
  `PRESET_LINE_NOT_FOUND`. Simulation only — nothing sent/created/
  opened/fetched.

## Answering process / FAQ / learning / synonyms (17 Dec 2026, no licence keys)

Chat reply additions (message + stream meta/done): `answerLogId` and
`feedbackId` (same id, for thumbs), `faqEntryId`, and
`answering: { kind: "faq"|"answer"|"clarify", confidence, faqEntryId?, staleFaqRefreshed? }`.
`kind:"clarify"` = one clarifying question, no product cards.

- `POST /api/chat/feedback` (public guard; `clientKey` header/body):
  `{ sessionId?, logId?, faqEntryId?, rating: "up"|"down",
     synonymSuggestion?: {term, canonical} }` →
  `{ log, faq, accuracy, promotion, synonymSuggestions }`.
- Owner (`/api/dev/clients/:id/...`, developer auth) and Portal
  (`/api/portal/...`, portal auth, staff writes):
  `GET answering` (summary + effective settings + settingDefs),
  `GET/POST faq`, `GET/PATCH/PUT/DELETE faq/:faqId`,
  `POST faq/:faqId/approve|reject|disable|enable`,
  `GET learning-logs`, `GET/POST synonyms`,
  `PATCH/PUT/DELETE synonyms/:synId`,
  `POST synonyms/:synId/approve|reject|disable`.
  FAQ body: `{question, answer, language?, status?, expiresAt?,
  revalidateAt?, sources?, liveFacts?}`; list filters `?status&search&limit`.
  FAQ view adds `expired`, `staleReason`, `promotionReady`,
  `promotionReasons`, feedback counts, `useCount`.
  Synonym body: `{term, canonical, language?, status?}`.
- Settings registry section `answering` (platform + client):
  `answering_enabled`, `answering_faq_enabled`,
  `answering_faq_semantic_enabled`, `answering_faq_match_threshold`,
  `answering_ai_extraction_enabled`, `answering_max_queries`,
  `answering_max_context_items`, `answering_max_context_chars`,
  `answering_live_revalidation_enabled`, `answering_faq_revalidate_hours`,
  `answering_faq_ttl_days`, `answering_learning_enabled`,
  `answering_learning_min_repeats`, `answering_learning_min_age_hours`,
  `answering_learning_min_confidence`, `answering_learning_min_accuracy`,
  `answering_clarify_enabled`, `answering_clarify_threshold`,
  `answering_synonym_learning_enabled`,
  `answering_learning_approval_required` (default ON).

## PWA offline queue sync (§18.10, 21 Dec 2026, no licence keys)

Draft writes queued offline by the PWA (IndexedDB) replay through one
door per console; the server dedupes by client-generated idempotency
key, so a replay never duplicates a draft.

- `POST /api/portal/offline-sync` — portal session, staff+ (viewer 403),
  bound to the portal's own client.
- `POST /api/dev/offline-sync` — owner session; per-op `payload.clientKey`
  (or `payload.scope:"platform"` for a platform settings draft).

Body: one operation, or `{ "operations": [ … ] }` (max 50, applied in
order; batch replies 200 with `data.results[]` + `data.summary`, a
single op mirrors its own httpStatus).

```json
{ "idempotencyKey": "<client UUID>", "kind": "memory-draft",
  "baseVersion": "<version token last seen, updates only>",
  "queuedAt": "2026-12-21T10:00:00Z", "offlineQueued": true,
  "payload": { "entryId": "…", "title": "…", "body": "…" } }
```

Kinds (drafts only — publish/approve stay online):
`settings-draft` `{values}` → registry draft autosave, secrets stripped
+ reported, version = integer counter; `reply-draft`
`{faqId?,question,answer,language?}` → FAQ forced `candidate`;
`memory-draft` `{entryId?,title,body,category?,language?,visibility?}`
→ KnowledgeEntry forced `draft` (re-indexed). Reply/memory version
token is `updatedAt#offlineVersion`, also returned as `version` on
FAQ/knowledge views and on every sync result.

Per-op result: `{idempotencyKey, kind, status, httpStatus, version,
entityId, result}` with status `applied` | `replayed` (same key+payload
seen before — stored result returned, no second write) | `conflict`
(409 `VERSION_CONFLICT`, `error.serverVersion` + `error.serverState`,
nothing overwritten; resolve and retry with a NEW key) | `rejected`
(400/403/404, or 409 `IDEMPOTENCY_KEY_REUSED` for same key + different
payload) | `error` (409 `IDEMPOTENCY_IN_PROGRESS` retry same key, or
500 retry same key). Processed keys are stored 30 days
(`offline_sync_operations`, migration `20261222000000`), scoped per
actor. Every outcome is audit-logged as `offline_sync.*`.

Online-only: any other mutating endpoint called with header
`x-offline-queued: 1` or body `offlineQueued:true` is rejected
`409 {code:"OFFLINE_QUEUED_NOT_ALLOWED", category, onlineOnly:true}`
where category is `licence` | `billing` | `channel` | `client` |
`test` | `other`. Reads are unaffected; the registry-draft autosave
door stays allowed. Do not queue licence, billing/cap, channel,
client/user, connector, test, publish or approve actions offline.

## Phase 2 — public-data mirror + cards (26 Dec 2026, no licence keys)

Settings registry section `mirror` (client scope, form fields, no raw
JSON): `mirror_enabled`, `mirror_public_api_base`, `mirror_site_base_url`,
`mirror_package_link_template`, `mirror_sync_interval_minutes`,
`mirror_max_cards`, `mirror_products_path`, `mirror_services_path`,
`mirror_portfolio_path`, `mirror_testimonials_path`, `mirror_team_path`,
`mirror_site_settings_path`, `mirror_display_name_map`
(`RAW_NAME=Display|বাংলা` per line). URLs: https public only (SSRF
guard); paths: list endpoints ending `/public` only, blank skips.
Own client seeded enabled, base `https://api.webcraft.com.bd/api`.

- `GET /api/dev/clients/:id/mirror/status` (owner) /
  `GET /api/portal/mirror/status` (portal, own client)
- `POST /api/dev/clients/:id/mirror/sync` (owner) /
  `POST /api/portal/mirror/sync` (portal staff+)

Status: `{clientKey, enabled, state: disabled|never|ok|degraded|failed,
snapshotServed, publicApiBase, siteBaseUrl, syncIntervalMinutes,
lastAttemptAt, lastSuccessAt, nextSyncAt, lastError, counts, cards,
endpoints:{<kind>:{ok,status,hash,count,error,at}}}`; sync adds
`{created, updated, unchanged, removed, preserved}`. Sync disabled ->
409 `MIRROR_DISABLED`; bad URL -> 400 `MIRROR_URL_INVALID`.
503/failure keeps the last snapshot (`degraded` + `snapshotServed:true`).

Chat (`POST /api/chat/message`, stream meta/done too): mirror topics
(product/pricing/package/feature/service/FAQ/process/contact) on a
mirror-enabled client add `cards` (always present, `[]` otherwise) and
`mirror:{topic, snapshotServed, lastSuccessAt}` (internal state).
Card: `{id, type:"product"|"package"|"service", slug, productSlug?,
packageId?, image, name, nameBn, tagline, taglineBn, price,
comparePrice, currency:"BDT", priceLabel, priceLabelBn, planType,
features[], featuresBn[], ctaUrl, ctaLabel, ctaLabelBn, demoUrl,
highlighted, sortOrder}`. Package/product `ctaUrl` =
`mirror_site_base_url` + package template (default
`https://webcraft.com.bd/packages/{slug}`).
