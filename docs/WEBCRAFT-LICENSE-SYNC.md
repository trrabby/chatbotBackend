# WebCraft → Chatbot licence push (per client, owner-managed split)

Locked model (17 Dec 2026): the **Owner Portal** wholly manages client
create, features, monthly cap, rate limit, domain, channels, memory,
settings and the client secret — in every mode. **WebCraft push** applies
ONLY status / billing / expiry / renewal / suspend / policy and **never
overwrites** owner features/cap/domain/rate.

## Setup
1. Create the client in the Owner Portal wizard: name, mode
   `insider` (parent product project licence key) or `outsider` (new
   licence key issued in WebCraft), licence key, domain (required),
   features, monthly cap, rate limit, owner email. The key is stored
   hashed and never shown. Submission issues the public clientID,
   install snippet and portal invite.
2. WebCraft pushes to `POST /api/internal/license-sync[/:clientKey]` with
   `Authorization: Bearer <that client's licence key>`. There is no
   global/shared key (`WEBCRAFT_LICENSE_KEY` env is a deprecated legacy
   fallback only — leave unset).

## Request
```json
{ "clientKey": "ck_…", "status": "ACTIVE", "planType": "MONTHLY",
  "tier": "PRO", "validUntil": "2027-01-31T23:59:59Z",
  "billingStatus": "PAID", "maintenanceMode": false }
```
Flat payload; policy fields are first-class. Feature flags / cap / domain /
rate keys, if present, are **ignored and reported** in `ignoredFields`
(they belong to the Owner Portal). Response:
`200 {synced:true, syncedAt, created, appliedFields, ignoredFields}`.
Errors are classified `{success:false, code, message}`: 401
`INVALID_LICENCE_KEY` / `LICENCE_KEY_REQUIRED`, 403 `ADMIN_ONLY_CLIENT`,
404 `CLIENT_NOT_FOUND` (create in Owner Portal first; legacy
`WEBCRAFT_AUTO_PROVISION=true` auto-creates and seeds features once),
400 `LICENCE_STATUS_INVALID` / `LICENCE_VALID_UNTIL_INVALID`.

## Status semantics
ACTIVE/TRIAL works · PAST_DUE grace (works) · SUSPENDED/EXPIRED locked ·
past validUntil locked · CANCELLED future validUntil works until then,
no validUntil locked · provisional renewal works with under-review notice.
Owner-created clients are live before the first push; suspend locks,
active unlocks, owner features stay intact. Push takes effect immediately.
Drift: `GET /api/internal/license-status[/:clientKey]` (same auth) returns
status/plan/tier/validUntil + effective owner features + policy flat.
