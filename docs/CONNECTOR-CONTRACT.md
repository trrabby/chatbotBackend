# Connector Contract — connecting any client app to the WebCraft Chatbot (V6, A-01/A-02)

One chatbot deployment serves many clients. Each client is identified by a
**clientKey** (issued by WebCraft, the only commercial commander — licence,
provisioning and suspension all flow from WebCraft; the chatbot only
executes and reports back). How the chatbot reaches a client's own data is
the **connector**, configured per client. There are three connector types:

| Type | When | Chatbot behaviour |
|---|---|---|
| `webcraft-app` | The client's app is built by WebCraft and implements §2 below | Zero-mapping: only `baseUrl` + auth needed |
| `generic-rest` | Any other backend with a REST product/order API | Endpoints + field mapping configured per client (§3) |
| `knowledge-only` | No backend (service business, brochure site, …) | Answers from the client's knowledge base only; product/order questions get an honest "contact us" path, leads are captured |

The connector config is stored per client in `ClientConfig.config.connector`
(JSON) and managed through the portal / operator API (§5). **Secrets never
live in that JSON** — it holds only the *name* of an environment variable
(`authEnv`) whose value the chatbot server holds.

---

## 1. Principles every connector follows

1. **Live facts, never invented.** Price, stock and order status are fetched
   live from the client backend at answer time. If the fetch fails or times
   out (default 8s, `CONNECTOR_TIMEOUT_MS`), the chatbot says it could not
   check right now — it never guesses a price.
2. **Read-mostly.** The chatbot reads products; the only write is creating an
   order (§2.3 / §3), and only when the client's licence + settings allow
   ordering. Otherwise the request is recorded as a lead for follow-up and
   the customer is told the team will confirm — never a fake order number.
3. **Licence-gated.** A suspended/expired licence, or a missing feature key,
   stops the channel regardless of connector health. Channel keys:
   `chatbotMessenger` (Facebook), **`whatsappChannel`** (WhatsApp, new in V6).
4. **Fail-soft.** A dead client backend degrades answers; it never crashes
   chat for other clients.

---

## 2. WebCraft-app contract (`type: "webcraft-app"`)

A WebCraft-built app (Elite Store, Apartment Owner OS, School, future
sector apps) exposes three endpoints under its own API base. The chatbot is
configured with just:

```json
{ "type": "webcraft-app", "baseUrl": "https://app.example.com",
  "authHeader": "Authorization", "authEnv": "CLIENT_X_CONNECTOR_KEY" }
```

### 2.1 Auth

Every connector request carries the header named by `authHeader`
(default `Authorization: Bearer <value of $authEnv>`). The app must reject
requests without the shared connector key (issued per client, rotatable in
WebCraft). The key is a server-to-server secret: never expose it to a
browser, never accept it from end users.

### 2.2 Tools (read)

```
GET /api/chatbot/products?search={query}&limit=20
→ 200 { "success": true, "data": [ Product, … ] }

GET /api/chatbot/products/{id}
→ 200 { "success": true, "data": Product }        (404 when unknown)
```

`Product` — the normalised shape the chatbot consumes (extra fields ignored):

```json
{
  "id": "public-id-or-slug",        // required, stable
  "name": "Product name",           // required
  "price": 1250,                    // effective selling price, number
  "comparePrice": 1500,             // optional, original price if discounted
  "stock": 14,                      // optional; 0 = out of stock
  "image": "https://…/photo.jpg",   // optional, absolute URL
  "url": "https://…/product/slug",  // optional, absolute storefront URL
  "description": "…",               // optional
  "category": "Category name",      // optional
  "brand": "Brand name",            // optional
  "sku": "SKU-1"                    // optional
}
```

Rules: `price` is the price the customer would actually pay now (flash-sale
price when a sale is live, with the regular price in `comparePrice`).
Search must match name/category/brand/tags in Bangla and English as stored.
Return at most ~20 items, best matches first; an empty array means "no
match", not an error.

Apps whose "products" are not shop products (flats, courses, services) map
their catalogue onto the same shape: `name` = title, `price` = rent/fee,
`stock` = availability count, `url` = detail page. The chatbot's product
tools then work unchanged.

### 2.3 Order (write, optional)

```
POST /api/chatbot/orders
{ "firstName": "…", "phone": "01…",
  "address": { "fullName": "…", "phone": "01…", "roadLine": "…", "city": "…" },
  "items": [ { "productId": "…", "variantId": 1, "quantity": 1 } ],
  "source": "chatbot", "channel": "web" | "messenger" | "whatsapp" }
→ 201 { "success": true, "data": { "orderNumber": "…" } }
```

The app validates stock/price server-side and computes all money itself
(delivery, gift wrap, discounts) — the chatbot never sends prices it
expects the app to trust. On any non-2xx the chatbot records a lead and
tells the customer the team will confirm by phone.

### 2.4 Config & health the app may expose (optional)

```
GET /api/chatbot/config   → { "success": true, "data": { "shopName": "…", "currency": "BDT" } }
GET /api/chatbot/health   → { "success": true, "data": { "ok": true } }
```

### 2.5 SSO (portal sign-in from the client app)

Client owners sign in to the chatbot portal either with portal credentials
or via **SSO from their WebCraft app / WebCraft itself**: the issuer signs a
short-lived token (HMAC-SHA256 with the per-client SSO secret held in env,
`{ clientKey, email, role: "owner"|"staff"|"viewer", exp, jti }`, ≤ 5 min,
single-use `jti` replay guard) and redirects the owner to the portal SSO
endpoint. The chatbot verifies signature, expiry and replay, then mints its
own portal session (raw token never stored — SHA-256 hash only). SSO never
grants operator/admin rights and never widens the licence.

---

## 3. Generic REST connector (`type: "generic-rest"`)

For non-WebCraft backends. Full config example:

```json
{
  "type": "generic-rest",
  "baseUrl": "https://shop.example.com",
  "authHeader": "X-Api-Key",
  "authEnv": "CLIENT_X_API_KEY",
  "endpoints": {
    "products": "/api/v1/items?q={query}",
    "product": "/api/v1/items/{id}",
    "order": "/api/v1/orders"
  },
  "listPath": "data.items",
  "itemPath": "data",
  "fieldMap": {
    "id": "publicId", "name": "title", "price": "salePrice",
    "comparePrice": "regularPrice", "stock": "qty",
    "image": "photo.url", "url": "permalink",
    "description": "details", "category": "cat.name", "brand": "brand.name"
  },
  "timeoutMs": 8000
}
```

- `endpoints.products` may contain `{query}`; `endpoints.product` must
  contain `{id}`. Paths are relative to `baseUrl` (absolute URLs allowed).
- `listPath` / `itemPath` are dot paths to the array / object inside the
  JSON response (defaults: `data`, then root / `data`).
- `fieldMap` maps each normalised Product field (§2.2) to a dot path in the
  client's payload. Unmapped fields fall back to the same-named field.
  Items without a mapped `id` or `name` are dropped, never invented.
- `authHeader` is a header **name** whose value comes from `$authEnv`
  (`Authorization` values get a `Bearer ` prefix unless already schemed),
  or a full template: `"X-Key: Bearer ${CLIENT_X_API_KEY}"`.
- Order payloads are forwarded as-is to `endpoints.order`; the response's
  `data` (or root) is returned to the caller.
- Private/local `baseUrl`s are refused in production (SSRF guard) unless
  `CONNECTOR_ALLOW_PRIVATE=true` for a trusted internal service.

## 4. Knowledge-only (`type: "knowledge-only"`)

```json
{ "type": "knowledge-only" }
```

No backend calls are made. Product search returns nothing, order creation
is refused with a clear error (callers record a lead instead), and answers
come from the client's published knowledge entries. The connector test
reports this mode as healthy — there is nothing to reach.

## 5. Managing the connector (chatbot API)

Auth for all of these: operator `x-admin-key: <CHATBOT_ADMIN_KEY>`, or a
portal session `Authorization: Bearer <token>` (bound to its own clientKey;
cross-client access is 403).

```
GET  /api/connector/config?clientKey=…          → stored config (env var NAME only, never a secret value)
POST /api/connector/config  { clientKey, connector: {…} }
POST /api/connector/test    { clientKey, connector?: {…unsaved…}, query?: "…" }
     → { ok, type, status, ms, productsReturned, productsMapped,
         sample: { id, name, price, stock } | null, message }
```

Test before saving: pass the candidate `connector` object to `/test` — it
probes the products endpoint and reports reachability, credential refusal
(401/403), list-path and field-mapping problems in plain language.

## 6. Channels that ride on the connector (summary)

Facebook Pages and WhatsApp numbers are connected **per client** and stored
encrypted (AES-256-GCM, `CHANNEL_ENCRYPTION_KEY` or
`SETTINGS_ENCRYPTION_KEY`); Meta webhooks route by Page id /
`phone_number_id` to the owning client, and replies use that client's own
token plus this connector for product facts. WhatsApp free-form text is
only sent inside Meta's 24-hour window; outside it an approved template is
required. Full endpoint list: `src/app/modules/Channels/channels.route.ts`.
