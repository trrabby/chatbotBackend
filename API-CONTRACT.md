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

## Phase 8 — scale/security (26 Dec 2026, backend, no licence keys)

Additive only; `data` shapes unchanged, pagination rides alongside.

- **Client list pagination/search:** `GET /api/dev/clients?page=&pageSize=&q=&status=&mode=&businessType=`
  and `GET /api/admin/clients?page=&pageSize=&q=` (`limit`/`search` accepted
  as aliases) — `pageSize` default 100, max 500; response `{success,
  data: [...], total, page, pageSize, counts, pagination: {page,
  pageSize, limit, total, totalPages, hasMore}}`. Canonical params win
  when both forms are sent. Owner `counts` = filtered-set KPIs
  {total, returned, active (ACTIVE|TRIAL), insider, outsider, legacy,
  capRisk (>=80% of monthly cap used), missingDomain} — the dashboard's
  unfiltered fetch therefore gets global KPIs; each row also carries
  `usage.messagesThisMonth`. Search matches name/clientKey/businessType/
  shop API URL/domain (substring) and portal owner email/username
  (case-insensitive). `mode` = insider|outsider|legacy (admin-only alias
  accepted; `all` = no filter); `status` = licence status (`all` = none). Frontend lists/dropdowns that need every
  client should page or pass `limit=500`.
- **Audit pagination/filters:** `GET /api/dev/audit?page=&pageSize=&q=&action=&actorType=&clientKey=`
  (legacy `limit`/`search` aliases accepted, canonical wins; plus
  actionPrefix/entity/from/to) — `pageSize` default 50, max 200; same
  `data` array + `total`/`page`/`pageSize`/`counts`/`pagination` shape.
  `q` searches action/entity/entityId/actorType/actorId/clientKey;
  `action=all`/`actorType=all` = no filter.
  Metadata is secret-redacted on read.
- **Durable security state:** webhook/channel dedupe (`webhook_events`),
  owner-token revocation (`revoked_tokens`, hash only; logout immediate on
  owner routes, ≤30 s cache elsewhere), public rate buckets and
  owner/portal login lockouts (`rate_limit_buckets`) persist across
  restart and are shared across instances. In-memory fallback only when
  the DB is unavailable.
- **Client IP / XFF:** `TRUST_PROXY` default `1` (Dokploy/Traefik hop);
  rate limits, lockouts and audit use the trusted `req.ip`, never the raw
  `x-forwarded-for` header. `TRUST_PROXY=false` when directly exposed.
- **Strict domain default:** `DOMAIN_ALLOWLIST_STRICT` unset = strict in
  production (no-Origin calls on domain-allowlisted clients refused unless
  the verified client secret is presented), relaxed in development.
- **Production warnings:** startup log + `GET /api/dev/system`
  `securityWarnings[]` (e.g. `CORS_ORIGINS` unset in production).
- Migration `20261229000000_phase8_scale_security` additive; licence keys
  added: **none**.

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
`GET|PUT|PATCH|POST /api/channels/facebook/moderation/settings` ·
`GET /api/channels/facebook/moderation/queue?status=` ·
`POST /api/channels/facebook/moderation/queue/:id/approve|hide|delete|restore` ·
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
Parent licence summary (26 Dec 2026, no licence keys): portal
`licenceSummary.parentLicence` + dev `ClientView.parentLicence` =
`{applicable, isInsider, hasParentLicence, keyBound, chatbotFeature
(boolean|null), status (raw), displayStatus
(active|suspended|expired|cancelled|past-due|trial|not-connected|
not-applicable), mode, reason, validUntil, expired, daysRemaining,
source {type, projectId, projectName, businessType, domain}, lastPushAt,
lastPushSource, syncError, renewalGuidance {action, text}}`. Insider
(embedded) only — outsider/admin-only/env are `not-applicable`. Insider
pushes may carry `parentProjectId`/`parentProjectName`/`projectId`/
`projectName`/`productName`; pushed flat features + parent identity are
captured in licence bookkeeping (`parentFeatures`/`parentSource`) for this
summary only, never applied to owner features/cap/domain/rate (identity
keys are `appliedFields` for insider, `ignoredFields` otherwise).
Widget theme (26 Dec 2026, widget 6.5.0): `GET /api/license/public-config`
+ `GET /api/config` carry `theme {primary, accent, primaryColor,
accentColor, businessType, source, primarySource, accentSource}` and
`primaryColor`/`accentColor`. Per colour: settings
(`chatbot_primary_color`/`chatbot_accent_color`) > host site branding
(public site-settings colour keys, site-master only) > business-type
default (school `#166534`/`#2563eb`, WebCraft `#5c092f`/`#dc0050`).
Embed icon/header/footer adopt the pair; host-page theme (meta/CSS vars)
applies only over a business-type default; props/data attrs win.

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
- Phase 5 stock alerts: real send by contact — email via platform SMTP,
  phone via client WhatsApp (template `STOCK_ALERT_WHATSAPP_TEMPLATE`
  or 24h-window text), Messenger session via Page token; staff push is
  heads-up only. Subscribe returns
  `status:"waiting-stock", deliveryStatus:"waiting-stock"`; list status
  `waiting-stock|ready-pending-send|notified` plus
  `attemptCount/lastAttemptAt/lastChannel/lastError/notifiedChannel/
  notifiedAt`; check returns `{checked,ready,notified,pending[{id,
  status,reason}]}` with pending status
  `pending-disabled|pending-no-provider|pending-failed`; `notified`
  only after a provider accepts.
- Phase 5 web push: `GET /api/push/config` →
  `{enabled,senderReady,publicKey}`; subscribe/unsubscribe as before
  (owner/portal only); `GET /api/push/status?audience=portal|owner
  [&clientId=]` → `{configured,senderReady,subscriptions,lastSentAt,
  lastTestAt,lastError,events{lead,unanswered},checkedAt}` (portal =
  bound client's devices; owner = owner devices + that client's portal
  devices when `clientId` given); `POST /api/push/test
  {audience,clientId?}` sends a real test push in the same scope →
  `{attempted,sent,pruned,failed,code,ok,sentCount,lastTestAt,message}`
  (`ok` only when a push service accepted ≥1). Lead/unanswered events
  push automatically (owner all clients, portal bound client); 404/410
  subscriptions are pruned. Payload `{title,body,url,tag,data}`.
- Phase 5 FB comment moderation (per client, rides `chatbotMessenger`):
  settings `{modes:{spam,abuse,link,phone,competitor:
  "off"|"approval"|"hide"|"delete"},competitorWords[],spamWords[],
  abuseWords[]}` (also registry keys `fb_moderation_*` in Channels
  settings; platform rows are defaults). Flagged comments are queued
  before any auto-reply; approval waits for a human, hide/delete call
  Graph, failure = status `failed` + error (retry via decision
  endpoints, classified 502). Queue item `{id,commentId,postId,
  senderId,senderName,message,matchedRules[{rule,mode,evidence}],mode,
  status:pending|approved|hidden|deleted|restored|failed,action,
  actorType,actorId,graphStatus,error,decidedAt,decidedBy,...}`.
  Restore = unhide; deleted → 409 (Meta has no undelete). Portal
  viewer = 403 on settings/decisions; cross-client = 404.
- Phase 5 dashboard aliases (finisher reconciliation; frontend
  `lib/phase5-logic.ts` contract, canonical model above unchanged):
  base `/api/portal` (bound client, writes staff+) or
  `/api/dev/clients/:id` (owner; `:id` = ClientConfig id or clientKey).
  `GET|PUT {base}/facebook/comment-moderation` ↔
  `{mode:"off"|"approval"|"auto",rules:[{key:"spam"|"abuse"|
  "external-link"|"phone-number"|"competitor-mention",enabled,
  action:"hide"|"delete",keywords[]}],pageConnected,
  moderationPermission:null (unproven until Graph/App Review),
  licensed,counts{pendingApproval,hidden,deleted,restored}}` —
  approval maps enabled rules to canonical `approval`, auto to their
  hide/delete, off to all-off (dashboard shape snapshotted so actions
  survive mode switches; canonical changes elsewhere win on read).
  `GET {base}/facebook/comment-moderation/queue?page&pageSize` →
  pending only `{items[{id,commentId,message,authorName,permalink,
  ruleKey,proposedAction,status,createdAt}],total,page,pageSize}`;
  `POST …/queue/:id/approve {action}` executes hide/delete,
  `POST …/queue/:id/reject` keeps the comment (canonical approve).
  `GET …/audit?page&pageSize` → decided rows only
  `{items[{…,action:hide|delete|keep|restore,actor,status,restorable,
  error}],total,page,pageSize}`; `POST …/audit/:id/restore` unhides
  (deleted → 409 `MODERATION_STATE_CONFLICT`, Graph failure → 502
  `MODERATION_GRAPH_FAILED` with the Graph message).
  `GET {base}/channels` = Phase 4 channel shape + `checkedAt`
  (owner mirror added). `GET {base}/stock-alerts/status` →
  `{licensed,enabled,pending,sent,failed,total,lastRunAt,lastError,
  delivery{email,whatsapp,messenger},recentFailures[{productName,
  channel,error,at}]}` (failed sends stay inside `pending`).
- Phase 5 order/photo parity: per-client FB + WhatsApp run the order
  state machine (`ORDER:<id>` postback/button, "Order this", in-flow
  name/phone/address/confirm; lead `channel:"messenger"|"whatsapp"`,
  real guest order only `MESSENGER_ORDER_ENABLED=true` + numeric ids)
  and photo search (`chatbotImageSearch`-gated; WA media download via
  Graph). Cap/toggle gates unchanged.
- Phase 5 email delivery status: `GET
  /api/dev/settings-registry/email-deliveries?clientKey&kind&status&
  limit` (owner) and `GET /api/portal/settings-registry/
  email-deliveries` (own client) →
  `{items[{id,clientKey,kind,recipient(masked),recipientDomain,status:
  sent|failed|skipped,code,messageId,latencyMs,detail,createdAt}],
  summary{sent,failed,skipped,last}}`; email-status also carries
  `deliveries` summary.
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
  `endpoints` mirror. Custom routes: `connectorRoutes.customRoutes[]`
  `{key,name,method,path,urlTemplate,enabled,baseUrl,queryParams[{name,
  value,placeholder}],variables[{name,example,source}],fieldMapping
  {listPath,itemPath,fields},purpose}` — unique slug keys, no catalog/
  alias collision, max 50; preset applies and saves omitting the field
  preserve them (explicit `[]` clears), config save/get pass them
  through, test-route accepts a custom key (non-GET/disabled dry-run,
  SSRF-guarded), and memory crawl memorises enabled custom GET
  list/object responses under the route name (price/stock snapshot-only).
  `POST /api/connector/routes/generate-template {url,name?,clientKey?}`
  (auth; portal bound to own client) generates one from an example URL,
  e.g. `https://api.nexasoft.com.bd/packages/retail-pos?tab=YEARLY` →
  baseUrl origin, path `/packages/{slug}`, urlTemplate
  `…/packages/{slug}?tab={tab}` (numeric/uuid segment → `{id}`, slug-like
  after a collection → `{slug}`, query params → placeholders). Presets: `elite-store|school|apartment|webcraft|
  real-estate|generic-rest|knowledge-only|custom` (aliases
  `ecommerce|elite`→elite-store, `generic`→generic-rest,
  `knowledge`→knowledge-only, `realestate|property`→real-estate,
  `webcraft-agency`→webcraft; a preset name may also ride as connector
  `type`, and a preset named without routes seeds its route map).
  Unified preferred route for every project preset
  (elite-store|school|apartment|webcraft, source-verified 27 Dec 2026):
  `botPublicAll` = `GET /api/bot/public/all`, header
  `x-chatbot-client-secret`, first + enabled; individual verified
  routes optional/disabled by default, website pages unverified/
  disabled, guesses never enabled. Project route keys:
  `propertyList|propertyDetail|propertySearch|areaList|visitBooking`,
  `botSchoolInfo|admissionInfo|classList|schoolNoticeList|
  feeStructure|achievementList|botQuickMessages|classRoutine|
  transportInfo`, `publicApartmentList|publicApartmentDetail|
  publicFlatMap|waitingListSignup|apartmentPublicSettings|noticeList|
  duesList|maintenanceList|maintenanceRequest`, `serviceList|
  serviceDetail|packageList|packageDetail|portfolioList|
  portfolioDetail|testimonialList|teamList|publicSettings`, page
  `terms|privacy`
  (shorthand aliases `admission|fees|routine|dues|maintenance|
  properties|areas|service|package|portfolio|team|…` accepted on
  save/test, stored canonical). Real-estate field mapping:
  `title|price|location|area|bedrooms|bathrooms|size|status|image|url`
  (+`name`=title). Config/view expose `businessType` (normalised client
  type) + `recommendedPreset` (preselect helper: ecommerce→elite-store,
  school/apartment/webcraft/real-estate→same-name preset,
  informative/generic→generic-rest) + `presets[]`/`presetAliases`;
  unconfigured `GET …/connector-routes` and `GET /api/connector/config`
  carry the same preselect fields top-level. Config shape:
  `{preset,businessType,recommendedPreset,backendBaseUrl,websiteUrl,
  routes{…},pagePatterns[],fieldMapping{listPath,itemPath,fields},
  auth{headerName,secret|envName,secretSet}}`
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
- Own-client lead forwarding (26 Dec 2026, no licence keys, no new
  route): leads captured for `webcraft-chatbot` only are also POSTed to
  `https://api.webcraft.com.bd/api/contact` (`WEBCRAFT_LEAD_API_URL`
  override) as `{name,email,phone,projectType,message,utmSource:"chatbot",landingPage}`
  (projectType = interest; message = summary with interest, contact,
  language, source page/domain/channel, inferred intent/urgency, recent
  sanitised turns). Phone-only/no-valid-email/short-name leads wait in
  `background_jobs` (type `webcraft.lead.forward`, dedupe per lead,
  status/error in payload, never a fake email) and send on a later
  email+name update; failures retry with backoff via the scheduler
  (`WEBCRAFT_LEAD_FORWARD_INTERVAL_SEC`); done jobs re-forward only on
  changed contact info. Other clients never forward. Portal lead `note`
  carries the short summary in a `[chatbot-summary]` block (staff text
  preserved). Chat input accepts optional `pageUrl` (≤500) as the lead
  source page; otherwise Referer/Origin is used, query/hash stripped.

## Orbit launcher + preset lines (17 Dec 2026, no licence keys)
- Widget 6.4.0 (Phase 7: duplicate script/mount guards, data-language/data-show attrs, language sent with chat/photo, history restore, photo-reply parity; 6.3.0 Phase 3: preset tap re-resolves urlTemplate against public-config clientUrls, scheme guard; 6.2.0 mirror cards[] rendering (safe URLs, React text) + orbit launcher (`cb-orbit` plum/pink disc, ring + scatter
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
  `ecommerce|informative|school|apartment|webcraft|real-estate|generic` (aliases normalised,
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
- Platform defaults PER BUSINESS TYPE (27 Dec 2026): platform registry
  carries `chatbot_preset_lines__<type>` for all 7 types (appearance,
  `businessType` on the entry, seeded defaults when unset). Precedence:
  client own saved set > platform set for the effective type > legacy
  global platform row (recognisable recommended set applies only to its
  type; a legacy platform save of one redirects to that type's key) >
  seeded defaults. Explicit `[]` at any layer = no presets. Client
  registry/portal entry value = effective lines with real
  `source:"client"|"platform"|"default"` + `businessType`.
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
- Sets: `ecommerce|informative|school|apartment|webcraft|real-estate|generic`
  (real-estate: properties/areas/price/book-visit lead/support/website link)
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
`mirror_max_cards`, `mirror_products_path`,
`mirror_product_details_path` (default `/cms/products/public/{slug}`),
`mirror_services_path`, `mirror_service_details_path`
(`/cms/services/public/{slug}`), `mirror_categories_path` (blank default —
WebCraft publishes none), `mirror_portfolio_path`,
`mirror_testimonials_path`, `mirror_team_path`,
`mirror_site_settings_path` (public settings), `mirror_about_path`,
`mirror_terms_path`, `mirror_policies_path` (privacy + refund/return),
`mirror_faq_path`, `mirror_display_name_map`
(`RAW_NAME=Display|বাংলা` per line). About/terms/policies/FAQ default to
`/site-settings/public` (WebCraft publishes those bodies there); each is
its OWN sync source. A source value is a path on the public API base or a
full https URL. URLs: https public only (SSRF guard: no
credentials/private/loopback/link-local/metadata/.local/.internal, DNS
re-checked + redirects re-validated at fetch); list paths end `/public`,
page paths end `/public` or `/public/<page>`, detail templates end
`/public/{slug}` and are fetched only for slugs the public list returned.
Blank skips a source. Own client seeded enabled, base
`https://api.webcraft.com.bd/api`, site `https://webcraft.com.bd`.

Every source type syncs into the client's memory/index (published
KnowledgeEntry + chunks, hash-diffed) on the refresh interval
(`mirror_sync_interval_minutes`, scheduler) or sync-now, and is used in
answering (products/packages/services cards, categories, about, terms,
privacy/refund policies, FAQ/process/contact). Detail payloads merge over
their list rows. A failing source keeps its last snapshot; other sources
still refresh.

- `GET /api/dev/clients/:id/mirror/status` (owner) /
  `GET /api/portal/mirror/status` (portal, own client)
- `POST /api/dev/clients/:id/mirror/sync` (owner) /
  `POST /api/portal/mirror/sync` (portal staff+)

Status: `{clientKey, enabled, state: disabled|never|ok|degraded|failed,
snapshotServed, publicApiBase, siteBaseUrl, syncIntervalMinutes,
lastAttemptAt, lastSuccessAt, nextSyncAt, lastError, counts, cards,
sourceUrls:{<kind>:url}, endpoints:{<kind>:{path, status:
ok|error|never|disabled, count, lastSyncAt, error, ok, statusCode, hash,
at, url}}}` with kinds `products, product-details, services,
service-details, categories, portfolio, testimonials, team,
site-settings, about, terms, policies, faq`; sync adds
`{created, updated, unchanged, removed, preserved}`. Sync disabled ->
409 `MIRROR_DISABLED`; bad URL -> 400 `MIRROR_URL_INVALID`.
503/failure keeps the last snapshot (`degraded` + `snapshotServed:true`).

Chat (`POST /api/chat/message`, stream meta/done too): mirror topics
(product/pricing/package/feature/service/categories/FAQ/process/contact/
support/about/terms/privacy/refund) on a mirror-enabled client add
`cards` (always present, `[]` otherwise; duplicate titles/taglines and
duplicate sources are deduped in the backend payload) and
`mirror:{topic, snapshotServed, lastSuccessAt}` (internal state).
Card: `{id, type:"product"|"package"|"service", slug, productSlug?,
packageId?, image, name, nameBn, tagline, taglineBn, price,
comparePrice, currency:"BDT", priceLabel, priceLabelBn, planType,
features[], featuresBn[], ctaUrl, ctaLabel, ctaLabelBn, demoUrl,
highlighted, sortOrder}`. Package/product `ctaUrl` =
`mirror_site_base_url` + package template (default
`https://webcraft.com.bd/packages/{slug}`).

## Phase 4 — Portal inbox / channels / memory documents (26 Dec 2026, no licence keys)

Portal-session auth on every route; tenant = session clientKey only.
Writes staff+ (viewer read-only). Errors `{success:false, code, message, messageBn}`.

### Inbox / leads / conversations / unanswered
- `GET /api/portal/inbox?tab=leads|conversations|unanswered&search=&status=&page=1&pageSize=20`
  → `data {tab, items, total, page, pageSize, counts:{leads, conversations, unanswered}}`.
  Counts = tenant tab totals (unanswered = open); total = filtered.
  Lead status filter NEW|CONTACTED|CONVERTED|CLOSED; conversation
  active|closed|archived; unanswered open|resolved|handled|ignored.
  Bad tab/status → 400 `INBOX_TAB_INVALID` / `LEAD_STATUS_INVALID`.
- `GET /api/portal/leads/:id` → lead `{id,name,phone,email,address,channel,source,productInterest,optIn,status,assignedTo,note,linkedOrderRef,lastContactedAt,createdAt,updatedAt}`; foreign/missing → 404 `LEAD_NOT_FOUND`.
- `PATCH /api/portal/leads/:id {status?, assignedTo? (string|null), note? (string|null, ≤2000)}`
  (≥1 field; CONTACTED stamps lastContactedAt) → updated lead.
- `GET /api/portal/leads/export.csv?status=&search=` → `text/csv` download
  (columns id,name,phone,email,address,channel,source,productInterest,status,assignedTo,note,optIn,linkedOrderRef,createdAt,updatedAt; max 10,000 rows).
- `GET /api/portal/conversations/:sessionId` → `{id, sessionId, channel, status, visitorId, userId, messageCount, truncated, createdAt, updatedAt, messages:[{id,role,content,intent,createdAt}]}` chronological (≤1,000); missing → 404 `CONVERSATION_NOT_FOUND`.
- `POST /api/portal/unanswered/:id/faq {answer?}` → 201/200
  `{faq, candidate, created, needsAnswer, unanswered, note}`; candidate FAQ
  (approval flow), idempotent per question, unanswered marked handled.
- `POST /api/portal/unanswered/:id/answer {answer}` (staff+) and owner
  `GET /api/dev/clients/:id/unanswered?status=open` +
  `POST /api/dev/clients/:id/unanswered/:uid/answer {answer}` —
  answer-and-learn: the typed answer IS the approval → APPROVED FAQ +
  PUBLISHED memory entry with indexed chunks + queue row resolved + audit,
  in one step (no second approval). → `{learned, faq, memory{chunkCount,
  indexed}, index{chunks}, created, unanswered{resolved:true}, note}`;
  next same/similar question uses the stored answer (`answering.kind="faq"`,
  saved-FAQ badge). Empty answer → 400 `UNANSWERED_ANSWER_REQUIRED`;
  foreign id → 404 `UNANSWERED_NOT_FOUND`; re-answering updates in place.
  Unknown questions with no matched data join the queue (deduped per
  question, `occurrenceCount`/`lastSeenAt` bumped).
- Owner list shapes for the client-FAQs frontend (default unchanged):
  `GET /api/dev/clients/:id/unanswered?status=open&view=tree` also returns
  `tree` (status → intent → question nodes `{key,label,count,children}`);
  `&questionOnly=1` (or `fields=question`) makes `items`/tree children slim
  question-only rows `{id,question,intent,resolved,status,occurrenceCount,
  lastSeenAt,createdAt}`.
- `DELETE /api/dev/clients/:id/unanswered/:uid` (owner) and
  `DELETE /api/portal/unanswered/:id` (staff+) → `{id, deleted:true,
  deletedAt}`. Soft delete (row + learned FAQ/memory kept), tenant-scoped
  (foreign/already-deleted id → 404 `UNANSWERED_NOT_FOUND`), audited
  (`owner.unanswered.delete` / `portal.unanswered.delete`); the row leaves
  every queue list/count.
- `GET /api/public/stats` → `{available, clients, businesses (alias of
  clients), conversations, messagesAnswered, portalUsers, generatedAt}` —
  live counts of non-deleted rows only. A genuine zero is `0` with
  `available:true` (show it as-is, never hide/decorate); a count that
  cannot be read is `null` with `available:false` (never a fabricated 0),
  is not cached, and is sent `Cache-Control: no-store`.

### Channels
- `GET /api/portal/channels` → `{facebook, whatsapp, channels[], licensed:{facebook,whatsapp}, cap:{monthlyMessageCap,messagesThisMonth,capReached}, note}`.
  Channel object: `{channel,id,connected,status,hasToken,pageIdMasked,pageName,phoneNumberIdMasked,displayPhoneNumberMasked,verifiedName,connectedVia,connectedAt,webhookUrl,webhookStatus,webhookSubscribed,lastTest,lastTestAt,lastError,lastEventAt,updatedAt,licensed,licenceReason,gate:{ok,reason}}`.
  No token/secret fields ever; ids masked (`••••7890`).
- `POST /api/portal/channels/facebook/connect {pageId, pageName?, pageAccessToken?}` → 201 channel object (+`webhookSubscribed`, `warning?`).
  `POST /api/portal/channels/whatsapp/connect {phoneNumberId, displayPhoneNumber?, accessToken?}` → 201.
  Blank/omitted token on reconnect keeps the saved token **only for the
  same Page/number**; a different id without a token → 400
  `CHANNEL_CONNECT_INVALID`. Omitted pageName/displayPhoneNumber keep
  the saved values.
  Feature gate → 403 `CHANNEL_FEATURE_NOT_GRANTED`; bad payload → 400
  `CHANNEL_CONNECT_INVALID`; id on another client → 409
  `CHANNEL_ALREADY_CONNECTED`; encryption unconfigured → 503
  `CHANNEL_ENCRYPTION_NOT_CONFIGURED`. Tokens encrypted at rest.
- `POST /api/portal/channels/{facebook|whatsapp}/disconnect` → channel object + `disconnected:true` (token cleared); none connected → 404 `CHANNEL_NOT_CONNECTED`.
- `POST /api/portal/channels/{facebook|whatsapp}/test` → real Graph identity
  call; success `{ok:true, testedAt, identity:{pageIdMasked,pageName}|{phoneNumberIdMasked,displayPhoneNumberMasked,verifiedName,qualityRating}, ...channel}`;
  failure classified 404 `CHANNEL_NOT_CONNECTED` / 403 feature / 422
  `CHANNEL_TOKEN_INVALID` / 502 `CHANNEL_GRAPH_UNREACHABLE|CHANNEL_GRAPH_ERROR`,
  persisted to lastTest/lastError. Cap/toggles gate message handling
  (reported in `gate`/`cap`), not the identity test.

### Memory documents / sources / pagination
- `POST /api/portal/memory/documents` multipart `file` (+ optional
  title/language/visibility/category/status) txt/md/csv/json/pdf/docx ≤5 MB
  → 201 `{document, entry, index:{chunks,reembedded,reused}, extraction}`.
  Published (searchable) unless `status=draft`. Errors: 400
  `DOCUMENT_REQUIRED|DOCUMENT_TYPE_UNSUPPORTED`, 413 `DOCUMENT_TOO_LARGE`,
  422 `DOCUMENT_NO_TEXT`.
- `GET /api/portal/memory/documents?page=&pageSize=&search=` →
  `{items:[document (bodyPreview, filename, format, bytes, chunkCount, searchable, …)], total, page, pageSize, counts:{documents,published,draft,chunks}}`.
- `DELETE /api/portal/memory/documents/:id` → `{id, deleted:true}`; `POST /api/portal/memory/documents/:id/reindex` → `{document, entry, index}`; missing/foreign/non-upload → 404 `DOCUMENT_NOT_FOUND`.
- `GET /api/portal/memory/sources` → `{items:[source + {url,status,progress:{status,pagesFetched,pages,skipped,created,updated,unchanged,errors,startedAt,finishedAt},pages,entries,chunks,errors,lastError,lastFetch,latestRun}], sources, total}`.
- `POST /api/portal/memory/sources {url, maxPages?, status?, scheduleHours?, wait?}` →
  202 `{started:true,status:"queued",url,note}` (poll sources), or with
  `wait:true` 201 `{started:true,status,run,source}`. Unapproved domain /
  SSRF refusals classified as before; bad URL → 400 `MEMORY_SOURCE_URL_INVALID`.
- `POST /api/portal/memory/sources/:id/refresh {wait?}` → 202 queued or 200 run result; `DELETE /api/portal/memory/sources/:id` → `{id,deleted:true,deletedEntries,domain}`; missing → 404 `MEMORY_SOURCE_NOT_FOUND`.
- `GET /api/portal/memory?page=&pageSize=&search=&status=&sourceType=` →
  `{items, entries, total, page, pageSize, counts:{entries,published,draft,documents,websiteEntries,chunks}}` (backend totals, correct >500).
  `GET /api/portal/knowledge?page=&pageSize=` → `{items,total,page,pageSize}` (array form unchanged without pagination params).

### Install
- `GET /api/portal/dashboard` always includes `clientId`,
  `install{clientKey,clientId,apiUrl,snippet,script,react,env,note}` and
  `installSnippet` (== install.snippet). `GET /api/portal/install-snippet`
  returns the same install object. Snippet is canonical everywhere
  (portal, owner create/rotate/embed, own-client):
  `<script src="<backend>/embed/widget.js" data-chatbot-key="<clientID>" data-api-url="<backend>/api" async></script>`.

## Phase 6 — Answering quality loop (26 Dec 2026, backend, no licence keys)

Locked answering process unchanged. Owner scope
`/api/dev/clients/:id/...`, portal scope `/api/portal/...` (viewer reads,
staff writes, tenant = session clientKey). Errors classified
`{success:false, code, message, messageBn}`.

- `GET .../answering/analytics?days=30&inputRatePer1M=&outputRatePer1M=&currency=`
  (alias `.../quality/analytics`; days 0 = all time) →
  `{clientKey, businessType, period, accuracy{thumbsUp, thumbsDown,
  thumbsAccuracy, feedbackCoverage, avgConfidence, confidenceBuckets,
  lowConfidence}, funnel{asked, answered, faqHits, pipelineAnswers,
  clarify, none, answerRate, faqHitRate, clarifyRate, noneRate,
  unanswered{total, occurrences, byStatus, open, resolved, ignored,
  resolutionRate, top[]}, definitions}, clarify{count, rate, threshold},
  faq{total, byStatus, candidates, approved, disabled, rejected,
  candidatesReady, stale, expired, duplicatePairs, totalUses},
  synonyms{total, byStatus, candidates, approved},
  usage{messagesThisMonth, monthlyMessageCap, remaining, capUsedPercent,
  periodRollup}, costVisibility{provider, model, keySource:
  client-own|platform|none, ownKeyConfigured, estimatedAiCalls,
  estimatedTokensIn, estimatedTokensOut, byKind, isEstimate:true,
  billedByUs:false, estimatedCost|null}, trend[]}`.
  `estimatedCost` is non-null only with caller-supplied provider rates —
  own-key usage visibility, never fake billing. Clarify/none outcomes are
  logged log-only from Phase 6 (never candidate FAQ).
- `GET /api/dev/quality/analytics` (owner) → per-client rows + totals
  (asked, rates, thumbs accuracy, FAQ/unanswered counts, usage/cap,
  keySource/provider/model, estimated calls/tokens/cost).
- `POST .../faq/bulk {action: approve|reject|disable|enable, ids[]}` or
  `{action, where:{status: candidate|approved|disabled, promotionReady?,
  search?}}` (max 100; empty where-match = clean no-op) →
  `{action, status, requested, updated, failed, results[{id, ok, status?,
  faq?, error?}]}`. Bad action → 400 `FAQ_BULK_INVALID`.
- Duplicate warnings: FAQ create/update/list rows carry
  `duplicateWarnings[{faqId, question, status, similarity, exact,
  answerSimilarity, severity: exact|high|similar, suggestion}]`
  (non-blocking). `GET .../faq/duplicates?threshold=0.82` →
  `{threshold, total, pairs[{a, b, similarity, exact, answerSimilarity,
  severity, suggestion}]}`.
- `GET .../synonyms?search=&status=&language=&source=&canonical=` filtered
  list (array, as before); `GET .../synonyms/summary` →
  `{total, byStatus, byLanguage, bySource, canonicals[]}`.
- Golden set (50 seeded EN+BN questions per type:
  ecommerce/informative/school/apartment/webcraft/generic, expectations =
  answer kind + any-of keywords, never exact wording):
  `GET .../golden-set` → `{sets[{businessType, total:50, topics[]}]}`;
  `GET .../golden-set?businessType=school` → `{businessType, total,
  questions[]}`. `POST .../golden-set/run {businessType?, limit?,
  questions?[{question, mustContainAny[], topic?, language?}]}` (staff+;
  locked pipeline, learning skipped, concurrency 3) → 201
  `{runId, businessType, total, passed, failed, accuracy, avgScore,
  avgConfidence, byTopic, results[{id, topic, language, question, expected,
  kind, reply, confidence, citations, passed, score, failures,
  suggestions[]}], suggestions[], suggestionCounts}`.
  Wrong → `suggestions[{type: faq|synonym|knowledge, topic, question,
  reason, payload}]`. `GET .../golden-set/runs?limit=` +
  `GET .../golden-set/runs/:runId` (stored report; foreign → 404).
  `POST .../golden-set/fix-suggestions/apply {suggestions[]}` (staff+) →
  `{requested, applied, failed, results[]}`; FAQ/synonym suggestions are
  saved as **candidates only** (FAQ requires a written `payload.answer`),
  knowledge suggestions are guidance only. Migration
  `20261228000000_phase6_quality` (`golden_set_runs`, additive).

## Phase 7 — Install surfaces backend (26 Dec 2026, LOCAL ONLY, no push, no licence keys)
Rows 61/62/63/80/81/86 of the comprehensive checklist (backend/widget half;
frontend PWA polish is the frontend phase).

- **Canonical snippet everywhere** (portal, owner, own-client, CLI init,
  SDK `embedSnippet()`, README): `<script src="<backend>/embed/widget.js"
  data-chatbot-key="<clientID>" data-api-url="<backend>/api" async></script>`.
  Optional `data-language="bn|en"`, `data-show="false"` (load, do not
  mount), `data-title`, `data-greeting`, `data-primary-color`. Duplicate
  script include is ignored; duplicate mounts are ref-counted — exactly one
  widget; no service worker on the client origin. Bare-origin `apiUrl`
  (no path) is normalised to `<origin>/api` by the embed/components.
- **History restore**: `GET /api/chat/history?sessionId=&limit=` (header
  `x-chatbot-client-key`, licence + domain guard as chat) →
  `{sessionId, messages:[{role,content,createdAt,cards,quote}]}` (last 50,
  max 100). Tenant-scoped to the session's client; foreign/unknown session
  = empty list. Read-only, no usage counted.
- **Photo parity**: `POST /api/chat/image-search` accepts `language`
  (`bn|en`, explicit widget language wins over caption detection); the
  widget renders picture replies with cards/sources/recommendations/
  actions/checkout/quick replies exactly like text replies. Chat
  stream/message/action sends carry `language` when the widget language is
  set (prop, script attr, or server config).
- **SDK `@webcraft/chatbot-server` 6.4.0** (private, shipped `dist/`):
  `clientSecret` config / `CHATBOT_CLIENT_SECRET` env sent as
  `x-chatbot-client-secret` on public calls — verified secret satisfies
  the domain allowlist server-to-server (incl. strict no-Origin), wrong/
  revoked = 401 `CLIENT_SECRET_INVALID`/`CLIENT_SECRET_REVOKED` (unchanged
  codes). `frontendUrl` config / `CHATBOT_FRONTEND_URL`|`FRONTEND_URL` env;
  `portalSsoUrl()` builds `<frontend>/portal?sso=<token>` and throws when
  `frontendUrl` is missing (never the backend base). `history()` +
  `embedSnippet()` added.
- **CLI 6.4.0**: `init --framework script` writes the canonical one-liner;
  `next|react` scaffolds a self-contained component (no private npm
  package needed); `ping` checks health + `/embed/widget.js` bundle +
  public-config live with classified refusal output.
- Packages are private (not on the public registry) — docs say so; the
  Next/React copy-one-file path (`store-integration/ChatbotEmbed.tsx`)
  needs no package. Licence keys added: **none**.

Portal licence payload (26 Dec 2026): `GET /api/portal/licence` also carries explicit `clientMode` (insider/outsider/admin-only), the actual owner cap (`monthlyMessageCap`, `capUnlimited`, `messagesThisMonth`, `remainingMessages` — real cap even while locked/expired, null only when truly unlimited) and `features[]` with `included`/`active` owner-approved split. Dashboard/usage carry the same actual cap. No licence keys added.
