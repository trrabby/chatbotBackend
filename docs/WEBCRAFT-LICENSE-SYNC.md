# WebCraft → Chatbot licence push (per client)

The chatbot receives each client's licence from WebCraft the same way the store does: WebCraft **pushes**, the chatbot stores it,
and every check is a fast cached read. Nothing here calls WebCraft; if WebCraft is down the last pushed licence keeps working.

## 1. One-time setup
1. In the chatbot `.env`: `WEBCRAFT_LICENSE_KEY=<long random secret>` — give the **same** value to WebCraft. (Blank = endpoint answers 503.)
2. In WebCraft, add the chatbot as a push target: `POST https://<chatbot-host>/api/internal/license-sync` (`/internal/license-sync` also works).
3. Per client, WebCraft sends that shop's **chatbot client key** (the shop's `NEXT_PUBLIC_CHATBOT_KEY`). A key the chatbot has never seen creates the client
   automatically (`WEBCRAFT_AUTO_PROVISION=false` to forbid that and require the developer console first).

## 2. The request
```
POST /api/internal/license-sync
Authorization: Bearer <WEBCRAFT_LICENSE_KEY>
Content-Type: application/json

{ "clientKey": "ck_AbC123…",                 // which shop (or header x-chatbot-client-key, or /license-sync/<clientKey>)
  "shopName": "Bella Boutique",              // optional, used when the client is created
  "status": "ACTIVE",                        // TRIAL | ACTIVE | PAST_DUE | SUSPENDED | CANCELLED | EXPIRED
  "planType": "MONTHLY", "tier": "PRO",      // optional, informational
  "validUntil": "2027-01-31T23:59:59Z",      // ISO datetime or null
  "chatbot": true, "chatbotImageSearch": true, "chatbotShopping": true, "chatbotReturns": false,
  "chatbotGift": false, "chatbotStockAlerts": true, "chatbotMessenger": false,
  "chatbotMonthlyMessages": 5000 }           // optional cap; omit / null = unlimited
```
Flat feature flags, exactly like the store: values may be `true/false`, numbers, strings or `null`. Unknown flags are kept. Every push **replaces** the
client's feature set, so removing a flag in WebCraft removes it here at the next push.

Response: `200 { "synced": true, "syncedAt": "…", "created": false }`. Errors: `400` (bad payload — message says why), `401` (wrong key), `404` (unknown
client and auto-provision off), `503` (key not configured). `GET /api/internal/license-sync/<clientKey>` (same auth) returns what the chatbot currently holds, for reconciliation.

## 3. What each status does (identical to the store, one deliberate difference)
| Pushed | Chatbot |
|---|---|
| ACTIVE / TRIAL, valid-until empty or future | **works**, features as pushed |
| PAST_DUE | **keeps working** (grace period) |
| SUSPENDED / EXPIRED | **locked** |
| any status with valid-until in the past | **locked** (expired) |
| CANCELLED with a future valid-until | works until that date (paid period) |
| CANCELLED with **no** valid-until | locked — *the store leaves this open forever; the chatbot treats it as a mistake* |
| client not pushed yet (created as "managed by WebCraft") | locked until the first push (`CHATBOT_LOCK_UNTIL_FIRST_SYNC=false` to disable) |
A feature is on only when its key is present and `true`. A pushed licence takes effect **immediately** (the 30 s cache is cleared by the push).

## 4. Feature keys the chatbot understands
`chatbot` (master) · `chatbotImageSearch` · `chatbotShopping` · `chatbotReturns` · `chatbotGift` · `chatbotStockAlerts` · `chatbotMessenger` · `chatbotMonthlyMessages` (number).
Add these to WebCraft's feature catalogue so they can be sold per plan. Over the monthly cap the assistant replies politely instead of erroring.

## 5. In the developer console
A WebCraft-managed client is marked **WebCraft**, shows its last push (and the last push *problem*, if any), and is **read-only** unless you tick "Edit anyway"
(the next push overwrites it). Clients you create by hand are "Manual" and fully editable.
