/**
 * V6 (A-01) — generic REST connector + knowledge-only mode.
 *
 * Lets one chatbot deployment answer from ANY client's backend, not just
 * the reference Elite Store shop API. Per-client config lives in
 * ClientConfig.config.connector (read also from a top-level
 * ClientConfig.connector Json column if Worker A adds one):
 *
 *   {
 *     "type": "generic-rest" | "webcraft-app" | "knowledge-only",
 *     "baseUrl": "https://shop.example.com",
 *     "authHeader": "Authorization",          // header NAME (default)
 *     "authEnv": "CLIENT_X_API_KEY",          // env var holding the value;
 *                                             // secrets never sit in the DB.
 *                                             // Value may be a template:
 *                                             // authHeader "X-Key: Bearer ${CLIENT_X_API_KEY}"
 *     "endpoints": { "products": "/api/products?search={query}",
 *                    "product": "/api/products/{id}",
 *                    "order": "/api/orders" },
 *     "listPath": "data.items",               // where the array lives
 *     "fieldMap": { "id": "publicId", "name": "title", "price": "salePrice",
 *                   "comparePrice": "regularPrice", "stock": "qty",
 *                   "image": "photo.url", "url": "permalink",
 *                   "description": "details", "category": "cat.name" }
 *   }
 *
 * - generic-rest: endpoints/fieldMap as configured (sane defaults below).
 * - webcraft-app: same engine, defaults = the WebCraft app contract
 *   (docs/CONNECTOR-CONTRACT.md) so a conforming app needs only baseUrl+auth.
 * - knowledge-only: no backend at all — product/order calls return
 *   empty/null and the chat brain answers from the knowledge base alone.
 *
 * Every fetch has a timeout (CONNECTOR_TIMEOUT_MS, default 8000) and
 * failures return empty/null with a log line — a dead client backend must
 * degrade the answer, never crash the chat. testConnection() is the one
 * place errors are reported in full, for the portal's "Test" button.
 */
import { prisma } from "../../../shared/prisma";
import { AppError } from "../../../shared/AppError";
import type { ShopProduct } from "../ShopConnector/shopconnector.types";
import { normaliseConnectorPreset, type ConnectorPreset } from "./connector.catalog";
import { normaliseBusinessType } from "../Presets/preset-lines";
import type { CustomConnectorRoute } from "./connector.custom-routes";

export type ConnectorType = "generic-rest" | "webcraft-app" | "knowledge-only";
export interface ConnectorConfig {
  type: ConnectorType;
  baseUrl?: string;
  authHeader?: string;
  authEnv?: string;
  /** Transient pasted secret: encrypted into connectorRoutes on save,
   *  never stored in the legacy mirror or returned. */
  authSecret?: string;
  secretSet?: boolean;
  endpoints?: { products?: string; product?: string; order?: string;
    properties?: string; property?: string; services?: string; packages?: string };
  listPath?: string;
  itemPath?: string;
  fieldMap?: Record<string, string>;
  timeoutMs?: number;
  // Owner update (frontend c799b4fe): preset + full route editor state are
  // preserved verbatim alongside the engine endpoints mirror.
  preset?: string;
  routes?: Record<string, { method?: string; path?: string }>;
  backendBaseUrl?: string;
  websiteUrl?: string;
  pagePatterns?: string[];
  /** Owner-defined routes beyond the catalog (validated/normalised by
   *  saveConnectorRoutes; the routes view is authoritative on read). */
  customRoutes?: CustomConnectorRoute[];
  /** Normalised client business type + dashboard preselect preset. */
  businessType?: string;
  recommendedPreset?: ConnectorPreset;
}

const DEFAULTS: Record<Exclude<ConnectorType, "knowledge-only">, Required<Pick<ConnectorConfig, "endpoints" | "fieldMap">> & { listPath: string }> = {
  "generic-rest": {
    endpoints: { products: "/products?search={query}", product: "/products/{id}", order: "/orders" },
    listPath: "data",
    fieldMap: { id: "id", name: "name", price: "price", comparePrice: "comparePrice", stock: "stock", image: "image", url: "url", description: "description", category: "category", brand: "brand", sku: "sku" },
  },
  "webcraft-app": {
    endpoints: { products: "/api/chatbot/products?search={query}", product: "/api/chatbot/products/{id}", order: "/api/chatbot/orders" },
    listPath: "data",
    fieldMap: { id: "id", name: "name", price: "price", comparePrice: "comparePrice", stock: "stock", image: "image", url: "url", description: "description", category: "category", brand: "brand", sku: "sku" },
  },
};

export function normaliseConnectorConfig(raw: any): ConnectorConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const typeRaw = String(raw.type || "generic-rest").toLowerCase();
  // A preset name/alias sent as `type` (school, real-estate, ecommerce…)
  // maps onto the engine type and is kept as the canonical preset.
  const presetFromType = ["generic-rest", "webcraft-app", "knowledge-only"].includes(typeRaw)
    ? null : normaliseConnectorPreset(typeRaw);
  const type = presetFromType
    ? presetFromType === "knowledge-only" ? "knowledge-only"
      : presetFromType === "elite-store" ? "webcraft-app" : "generic-rest"
    : typeRaw;
  if (!["generic-rest", "webcraft-app", "knowledge-only"].includes(type)) return null;
  // Unknown preset strings are kept verbatim so saveConnectorRoutes can
  // refuse them (CONNECTOR_PRESET_UNKNOWN) instead of silently customising.
  const preset = normaliseConnectorPreset(raw.preset) || presetFromType
    || (raw.preset ? String(raw.preset) : undefined);
  return {
    type: type as ConnectorType,
    baseUrl: raw.baseUrl ? String(raw.baseUrl).replace(/\/+$/, "") : undefined,
    authHeader: raw.authHeader ? String(raw.authHeader) : undefined,
    authEnv: raw.authEnv ? String(raw.authEnv) : undefined,
    authSecret: typeof (raw.authSecret ?? raw.auth?.secret) === "string" && (raw.authSecret ?? raw.auth?.secret).trim()
      ? String(raw.authSecret ?? raw.auth?.secret).trim() : undefined,
    endpoints: raw.endpoints && typeof raw.endpoints === "object" ? raw.endpoints : undefined,
    listPath: raw.listPath ? String(raw.listPath) : undefined,
    itemPath: raw.itemPath ? String(raw.itemPath) : undefined,
    fieldMap: raw.fieldMap && typeof raw.fieldMap === "object" ? raw.fieldMap : undefined,
    timeoutMs: Number(raw.timeoutMs) > 0 ? Number(raw.timeoutMs) : undefined,
    preset,
    routes: raw.routes && typeof raw.routes === "object" ? raw.routes : undefined,
    backendBaseUrl: raw.backendBaseUrl ? String(raw.backendBaseUrl).replace(/\/+$/, "") : undefined,
    websiteUrl: raw.websiteUrl ? String(raw.websiteUrl).replace(/\/+$/, "") : undefined,
    pagePatterns: Array.isArray(raw.pagePatterns) ? raw.pagePatterns.map(String) : undefined,
    // Pass-through only here; saveConnectorRoutes validates/normalises
    // (unique slug keys, max 50) before anything is written.
    customRoutes: raw.customRoutes !== undefined ? raw.customRoutes : undefined,
    businessType: raw.businessType ? String(raw.businessType) : undefined,
    recommendedPreset: normaliseConnectorPreset(raw.recommendedPreset) || undefined,
  };
}

/** Stored config for a client: ClientConfig.connector ?? ClientConfig.config.connector.
 *  businessType is enriched from the client row (source of truth). */
export async function storedConnectorConfig(clientKey: string): Promise<ConnectorConfig | null> {
  const row: any = await prisma.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  if (!row) return null;
  const cfg = normaliseConnectorConfig(row.connector ?? row.config?.connector);
  if (!cfg) return null;
  const businessType = row.businessType || row.config?.businessType || cfg.businessType;
  return businessType ? { ...cfg, businessType: normaliseBusinessType(businessType) } : cfg;
}

const getPath = (obj: any, path?: string): any => {
  if (!path) return obj;
  return path.split(".").reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);
};

function authHeaders(cfg: ConnectorConfig): Record<string, string> {
  const spec = (cfg.authHeader || "Authorization").trim();
  const envValue = cfg.authEnv ? process.env[cfg.authEnv] || "" : "";
  if (spec.includes(":")) {
    const [name, ...rest] = spec.split(":");
    const template = rest.join(":").trim();
    const value = template.replace(/\$\{([A-Z0-9_]+)\}/gi, (_m, name2) => process.env[name2] || "");
    return value ? { [name.trim()]: value } : {};
  }
  if (!envValue) return {};
  // Bare token in the env var → Bearer scheme for Authorization, raw otherwise.
  const value = spec.toLowerCase() === "authorization" && !/^(bearer|basic)\s/i.test(envValue) ? `Bearer ${envValue}` : envValue;
  return { [spec]: value };
}

function assertBaseUrlAllowed(baseUrl: string): void {
  let u: URL;
  try { u = new URL(baseUrl); } catch { throw new AppError(400, `Connector baseUrl is not a valid URL: ${baseUrl}`); }
  if (!/^https?:$/.test(u.protocol)) throw new AppError(400, "Connector baseUrl must be http(s).");
  const host = u.hostname.toLowerCase();
  const isPrivate = host === "localhost" || host.endsWith(".local") || /^127\./.test(host) || /^10\./.test(host)
    || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host === "::1";
  // SSRF guard in production; local mocks in dev/test stay usable.
  if (isPrivate && process.env.NODE_ENV === "production" && process.env.CONNECTOR_ALLOW_PRIVATE !== "true") {
    throw new AppError(400, "Connector baseUrl points to a private/local address, which is blocked in production (set CONNECTOR_ALLOW_PRIVATE=true only for a trusted internal service).");
  }
}

interface FetchOutcome { ok: boolean; status: number; json: any; ms: number; error?: string }
async function connectorFetch(cfg: ConnectorConfig, path: string, init: { method?: string; body?: unknown } = {}): Promise<FetchOutcome> {
  const base = String(cfg.baseUrl || "").replace(/\/+$/, "");
  assertBaseUrlAllowed(base);
  const url = /^https?:\/\//i.test(path) ? path : `${base}${path.startsWith("/") ? path : `/${path}`}`;
  const timeout = cfg.timeoutMs || Math.max(1000, Number(process.env.CONNECTOR_TIMEOUT_MS || 8000) || 8000);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  const started = Date.now();
  try {
    const r = await fetch(url, {
      method: init.method || "GET",
      signal: ctrl.signal,
      headers: { accept: "application/json", ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...authHeaders(cfg) },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
    const json: any = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, json, ms: Date.now() - started, ...(r.ok ? {} : { error: `HTTP ${r.status}` }) };
  } catch (e: any) {
    return { ok: false, status: 0, json: null, ms: Date.now() - started, error: e?.name === "AbortError" ? `Timed out after ${timeout}ms` : String(e?.message || e) };
  } finally { clearTimeout(timer); }
}

const num = (v: any): number | undefined => {
  const n = Number(v);
  return v !== undefined && v !== null && v !== "" && Number.isFinite(n) ? n : undefined;
};

export function mapProduct(raw: any, fieldMap: Record<string, string>): ShopProduct | null {
  if (!raw || typeof raw !== "object") return null;
  const f = (key: string) => getPath(raw, fieldMap[key] || key);
  const id = f("id") ?? raw.slug;
  const name = f("name");
  if (id === undefined || id === null || !name) return null;
  const category = f("category");
  const brand = f("brand");
  return {
    id: String(id),
    slug: raw.slug ? String(raw.slug) : undefined,
    name: String(name),
    price: num(f("price")),
    comparePrice: num(f("comparePrice")),
    stock: num(f("stock")),
    image: f("image") ? String(f("image")) : undefined,
    url: f("url") ? String(f("url")) : undefined,
    description: f("description") ? String(f("description")) : undefined,
    shortDescription: f("shortDescription") ? String(f("shortDescription")) : undefined,
    category: category ? String(typeof category === "object" ? category.name || "" : category) || undefined : undefined,
    brand: brand ? String(typeof brand === "object" ? brand.name || "" : brand) || undefined : undefined,
    sku: f("sku") ? String(f("sku")) : undefined,
    rating: num(f("rating")),
    reviewCount: num(f("reviewCount")),
    status: raw.status ? String(raw.status) : undefined,
    variants: Array.isArray(raw.variants) ? raw.variants : undefined,
  } as ShopProduct;
}

function resolved(cfg: ConnectorConfig) {
  const d = cfg.type === "knowledge-only" ? null : DEFAULTS[cfg.type];
  return {
    endpoints: { ...(d?.endpoints || {}), ...(cfg.endpoints || {}) },
    fieldMap: { ...(d?.fieldMap || {}), ...(cfg.fieldMap || {}) },
    listPath: cfg.listPath ?? d?.listPath,
  };
}

export const ConnectorService = {
  async getConfig(clientKey: string): Promise<ConnectorConfig | null> {
    const legacy = await storedConnectorConfig(clientKey);
    try {
      const { loadConnectorRoutes, connectorRoutesView, recommendedConnectorPreset } =
        await import("./connector.routes-config");
      const view: any = connectorRoutesView(await loadConnectorRoutes(clientKey), legacy?.businessType);
      if (view) return { ...(legacy || {}), ...view,
        type: (legacy?.type || view.type) as ConnectorType,
        baseUrl: legacy?.baseUrl || view.baseUrl,
        endpoints: { ...(view.endpoints || {}), ...(legacy?.endpoints || {}) } } as ConnectorConfig;
      if (legacy) return { ...legacy,
        recommendedPreset: recommendedConnectorPreset(legacy.businessType) };
    } catch { /* legacy only */ }
    return legacy;
  },

  /** Persist into ClientConfig.config.connector (merge — other config keys survive). */
  async saveConfig(clientKey: string, raw: any): Promise<ConnectorConfig> {
    const cfg = normaliseConnectorConfig(raw);
    if (!cfg) throw new AppError(400, 'connector.type must be "generic-rest", "webcraft-app", "knowledge-only" or a connector preset (elite-store, school, apartment, webcraft, real-estate, custom).');
    if (cfg.type !== "knowledge-only") {
      if (!cfg.baseUrl) throw new AppError(400, "connector.baseUrl is required unless type is knowledge-only.");
      assertBaseUrlAllowed(cfg.baseUrl);
    }
    const row: any = await prisma.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
    if (!row) throw new AppError(404, `Unknown clientKey "${clientKey}". Provision the client first.`);
    const rowBusinessType = row.businessType || row.config?.businessType;
    if (rowBusinessType) cfg.businessType = normaliseBusinessType(rowBusinessType);
    else if (cfg.businessType) cfg.businessType = normaliseBusinessType(cfg.businessType);
    // Keep the canonical route definitions in sync when the payload carries
    // preset/routes (frontend editor) — memory fetch reads those. This runs
    // FIRST: its Phase 0 guard (409 CONNECTOR_ROUTES_LOAD_FAILED when saved
    // routes exist but cannot be loaded, unless the payload carries
    // confirmOverwrite:true after an explicit user confirm) must refuse
    // before ANY write, so a refused save changes nothing at all.
    let savedView: any = null;
    if (cfg.preset || cfg.routes || cfg.customRoutes !== undefined) {
      try {
        const { saveConnectorRoutes, connectorRoutesView, presetRoutes, recommendedConnectorPreset, loadConnectorRoutes } =
          await import("./connector.routes-config");
        cfg.recommendedPreset = recommendedConnectorPreset(cfg.businessType);
        // Preset named but no routes sent: seed the preset route map
        // instead of saving an empty route set under that preset name.
        const seed = cfg.preset && !cfg.routes ? presetRoutes(cfg.preset) : null;
        // A customRoutes-only save must not wipe the catalog routes (and
        // vice versa): fall back to the stored definitions for whatever
        // this payload did not carry.
        const existing = !cfg.routes && !seed ? await loadConnectorRoutes(clientKey) : null;
        const saved = await saveConnectorRoutes(clientKey, {
          preset: cfg.preset || existing?.preset || "custom", businessType: cfg.businessType,
          backendBaseUrl: cfg.backendBaseUrl || cfg.baseUrl || existing?.backendBaseUrl,
          websiteUrl: cfg.websiteUrl ?? existing?.websiteUrl,
          routes: cfg.routes || seed?.routes || existing?.routes || {},
          // Explicit customRoutes replaces; omitted preserves stored ones.
          ...(cfg.customRoutes !== undefined ? { customRoutes: cfg.customRoutes } : {}),
          pagePatterns: cfg.pagePatterns ?? seed?.pagePatterns ?? existing?.pagePatterns,
          fieldMapping: cfg.fieldMap || cfg.listPath || cfg.itemPath
            ? { listPath: cfg.listPath, itemPath: cfg.itemPath, fields: cfg.fieldMap }
            : seed?.fieldMapping ?? existing?.fieldMapping,
          auth: { headerName: cfg.authHeader, envName: cfg.authEnv ?? "",
            ...(cfg.authSecret ? { secret: cfg.authSecret } : {}) },
          timeoutMs: cfg.timeoutMs ?? existing?.timeoutMs,
        }, { confirmOverwrite: raw?.confirmOverwrite === true });
        savedView = connectorRoutesView(saved);
        // Keep the legacy connector mirror in step with the normalised
        // custom routes actually stored.
        cfg.customRoutes = savedView.customRoutes;
      } catch (e: any) {
        if (e?.status && e.status < 500) throw e;
      }
    }
    delete cfg.authSecret; // encrypted at rest in connectorRoutes only
    // Re-read: saveConnectorRoutes updated config.connectorRoutes; merging
    // into the stale row would clobber it.
    const fresh: any = await prisma.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
    const base = (fresh?.config && typeof fresh.config === "object" ? fresh.config
      : row.config && typeof row.config === "object" ? row.config : {}) as object;
    await prisma.clientConfig.update({ where: { clientKey },
      data: { config: { ...base, connector: cfg } as any } });
    if (savedView) return { ...cfg, ...savedView, type: cfg.type } as ConnectorConfig;
    if (!cfg.recommendedPreset) {
      try {
        const { recommendedConnectorPreset } = await import("./connector.routes-config");
        cfg.recommendedPreset = recommendedConnectorPreset(cfg.businessType);
      } catch { /* recommendation is advisory only */ }
    }
    return cfg;
  },

  async searchProducts(clientKey: string, query: string, override?: ConnectorConfig): Promise<ShopProduct[]> {
    const cfg = override || (await storedConnectorConfig(clientKey));
    if (!cfg || cfg.type === "knowledge-only" || !cfg.baseUrl) return [];
    const { endpoints, fieldMap, listPath } = resolved(cfg);
    const path = String(endpoints.products || "").replace("{query}", encodeURIComponent(query || ""));
    const r = await connectorFetch(cfg, path).catch((e: any) => ({ ok: false, json: null, error: e?.message } as FetchOutcome));
    if (!r.ok) { console.error(`[connector] products search failed for ${clientKey}: ${r.error || r.status}`); return []; }
    const list = getPath(r.json, listPath) ?? r.json?.data ?? r.json;
    const arr = Array.isArray(list) ? list : Array.isArray(list?.items) ? list.items : [];
    return arr.map((p: any) => mapProduct(p, fieldMap)).filter(Boolean) as ShopProduct[];
  },

  async productById(clientKey: string, id: string, override?: ConnectorConfig): Promise<ShopProduct | null> {
    const cfg = override || (await storedConnectorConfig(clientKey));
    if (!cfg || cfg.type === "knowledge-only" || !cfg.baseUrl) return null;
    const { endpoints, fieldMap } = resolved(cfg);
    const path = String(endpoints.product || "").replace("{id}", encodeURIComponent(id));
    const r = await connectorFetch(cfg, path).catch((e: any) => ({ ok: false, json: null, error: e?.message } as FetchOutcome));
    if (!r.ok) { console.error(`[connector] product fetch failed for ${clientKey}: ${r.error || r.status}`); return null; }
    const item = getPath(r.json, cfg.itemPath) ?? r.json?.data ?? r.json;
    return mapProduct(item, fieldMap);
  },

  /** Forward an order payload to the client's order endpoint. Throws AppError on failure (caller decides fallback). */
  async createOrder(clientKey: string, payload: unknown, override?: ConnectorConfig): Promise<any> {
    const cfg = override || (await storedConnectorConfig(clientKey));
    if (!cfg || cfg.type === "knowledge-only") throw new AppError(501, "This client has no order connector (knowledge-only). Record the request as a lead instead.");
    if (!cfg.baseUrl) throw new AppError(503, "Connector baseUrl is not configured for this client.");
    const { endpoints } = resolved(cfg);
    const r = await connectorFetch(cfg, String(endpoints.order || "/orders"), { method: "POST", body: payload });
    if (!r.ok) throw new AppError(502, `Order connector failed: ${r.error || `HTTP ${r.status}`}${r.json?.message ? ` — ${r.json.message}` : ""}`);
    return r.json?.data ?? r.json;
  },

  /**
   * POST /connector/test — probe the products endpoint with an empty (or
   * given) query and report honestly: reachable? auth accepted? how many
   * products mapped, with one sample. Accepts an unsaved override config so
   * the portal can test before saving. knowledge-only always "passes"
   * with mode noted — there is nothing to reach.
   */
  async testConnection(clientKey: string, overrideRaw?: any, query = ""): Promise<Record<string, unknown>> {
    const cfg = overrideRaw ? normaliseConnectorConfig(overrideRaw) : await storedConnectorConfig(clientKey);
    if (!cfg) return { ok: false, configured: false, message: "No connector is configured for this client yet." };
    if (cfg.type === "knowledge-only") {
      return { ok: true, configured: true, type: cfg.type, message: "Knowledge-only mode: the chatbot answers from the knowledge base; no product/order backend is called." };
    }
    if (!cfg.baseUrl) return { ok: false, configured: true, type: cfg.type, message: "connector.baseUrl is missing." };
    const { endpoints, fieldMap, listPath } = resolved(cfg);
    const path = String(endpoints.products || "").replace("{query}", encodeURIComponent(query));
    let r: FetchOutcome;
    try {
      r = await connectorFetch(cfg, path);
    } catch (e: any) {
      return { ok: false, configured: true, type: cfg.type, message: e?.message || "Connector test failed." };
    }
    if (!r.ok) {
      return {
        ok: false, configured: true, type: cfg.type, status: r.status, ms: r.ms,
        message: r.status === 401 || r.status === 403
          ? `The backend refused the connector credentials (HTTP ${r.status}). Check authHeader/authEnv.`
          : `Products endpoint failed: ${r.error || `HTTP ${r.status}`}.`,
      };
    }
    const list = getPath(r.json, listPath) ?? r.json?.data ?? r.json;
    const arr = Array.isArray(list) ? list : Array.isArray(list?.items) ? list.items : null;
    if (!arr) {
      return { ok: false, configured: true, type: cfg.type, status: r.status, ms: r.ms, message: `Reached the backend but found no product array at listPath "${listPath || "(root)"}". Adjust listPath/fieldMap.` };
    }
    const mapped = arr.map((p: any) => mapProduct(p, fieldMap)).filter(Boolean) as ShopProduct[];
    return {
      ok: mapped.length > 0 || arr.length === 0, configured: true, type: cfg.type, status: r.status, ms: r.ms,
      productsReturned: arr.length, productsMapped: mapped.length,
      sample: mapped[0] ? { id: mapped[0].id, name: mapped[0].name, price: mapped[0].price, stock: mapped[0].stock } : null,
      message: arr.length && !mapped.length
        ? "Reached the backend but no product could be mapped — check fieldMap (id/name paths)."
        : "Connector is working.",
    };
  },
};
