/**
 * Owner update 17 Dec 2026 — flexible per-client connector ROUTE definitions.
 *
 * One client's backend is never assumed to look like another's. The owner
 * (or portal staff) defines, per client, where each kind of data lives:
 *
 *   config.connectorRoutes = {
 *     preset: "elite-store" | "generic-rest" | "knowledge-only" | "custom",
 *     backendBaseUrl: "https://api.shop.example.com",
 *     websiteUrl: "https://shop.example.com",
 *     routes: {
 *       productList:   { path: "/products?limit=100", method: "GET" },
 *       productDetail: { path: "/products/{slug}", method: "GET" },
 *       productSearch: { path: "/products?search={query}", method: "GET" },
 *       categoryList:  { path: "/categories", method: "GET" },
 *       orderTrack:    { path: "/orders/track/{orderId}", method: "GET" },
 *       delivery/policy/faq/about/contact: page paths on websiteUrl,
 *       sitemap: { path: "/sitemap.xml" }
 *     },
 *     pagePatterns: ["/product/{slug}", "/category/{slug}", "/pages/{slug}"],
 *     fieldMapping: { listPath: "data.items", itemPath: "data",
 *                     fields: { id:"id", name:"title", description:"details",
 *                               category:"cat.name", brand:"brand.name",
 *                               sku:"sku", price:"salePrice", stock:"qty",
 *                               url:"permalink", image:"photo.url" } },
 *     auth: { headerName: "x-api-key", secretEncrypted: "enc:v1:…", secretSet: true },
 *     timeoutMs: 8000
 *   }
 *
 * The auth secret is AES-256-GCM encrypted at rest (platform.crypto) and
 * NEVER returned — views carry only auth.secretSet. Memory website fetch
 * consumes these definitions (KnowledgeBase/website.crawl); with none
 * defined, manual/knowledge-only memory still works and a website run
 * explains that routes or a website URL must be defined first.
 */
import { prisma } from "../../../shared/prisma";
import { ClassifiedError } from "../../../shared/errors";
import { decryptSecret, encryptSecret } from "../Platform/platform.crypto";
import {
  DISABLED_MODULES, ELITE_CATALOG, ELITE_FIELD_MAPPING, catalogByKey, routeVarDefaults,
  type RouteMethod,
} from "./connector.catalog";
export { DISABLED_MODULES, ELITE_CATALOG } from "./connector.catalog";

const db = prisma as any;
/** Catalog keys (Elite-verified) + legacy categoryProducts for old configs. */
export const ROUTE_KEYS = [...ELITE_CATALOG.map((c) => c.key), "categoryProducts"] as const;
/**
 * Frontend editor route keys (chatbotFrontend lib/ops-logic.ts ROUTE_DEFS,
 * 71 keys) that differ from the backend catalog keys → canonical backend
 * key. The other frontend keys are already canonical (productList,
 * categoryTree, cartGet, homepageSections, siteBanners, delivery, …) and
 * pagePatterns is handled separately (top-level array, not a route).
 * Storage/engine stay canonical; aliases are accepted on save/test-route
 * and exposed back in the view so the editor round-trips unchanged.
 */
export const FRONTEND_ROUTE_KEY_ALIASES: Record<string, string> = {
  productDetailSlug: "productDetail",
  productDetailPublicId: "productByPublicId",
  productDetailId: "productById",
  categoryDetail: "categoryBySlug",
  brandDetail: "brandBySlug",
  vendorDetail: "vendorBySlug",
  flashSaleDetail: "flashSaleBySlug",
  unifiedSearch: "productSearch",
  trendingSearch: "searchTrending",
  cartAdd: "cartAddItems",
  carriers: "shipmentCarriers",
  productReviews: "reviewsByProduct",
  vendorReviews: "reviewsByVendor",
  notifications: "notificationList",
  notificationUnread: "notificationUnreadCount",
  siteSettingsPublic: "siteSettings",
  chatbotConfig: "siteChatbotConfig",
};
/** All accepted alias keys → canonical (frontend editor + legacy). */
export const ROUTE_KEY_ALIASES: Record<string, string> = {
  ...FRONTEND_ROUTE_KEY_ALIASES,
  categories: "categoryList", // legacy pre-catalog key, input/test only
};
export const canonicalRouteKey = (k: string): string => ROUTE_KEY_ALIASES[String(k || "")] || String(k || "");
export type RouteKey = (typeof ROUTE_KEYS)[number];
export const CONNECTOR_PRESETS = ["elite-store", "generic-rest", "knowledge-only", "custom"] as const;
export type ConnectorPreset = (typeof CONNECTOR_PRESETS)[number];

export interface RouteDef { path: string; method: RouteMethod; enabled?: boolean }
export interface ConnectorRoutesConfig {
  preset: ConnectorPreset;
  backendBaseUrl: string;
  websiteUrl: string;
  routes: Partial<Record<RouteKey, RouteDef>>;
  pagePatterns: string[];
  fieldMapping: { listPath: string; itemPath: string; fields: Record<string, string> };
  auth: { headerName: string; secretEncrypted?: string; secretSet: boolean; envName?: string };
  timeoutMs: number;
  updatedAt?: string;
}

const route = (path: string, method: RouteMethod = "GET", enabled = true): RouteDef => ({ path, method, enabled });
const DEFAULT_FIELDS: Record<string, string> = {
  id: "id", name: "name", description: "description", category: "category",
  brand: "brand", sku: "sku", price: "price", comparePrice: "comparePrice",
  stock: "stock", url: "url", image: "image",
};

/** Preset route maps — starting points the owner edits per client. */
export function presetRoutes(preset: ConnectorPreset): Pick<ConnectorRoutesConfig, "routes" | "pagePatterns" | "fieldMapping"> {
  if (preset === "knowledge-only")
    return { routes: {}, pagePatterns: [], fieldMapping: { listPath: "data", itemPath: "data", fields: { ...DEFAULT_FIELDS } } };
  if (preset === "elite-store")
    // Exact Elite Store catalog: backendBaseUrl is the ORIGIN and every
    // path already carries /api. Admin/secret/callback routes are present
    // but enabled:false (catalog default) so the owner sees the full map.
    return {
      routes: Object.fromEntries(ELITE_CATALOG.map((c) => [c.key, route(c.path, c.method, c.enabled)])),
      pagePatterns: ["/product/{slug}", "/category/{slug}", "/shop", "/pages/{slug}"],
      fieldMapping: { listPath: ELITE_FIELD_MAPPING.listPath, itemPath: ELITE_FIELD_MAPPING.itemPath,
        fields: { ...ELITE_FIELD_MAPPING.fields } },
    };
  if (preset === "generic-rest")
    return {
      routes: {
        productList: route("/products"), productDetail: route("/products/{id}"),
        productSearch: route("/products?search={query}"), categoryList: route("/categories"),
        orderTrack: route("/orders/{orderId}"),
        delivery: route("/delivery"), policy: route("/policy"),
        faq: route("/faq"), about: route("/about"), contact: route("/contact"),
        sitemap: route("/sitemap.xml"),
      },
      pagePatterns: ["/products/{slug}", "/categories/{slug}"],
      fieldMapping: { listPath: "data", itemPath: "data", fields: { ...DEFAULT_FIELDS } },
    };
  return { routes: {}, pagePatterns: [], fieldMapping: { listPath: "data", itemPath: "data", fields: { ...DEFAULT_FIELDS } } };
}

const cleanUrl = (v: unknown, label: string): string => {
  const s = String(v || "").trim().replace(/\/+$/, "");
  if (!s) return "";
  if (/\s|\\/.test(s)) throw new ClassifiedError(400, `${label} must be a single http(s) URL with no spaces.`, "CONNECTOR_ROUTES_INVALID");
  let u: URL;
  try { u = new URL(s); } catch { throw new ClassifiedError(400, `${label} is not a valid URL: ${s}`, "CONNECTOR_ROUTES_INVALID"); }
  if (!/^https?:$/.test(u.protocol)) throw new ClassifiedError(400, `${label} must start with http:// or https://`, "CONNECTOR_ROUTES_INVALID");
  if (u.username || u.password) throw new ClassifiedError(400, `${label} must not contain credentials.`, "CONNECTOR_ROUTES_INVALID");
  return s;
};
const cleanPath = (v: unknown, key: string): string => {
  const s = String(v || "").trim();
  if (!s) return "";
  if (s.length > 500) throw new ClassifiedError(400, `Route "${key}" path is too long (max 500).`, "CONNECTOR_ROUTES_INVALID");
  if (/^https?:\/\//i.test(s)) { cleanUrl(s.split("{")[0].replace(/\/+$/, "") || s, `Route "${key}"`); return s; }
  if (!s.startsWith("/")) throw new ClassifiedError(400, `Route "${key}" path must start with "/" or be a full http(s) URL.`, "CONNECTOR_ROUTES_INVALID");
  return s;
};

/** Validate + normalise an incoming definition. `existing` keeps the stored
 *  auth secret when the caller sends no new one (blank = keep, null = clear). */
export function normaliseConnectorRoutes(raw: any, existing?: ConnectorRoutesConfig | null): ConnectorRoutesConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new ClassifiedError(400, "connectorRoutes object is required.", "CONNECTOR_ROUTES_INVALID");
  const presetAlias: Record<string, string> = { elite: "elite-store", generic: "generic-rest" };
  const presetRaw0 = String(raw.preset || existing?.preset || "custom").toLowerCase();
  const presetRaw = presetAlias[presetRaw0] || presetRaw0;
  if (!(CONNECTOR_PRESETS as readonly string[]).includes(presetRaw))
    throw new ClassifiedError(400, `preset must be one of ${CONNECTOR_PRESETS.join(", ")}.`, "CONNECTOR_PRESET_UNKNOWN");
  const preset = presetRaw as ConnectorPreset;
  const routes: Partial<Record<RouteKey, RouteDef>> = {};
  const rawRoutesIn = raw.routes && typeof raw.routes === "object" ? raw.routes : {};
  const rawRoutes: Record<string, unknown> = { ...rawRoutesIn };
  // Alias (frontend editor) keys canonicalise onto the backend key. When a
  // payload carries both (e.g. a view sent back after editing the alias
  // entry), the alias wins; a canonical-only enabled flag is carried over
  // when the alias omits it, so toggles are never silently reset.
  for (const [alias, canonical] of Object.entries(ROUTE_KEY_ALIASES)) {
    const a = rawRoutesIn[alias];
    if (a === undefined || a === null || a === "") continue;
    const c = rawRoutesIn[canonical];
    rawRoutes[canonical] = c && typeof c === "object" && a && typeof a === "object"
      ? { ...(c as any), ...(a as any),
          ...((a as any).enabled === undefined && (c as any).enabled !== undefined
            ? { enabled: (c as any).enabled } : {}) }
      : a;
  }
  for (const key of ROUTE_KEYS) {
    const v = rawRoutes[key];
    if (v === undefined || v === null || v === "") continue;
    const path = cleanPath(typeof v === "string" ? v : (v as any).path, key);
    if (!path) continue;
    const method = String(typeof v === "string" ? "GET" : (v as any).method || "GET").toUpperCase();
    if (!["GET", "POST", "PATCH", "DELETE"].includes(method))
      throw new ClassifiedError(400, `Route "${key}" method must be GET, POST, PATCH or DELETE.`, "CONNECTOR_ROUTES_INVALID");
    // Enabled flag preserved: explicit value wins, else the stored flag,
    // else the catalog default (admin/secret/callback start disabled).
    const enabledIn = typeof v === "string" ? undefined : (v as any).enabled;
    const enabled = typeof enabledIn === "boolean" ? enabledIn
      : existing?.routes[key]?.enabled ?? catalogByKey.get(key)?.enabled ?? true;
    routes[key] = { path, method: method as RouteMethod, enabled };
  }
  const pagePatternRoute = rawRoutesIn.pagePatterns;
  const pagePatterns = [
    ...(Array.isArray(raw.pagePatterns) ? raw.pagePatterns : []),
    ...(pagePatternRoute ? [typeof pagePatternRoute === "string" ? pagePatternRoute : pagePatternRoute.path] : []),
  ].map((p: unknown) => cleanPath(p, "pagePatterns")).filter(Boolean)
    .filter((p, i, arr) => arr.indexOf(p) === i).slice(0, 50);
  const fm = raw.fieldMapping && typeof raw.fieldMapping === "object" ? raw.fieldMapping
    : { listPath: raw.listPath, itemPath: raw.itemPath, fields: raw.fieldMap };
  const fields: Record<string, string> = {};
  if (fm.fields && typeof fm.fields === "object")
    for (const [k, v] of Object.entries(fm.fields)) {
      const path = String(v || "").trim();
      if (path && /^[a-zA-Z0-9_.$-]+$/.test(path)) fields[String(k).slice(0, 40)] = path.slice(0, 120);
    }
  const authRaw = raw.auth && typeof raw.auth === "object" ? raw.auth : {};
  const headerName = String(authRaw.headerName || raw.authHeaderName || raw.authHeader || existing?.auth.headerName || "Authorization").trim();
  const envNameRaw = String(authRaw.envName || raw.authEnv || existing?.auth.envName || "").trim();
  const envName = /^[A-Z][A-Z0-9_]*$/.test(envNameRaw) ? envNameRaw : undefined;
  if (!/^[A-Za-z0-9-]+$/.test(headerName))
    throw new ClassifiedError(400, "auth.headerName must be a valid HTTP header name.", "CONNECTOR_ROUTES_INVALID");
  const secretIn = authRaw.secret ?? authRaw.value ?? raw.authSecret;
  let secretEncrypted = existing?.auth.secretEncrypted;
  if (secretIn === null) secretEncrypted = undefined;              // explicit clear
  else if (typeof secretIn === "string" && secretIn.trim()) secretEncrypted = encryptSecret(secretIn.trim());
  const timeoutMs = Math.min(60_000, Math.max(1_000, Number(raw.timeoutMs) || existing?.timeoutMs || 8_000));
  return {
    preset,
    backendBaseUrl: (() => { const u = cleanUrl(raw.backendBaseUrl ?? raw.baseUrl ?? existing?.backendBaseUrl, "backendBaseUrl");
      // Elite paths include /api, so its backendBaseUrl is the origin only.
      return preset === "elite-store" ? u.replace(/\/api$/, "") : u; })(),
    websiteUrl: cleanUrl(raw.websiteUrl ?? existing?.websiteUrl
      ?? (() => { try { return raw.baseUrl ? new URL(String(raw.baseUrl)).origin : ""; } catch { return ""; } })(), "websiteUrl"),
    routes, pagePatterns,
    fieldMapping: {
      listPath: String(fm.listPath ?? existing?.fieldMapping.listPath ?? "data").slice(0, 120),
      itemPath: String(fm.itemPath ?? existing?.fieldMapping.itemPath ?? "data").slice(0, 120),
      fields: Object.keys(fields).length ? fields : { ...(existing?.fieldMapping.fields || DEFAULT_FIELDS) },
    },
    auth: { headerName, ...(secretEncrypted ? { secretEncrypted } : {}), secretSet: !!secretEncrypted, ...(envName ? { envName } : {}) },
    timeoutMs,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * View routes: canonical backend keys PLUS the frontend editor alias keys
 * (same def object, enabled included) so the editor reads its own 71 keys
 * back unchanged. Order matters for the editor's legacy-key remap
 * (productSearch→productList, categoryProducts→categoryDetail): aliases
 * come after canonical keys and productList is re-asserted last, so a
 * canonical legacy-mapped entry can never overwrite the editor's entry.
 * The legacy `categories` input alias is deliberately NOT exposed — the
 * editor remaps it onto categoryTree and would corrupt that route.
 */
const viewRoutes = (cfg: ConnectorRoutesConfig): Record<string, RouteDef> => {
  const aliases: Record<string, RouteDef> = {};
  for (const [alias, canonical] of Object.entries(FRONTEND_ROUTE_KEY_ALIASES)) {
    const def = cfg.routes[canonical as RouteKey];
    if (def) aliases[alias] = def;
  }
  const out = { ...cfg.routes, ...aliases } as Record<string, RouteDef>;
  if (cfg.pagePatterns.length)
    out.pagePatterns = { path: cfg.pagePatterns[0], method: "GET", enabled: true };
  // Re-asserting via spread would keep the original key position; delete +
  // set moves productList after the legacy-mapped productSearch entry.
  if (cfg.routes.productList) { delete out.productList; out.productList = cfg.routes.productList; }
  return out;
};

/** Public view — the auth secret is NEVER included, only secretSet. */
export const connectorRoutesView = (cfg: ConnectorRoutesConfig | null) => cfg ? {
  preset: cfg.preset, backendBaseUrl: cfg.backendBaseUrl, websiteUrl: cfg.websiteUrl,
  routes: viewRoutes(cfg),
  pagePatterns: cfg.pagePatterns, fieldMapping: cfg.fieldMapping,
  auth: { headerName: cfg.auth.headerName, secretSet: !!cfg.auth.secretSet, envName: cfg.auth.envName || null },
  timeoutMs: cfg.timeoutMs, updatedAt: cfg.updatedAt || null,
  definedRoutes: ROUTE_KEYS.filter((k) => cfg.routes[k]?.path),
  catalog: ELITE_CATALOG.map((c) => ({ ...c,
    ...(cfg.routes[c.key] ? { path: cfg.routes[c.key]!.path, method: cfg.routes[c.key]!.method,
      enabled: cfg.routes[c.key]!.enabled ?? c.enabled, defined: true } : { defined: false }) })),
  disabledModules: DISABLED_MODULES,
  // Frontend (c799b4fe) connector shape mirrors:
  type: cfg.preset === "knowledge-only" ? "knowledge-only" : cfg.preset === "elite-store" ? "webcraft-app" : "generic-rest",
  baseUrl: cfg.backendBaseUrl, authHeader: cfg.auth.headerName, authEnv: cfg.auth.envName || "",
  endpoints: {
    products: cfg.routes.productList?.path || cfg.routes.productSearch?.path,
    product: cfg.routes.productDetail?.path, order: cfg.routes.orderCreate?.path,
  },
  fieldMap: cfg.fieldMapping.fields, listPath: cfg.fieldMapping.listPath, itemPath: cfg.fieldMapping.itemPath,
} : null;

export async function loadConnectorRoutes(clientKey: string): Promise<ConnectorRoutesConfig | null> {
  const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  const raw = row?.config?.connectorRoutes;
  if (!raw || typeof raw !== "object") return null;
  try { return normaliseConnectorRoutes({ ...raw, auth: { headerName: raw.auth?.headerName, envName: raw.auth?.envName } },
    { ...raw, auth: { headerName: raw.auth?.headerName || "Authorization", secretEncrypted: raw.auth?.secretEncrypted, secretSet: !!raw.auth?.secretEncrypted, envName: raw.auth?.envName } } as ConnectorRoutesConfig); }
  catch { return null; }
}

/**
 * Phase 0 overwrite guard: true when a connectorRoutes value EXISTS in
 * storage but cannot be loaded/normalised (corrupt or written by a newer
 * shape). loadConnectorRoutes() returns null for that case, which used
 * to look exactly like "never configured" — so the next save/preset
 * silently overwrote the saved routes + auth secret. Saves now refuse
 * unless the caller explicitly confirms the overwrite.
 */
export async function connectorRoutesLoadFailed(clientKey: string): Promise<boolean> {
  const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  const raw = row?.config?.connectorRoutes;
  if (!raw || typeof raw !== "object") return false;
  return (await loadConnectorRoutes(clientKey)) === null;
}
const loadFailedError = () => new ClassifiedError(409,
  "Saved connector routes exist but could not be loaded, so saving would overwrite them. Reload and try again; if this persists, resend with confirmOverwrite:true to replace them deliberately.",
  "CONNECTOR_ROUTES_LOAD_FAILED");

export async function saveConnectorRoutes(clientKey: string, raw: any,
  opts: { confirmOverwrite?: boolean } = {}): Promise<ConnectorRoutesConfig> {
  const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  if (!row) throw new ClassifiedError(404, "Client not found.", "CLIENT_NOT_FOUND");
  const existing = await loadConnectorRoutes(clientKey);
  // Phase 0: never overwrite unloadable saved routes by accident. The
  // confirm flag may ride in opts or in the payload itself.
  if (!existing && opts.confirmOverwrite !== true && raw?.confirmOverwrite !== true
      && await connectorRoutesLoadFailed(clientKey)) throw loadFailedError();
  const cfg = normaliseConnectorRoutes(raw, existing);
  const config = { ...((row.config && typeof row.config === "object") ? row.config : {}), connectorRoutes: cfg };
  await db.clientConfig.update({ where: { clientKey }, data: { config } });
  return cfg;
}

export async function deleteConnectorRoutes(clientKey: string): Promise<void> {
  const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  if (!row) return;
  const config = { ...((row.config && typeof row.config === "object") ? row.config : {}) };
  delete config.connectorRoutes;
  await db.clientConfig.update({ where: { clientKey }, data: { config } });
}
export async function applyConnectorPreset(clientKey: string, presetRaw: string,
  urls: { backendBaseUrl?: string; websiteUrl?: string; confirmReplace?: boolean } = {}): Promise<ConnectorRoutesConfig> {
  const preset = String(presetRaw || "").toLowerCase();
  if (!(CONNECTOR_PRESETS as readonly string[]).includes(preset))
    throw new ClassifiedError(400, `preset must be one of ${CONNECTOR_PRESETS.join(", ")}.`, "CONNECTOR_PRESET_UNKNOWN");
  const existing = await loadConnectorRoutes(clientKey);
  // Phase 0: applying a preset REPLACES routes/pagePatterns/fieldMapping
  // (auth secret + URLs are preserved). When saved routes exist and the
  // preset would change them, require an explicit confirmReplace so an
  // accidental preset click cannot wipe a client's configuration.
  const p = presetRoutes(preset as ConnectorPreset);
  const definedCount = existing ? Object.keys(existing.routes || {}).length : 0;
  // Re-applying the identical preset over unedited defaults is a no-op
  // and needs no confirm; anything that would actually lose edits does.
  const wouldLoseEdits = !!existing && definedCount > 0 && (
    existing.preset !== preset
    || JSON.stringify(existing.routes) !== JSON.stringify(p.routes)
    || JSON.stringify(existing.pagePatterns) !== JSON.stringify(p.pagePatterns)
    || JSON.stringify(existing.fieldMapping) !== JSON.stringify(p.fieldMapping));
  if (wouldLoseEdits && urls.confirmReplace !== true)
    throw new ClassifiedError(409,
      `This client already has ${definedCount} saved connector route(s) (preset "${existing!.preset}"). Applying "${preset}" replaces routes, page patterns and field mapping. Resend with confirmReplace:true to replace them deliberately.`,
      "CONNECTOR_PRESET_CONFIRM_REQUIRED");
  return saveConnectorRoutes(clientKey, {
    preset, backendBaseUrl: urls.backendBaseUrl ?? existing?.backendBaseUrl ?? "",
    websiteUrl: urls.websiteUrl ?? existing?.websiteUrl ?? "",
    routes: p.routes, pagePatterns: p.pagePatterns, fieldMapping: p.fieldMapping,
    auth: { headerName: existing?.auth.headerName || "Authorization" },
    timeoutMs: existing?.timeoutMs,
  }, { confirmOverwrite: urls.confirmReplace === true });
}

export const getPathValue = (obj: any, path?: string): any => {
  if (!path) return obj;
  return String(path).split(".").reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);
};
export const authHeadersFor = (cfg: ConnectorRoutesConfig): Record<string, string> => {
  let secret = "";
  if (cfg.auth.secretEncrypted) { try { secret = decryptSecret(cfg.auth.secretEncrypted); } catch { secret = ""; } }
  if (!secret && cfg.auth.envName) secret = process.env[cfg.auth.envName] || "";
  if (!secret) return {};
  const value = cfg.auth.headerName.toLowerCase() === "authorization" && !/^(bearer|basic)\s/i.test(secret)
    ? `Bearer ${secret}` : secret;
  return { [cfg.auth.headerName]: value };
};
const PAGE_ROUTE_KEYS: RouteKey[] = ["delivery", "policy", "faq", "about", "contact", "sitemap"];
export const resolveRouteUrl = (cfg: ConnectorRoutesConfig, key: RouteKey, vars: Record<string, string> = {}): string | null => {
  const def = cfg.routes[key];
  if (!def?.path) return null;
  let path = def.path;
  for (const [k, v] of Object.entries(vars)) path = path.replaceAll(`{${k}}`, encodeURIComponent(v));
  path = path.replace(/\{[a-zA-Z]+\}/g, ""); // unfilled template vars drop out for list/test calls
  if (/^https?:\/\//i.test(path)) return path;
  const base = PAGE_ROUTE_KEYS.includes(key) && cfg.websiteUrl ? cfg.websiteUrl : cfg.backendBaseUrl || cfg.websiteUrl;
  if (!base) return null;
  return `${base.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
};

export interface RouteTestResult {
  ok: boolean; routeKey: string; url: string | null; method: string;
  status: number | null; ms: number; contentType: string | null;
  count: number | null; sampleKeys: string[]; sample: unknown;
  dryRun?: boolean; executed?: boolean; note?: string;
  error: { code: string; message: string; messageBn: string } | null;
}
/** Probe one defined route: SSRF guard + timeout + honest sample/count. */
export async function testConnectorRoute(
  clientKey: string,
  input: { routeKey?: string; config?: any; vars?: Record<string, string> } = {},
  deps: { fetcher?: typeof fetch; allowPrivate?: boolean } = {},
): Promise<RouteTestResult> {
  const stored = await loadConnectorRoutes(clientKey);
  const cfg = input.config ? normaliseConnectorRoutes(input.config, stored) : stored;
  const routeKey = canonicalRouteKey(String(input.routeKey || "productList")) as RouteKey;
  const base: RouteTestResult = { ok: false, routeKey, url: null, method: "GET", status: null, ms: 0, contentType: null, count: null, sampleKeys: [], sample: null, error: null };
  const fail = (code: string, message: string, extra: Partial<RouteTestResult> = {}): RouteTestResult =>
    ({ ...base, ...extra, error: { code, message, messageBn: new ClassifiedError(400, message, code).messageBn } });
  if (!cfg) return fail("MEMORY_ROUTES_NOT_DEFINED", "No connector routes are defined for this client yet. Apply a preset or define routes first.");
  if (cfg.preset === "knowledge-only") return { ...base, ok: true, error: null, sample: { mode: "knowledge-only", note: "No backend route to test — the chatbot answers from memory/knowledge only." } };
  if (!(ROUTE_KEYS as readonly string[]).includes(routeKey))
    return fail("CONNECTOR_ROUTES_INVALID", `routeKey must be one of ${ROUTE_KEYS.join(", ")}.`);
  const def = cfg.routes[routeKey];
  if (!def?.path) return fail("ROUTE_NOT_DEFINED", `Route "${routeKey}" is not defined for this client. Define it (or apply a preset) and test again.`);
  const vars = { ...routeVarDefaults(def.path), ...(input.vars || {}) };
  const url = resolveRouteUrl(cfg, routeKey, vars);
  if (!url) return fail("CONNECTOR_ROUTES_INVALID", `Route "${routeKey}" has a path but no backendBaseUrl/websiteUrl to resolve it against.`);
  base.url = url; base.method = def.method;
  // Destructive or disabled routes are NEVER executed by a test: dry-run
  // resolves the URL with placeholder vars and reports what would be called.
  const entry = catalogByKey.get(routeKey);
  const disabled = def.enabled === false || (def.enabled === undefined && entry?.enabled === false);
  if (disabled || entry?.destructive || def.method !== "GET") {
    const why = disabled ? "route is disabled" : "route is destructive/mutating";
    return { ...base, ok: true, dryRun: true, executed: false,
      note: `Dry-run only (${why}): ${def.method} ${url} was NOT executed.`,
      sample: { dryRun: true, executed: false, method: def.method, url, vars,
        auth: entry?.auth || null, usage: entry?.usage || null } };
  }
  const started = Date.now();
  try {
    const { assertUrlSafe } = await import("../KnowledgeBase/website.crawl");
    await assertUrlSafe(url, { allowPrivate: deps.allowPrivate });
  } catch (e: any) {
    return fail(e?.status === 403 ? "ROUTE_SSRF_BLOCKED" : "ROUTE_TEST_FAILED",
      e?.message || "URL refused by the safety guard.", { ms: Date.now() - started });
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
  try {
    const res = await (deps.fetcher || fetch)(url, {
      method: def.method, redirect: "manual", signal: ctrl.signal,
      headers: { accept: "application/json,text/html;q=0.8", ...authHeadersFor(cfg) },
    });
    const contentType = String(res.headers.get("content-type") || "").toLowerCase() || null;
    const text = (await res.text()).slice(0, 1_000_000);
    const ms = Date.now() - started;
    if (!res.ok) return fail("ROUTE_TEST_FAILED",
      res.status === 401 || res.status === 403
        ? `Backend refused the request (HTTP ${res.status}) — check the auth header name/secret for this client.`
        : `Backend answered HTTP ${res.status} for ${routeKey}.`,
      { status: res.status, ms, contentType });
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* HTML page route */ }
    if (json === null) {
      const title = text.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim() || null;
      return { ...base, ok: true, status: res.status, ms, contentType, count: null, sampleKeys: [], sample: { title, bytes: text.length } };
    }
    const list = getPathValue(json, cfg.fieldMapping.listPath) ?? json?.data ?? json;
    const arr = Array.isArray(list) ? list : Array.isArray(list?.items) ? list.items : null;
    const first = arr?.[0] ?? getPathValue(json, cfg.fieldMapping.itemPath) ?? json;
    const sampleKeys = first && typeof first === "object" && !Array.isArray(first) ? Object.keys(first).slice(0, 30) : [];
    const mappedSample: Record<string, unknown> = {};
    if (first && typeof first === "object")
      for (const [field, path] of Object.entries(cfg.fieldMapping.fields)) {
        const v = getPathValue(first, path);
        if (v !== undefined && (typeof v !== "object" || v === null)) mappedSample[field] = v;
      }
    return { ...base, ok: true, status: res.status, ms, contentType,
      count: arr ? arr.length : null, sampleKeys, sample: mappedSample };
  } catch (e: any) {
    const ms = Date.now() - started;
    if (e?.name === "AbortError") return fail("ROUTE_TEST_TIMEOUT", `Timed out after ${cfg.timeoutMs}ms waiting for ${url}.`, { ms });
    return fail("ROUTE_TEST_FAILED", `Could not reach ${url}: ${e?.message || e}`, { ms });
  } finally { clearTimeout(timer); }
}
