/**
 * Owner update 17 Dec 2026 — flexible per-client connector ROUTE definitions.
 *
 * One client's backend is never assumed to look like another's. The owner
 * (or portal staff) defines, per client, where each kind of data lives:
 *
 *   config.connectorRoutes = {
 *     preset: "elite-store" | "school" | "apartment" | "webcraft"
 *           | "real-estate" | "generic-rest" | "knowledge-only" | "custom",
 *             (aliases ecommerce/elite→elite-store, generic→generic-rest,
 *              knowledge→knowledge-only normalise on save/apply)
 *     businessType: normalised client business type (exposed in the view
 *             with recommendedPreset for dashboard preselection),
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
 *     timeoutMs: 8000,
 *     customRoutes: [ { key, name, method, path, urlTemplate, enabled,
 *       baseUrl, queryParams, variables, fieldMapping, purpose } ]
 *       // owner-defined routes beyond the catalog (max 50, unique slug
 *       // keys, no catalog collision); preset applies preserve them and
 *       // only an explicit customRoutes payload replaces them. See
 *       // connector.custom-routes (generateRouteTemplate from a URL).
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
import { hashClientSecret } from "../Platform/public.guard";
import {
  APARTMENT_FIELD_MAPPING, CONNECTOR_CATALOG, CONNECTOR_PRESETS, CONNECTOR_PRESET_ALIASES,
  DISABLED_MODULES, ELITE_CATALOG, ELITE_FIELD_MAPPING, REAL_ESTATE_FIELD_MAPPING,
  BOT_CLIENT_SECRET_HEADER, BOT_PRESETS, OPTIONAL_ROUTE_REASON,
  SCHOOL_CLIENT_SECRET_HEADER, SCHOOL_FIELD_MAPPING, SCHOOL_VERIFIED_PAGE_KEYS,
  SCHOOL_VERIFIED_PAGE_PATHS, UNVERIFIED_ROUTE_REASON,
  WEBCRAFT_FIELD_MAPPING, WEBSITE_PAGE_KEYS, catalogByKey, catalogForPreset,
  normaliseConnectorPreset, routeVarDefaults,
  type CatalogEntry, type ConnectorPreset, type RouteMethod,
} from "./connector.catalog";
import { normaliseBusinessType, type PresetBusinessType } from "../Presets/preset-lines";
import {
  CUSTOM_ROUTE_DEFAULT_FIELDS, normaliseCustomRoutes, resolveCustomRouteUrl, slugifyRouteKey,
  type CustomConnectorRoute,
} from "./connector.custom-routes";
export {
  generateRouteTemplate, normaliseCustomRoute, normaliseCustomRoutes,
  resolveCustomRouteUrl, MAX_CUSTOM_ROUTES,
} from "./connector.custom-routes";
export type {
  CustomConnectorRoute, CustomRouteFieldMapping, CustomRouteMethod,
  CustomRouteQueryParam, CustomRouteVariable,
} from "./connector.custom-routes";
export {
  BOT_CLIENT_SECRET_HEADER, BOT_PRESETS, CONNECTOR_CATALOG, CONNECTOR_PRESETS,
  CONNECTOR_PRESET_ALIASES, DISABLED_MODULES, ELITE_CATALOG, OPTIONAL_ROUTE_REASON,
  PAGE_PATTERNS_ENTRY, PROJECT_CATALOG, SCHOOL_CLIENT_SECRET_HEADER,
  SCHOOL_VERIFIED_PAGE_KEYS, SCHOOL_VERIFIED_PAGE_PATHS,
  WEBSITE_PAGE_KEYS, catalogForPreset, normaliseConnectorPreset,
} from "./connector.catalog";
export type { ConnectorPreset } from "./connector.catalog";

const db = prisma as any;
/** Catalog keys (elite + project presets) + legacy categoryProducts. */
export const ROUTE_KEYS = [...CONNECTOR_CATALOG.map((c) => c.key), "categoryProducts"] as const;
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
  feeInfo: "feeStructure", routineList: "classRoutine", duesInfo: "duesList",
  privacyPolicy: "privacy",
};
/** All accepted alias keys → canonical (frontend editor + legacy +
 *  project shorthand). Shorthand aliases are input/test only — the view
 *  exposes canonical keys (plus frontend editor aliases) so a round-trip
 *  never duplicates a route under two names. */
export const ROUTE_KEY_ALIASES: Record<string, string> = {
  ...FRONTEND_ROUTE_KEY_ALIASES,
  categories: "categoryList", // legacy pre-catalog key, input/test only
  property: "propertyList", properties: "propertyList",
  areas: "areaList", bookVisit: "visitBooking",
  admission: "admissionInfo", class: "classList", classes: "classList",
  notice: "noticeList", notices: "noticeList",
  fee: "feeStructure", fees: "feeStructure",
  routine: "classRoutine", transport: "transportInfo",
  building: "publicApartmentList", buildings: "publicApartmentList",
  buildingList: "publicApartmentList",
  flat: "publicFlatMap", flats: "publicFlatMap", flatList: "publicFlatMap",
  apartmentList: "publicApartmentList", apartmentDetail: "publicApartmentDetail",
  flatMap: "publicFlatMap", waitingList: "waitingListSignup",
  bills: "duesList", schoolNotices: "schoolNoticeList",
  achievements: "achievementList", quickMessages: "botQuickMessages",
  schoolInfo: "botSchoolInfo", bot: "botPublicAll",
  dues: "duesList", maintenance: "maintenanceList",
  service: "serviceList", services: "serviceList",
  package: "packageList", packages: "packageList",
  portfolio: "portfolioList",
  testimonial: "testimonialList", testimonials: "testimonialList",
  team: "teamList",
};
export const canonicalRouteKey = (k: string): string => ROUTE_KEY_ALIASES[String(k || "")] || String(k || "");
/** Keys a custom route must never shadow (catalog + aliases + reserved). */
export const RESERVED_ROUTE_KEYS: ReadonlySet<string> = new Set([
  ...ROUTE_KEYS, ...Object.keys(ROUTE_KEY_ALIASES),
  "routes", "customRoutes", "custom-routes", "pagePatterns", "page-patterns",
]);
export type RouteKey = (typeof ROUTE_KEYS)[number];

/** Preselect helper: the connector preset a dashboard should pre-tick for
 *  a client's businessType. Knowledge-only/custom stay deliberate manual
 *  choices — they are never preselected. */
export function recommendedConnectorPreset(businessType: unknown): ConnectorPreset {
  switch (normaliseBusinessType(businessType)) {
    case "ecommerce": return "elite-store";
    case "school": return "school";
    case "apartment": return "apartment";
    case "webcraft": return "webcraft";
    case "real-estate": return "real-estate";
    default: return "generic-rest"; // informative / generic / unknown
  }
}
export const preselectConnectorPreset = recommendedConnectorPreset;

export interface RouteDef { path: string; method: RouteMethod; enabled?: boolean }
export interface ConnectorRoutesConfig {
  preset: ConnectorPreset;
  /** Normalised client business type (source of truth is the client row;
   *  mirrored here so the view can expose businessType+recommendedPreset). */
  businessType?: PresetBusinessType;
  backendBaseUrl: string;
  websiteUrl: string;
  routes: Partial<Record<RouteKey, RouteDef>>;
  /** Owner-defined routes beyond the catalog (see connector.custom-routes). */
  customRoutes: CustomConnectorRoute[];
  pagePatterns: string[];
  fieldMapping: { listPath: string; itemPath: string; fields: Record<string, string> };
  auth: { headerName: string; secretEncrypted?: string; secretSet: boolean; envName?: string;
    /** generated = the one client secret, auto-set on create/regenerate;
     *  manual = pasted in Backend Routes (bot presets: also rebinds the
     *  client-secret hash, so the two can never diverge). */
    secretSource?: "generated" | "manual" };
  timeoutMs: number;
  updatedAt?: string;
}

const route = (path: string, method: RouteMethod = "GET", enabled = true): RouteDef => ({ path, method, enabled });
const DEFAULT_FIELDS: Record<string, string> = { ...CUSTOM_ROUTE_DEFAULT_FIELDS };

/** Preset route maps. Enabled flags come straight from the catalog:
 *  only verified routes start enabled; unverified guesses and website
 *  pages are present (so the owner sees the full map) but disabled with
 *  a reason in the catalog view. Backend routes resolve on
 *  backendBaseUrl, website pages on websiteUrl — never crossed. */
export function presetRoutes(presetIn: ConnectorPreset | string): Pick<ConnectorRoutesConfig, "routes" | "pagePatterns" | "fieldMapping"> {
  const preset = normaliseConnectorPreset(presetIn) ?? "custom";
  const fm = (m: { listPath: string; itemPath: string; fields: Record<string, string> }) =>
    ({ listPath: m.listPath, itemPath: m.itemPath, fields: { ...m.fields } });
  if (preset === "knowledge-only" || preset === "custom")
    return { routes: {}, pagePatterns: [], fieldMapping: { listPath: "data", itemPath: "data", fields: { ...DEFAULT_FIELDS } } };
  if (preset === "elite-store")
    // Preferred unified bot pull first (verified in the Elite backend,
    // client-secret header), then the exact Elite Store catalog:
    // backendBaseUrl is the ORIGIN and every backend path already
    // carries /api. Admin/secret/callback routes and website pages are
    // present but enabled:false (catalog default).
    return {
      routes: Object.fromEntries(
        catalogForPreset(preset).filter((c) => c.key !== "pagePatterns")
          .map((c) => [c.key, route(c.path, c.method, c.enabled)])),
      pagePatterns: ["/product/{slug}", "/category/{slug}", "/shop", "/pages/{slug}"],
      fieldMapping: fm(ELITE_FIELD_MAPPING),
    };
  if (preset === "generic-rest")
    // Generic paths are guesses about an unknown backend: every route
    // (backend + website) starts disabled until the owner confirms it.
    return {
      routes: {
        productList: route("/products", "GET", false), productDetail: route("/products/{id}", "GET", false),
        productSearch: route("/products?search={query}", "GET", false), categoryList: route("/categories", "GET", false),
        orderTrack: route("/orders/{orderId}", "GET", false),
        delivery: route("/delivery", "GET", false), policy: route("/policy", "GET", false),
        faq: route("/faq", "GET", false), about: route("/about", "GET", false),
        contact: route("/contact", "GET", false), terms: route("/terms", "GET", false),
        privacy: route("/privacy", "GET", false), sitemap: route("/sitemap.xml", "GET", false),
      },
      pagePatterns: ["/products/{slug}", "/categories/{slug}"],
      fieldMapping: { listPath: "data", itemPath: "data", fields: { ...DEFAULT_FIELDS } },
    };
  // Project presets (school / apartment / webcraft / real-estate): the
  // route map is exactly this preset's catalog entries, botPublicAll
  // first + enabled (preferred). Individual verified routes are present
  // but disabled (optional — the unified pull covers them); school's
  // unverified classRoutine/transportInfo (no such backend route) are
  // NOT in the preset map at all; real-estate guesses are present but
  // disabled. Website pages ride along disabled, as website kind.
  const SCHOOL_UNVERIFIED = ["classRoutine", "transportInfo"];
  const entries = catalogForPreset(preset).filter((c) =>
    c.key !== "pagePatterns" && !(preset === "school" && SCHOOL_UNVERIFIED.includes(c.key)));
  const routes = Object.fromEntries(entries.map((c) => [c.key, route(c.path, c.method, c.enabled)]));
  if (preset === "school") {
    // Only verified school pages (live sitemap 27 Dec 2026): no
    // terms/privacy/delivery/policy shop conventions, no
    // /classes/{slug} or /pages/{slug} guesses, no product patterns.
    // Verified HTML pages are enabled as the HTML-memory-fetch
    // supplement; botPublicAll stays first + preferred.
    for (const key of ["terms", "privacy", "delivery", "policy"] as const) delete routes[key];
    for (const key of SCHOOL_VERIFIED_PAGE_KEYS)
      if (routes[key]) routes[key] = { ...routes[key], enabled: true };
    return { routes, pagePatterns: [...SCHOOL_VERIFIED_PAGE_PATHS],
      fieldMapping: fm(SCHOOL_FIELD_MAPPING) };
  }
  if (preset === "apartment")
    return { routes, pagePatterns: ["/buildings/{slug}", "/flats/{slug}", "/notices/{slug}", "/pages/{slug}"],
      fieldMapping: fm(APARTMENT_FIELD_MAPPING) };
  if (preset === "webcraft")
    return { routes, pagePatterns: ["/services/{slug}", "/packages/{slug}", "/portfolio/{slug}", "/pages/{slug}"],
      fieldMapping: fm(WEBCRAFT_FIELD_MAPPING) };
  return { routes, pagePatterns: ["/properties/{slug}", "/areas/{slug}", "/pages/{slug}"],
    fieldMapping: fm(REAL_ESTATE_FIELD_MAPPING) };
}

/** api.schoolapi.example.com -> schoolapi.example.com: a backend host
 *  that already ends in "api" never gains an api. prefix (owner
 *  report 28 Dec 2026 — discovery invented api.schoolapi…). */
export const collapseApiPrefixHost = (hostname: string): string => {
  const labels = hostname.toLowerCase().split(".").filter(Boolean);
  if (labels.length >= 3 && labels[0] === "api" && /api$/i.test(labels[1]) && labels[1].length > 3)
    return labels.slice(1).join(".");
  return hostname.toLowerCase();
};
const cleanUrl = (v: unknown, label: string): string => {
  const s = String(v || "").trim().replace(/\/+$/, "");
  if (!s) return "";
  if (/\s|\\/.test(s)) throw new ClassifiedError(400, `${label} must be a single http(s) URL with no spaces.`, "CONNECTOR_ROUTES_INVALID");
  let u: URL;
  try { u = new URL(s); } catch { throw new ClassifiedError(400, `${label} is not a valid URL: ${s}`, "CONNECTOR_ROUTES_INVALID"); }
  if (!/^https?:$/.test(u.protocol)) throw new ClassifiedError(400, `${label} must start with http:// or https://`, "CONNECTOR_ROUTES_INVALID");
  if (u.username || u.password) throw new ClassifiedError(400, `${label} must not contain credentials.`, "CONNECTOR_ROUTES_INVALID");
  u.hostname = collapseApiPrefixHost(u.hostname);
  return u.toString().replace(/\/+$/, "");
};
const cleanPath = (v: unknown, key: string): string => {
  const s = String(v || "").trim();
  if (!s) return "";
  if (s.length > 500) throw new ClassifiedError(400, `Route "${key}" path is too long (max 500).`, "CONNECTOR_ROUTES_INVALID");
  if (/^https?:\/\//i.test(s)) {
    cleanUrl(s.split("{")[0].replace(/\/+$/, "") || s, `Route "${key}"`);
    try { const u = new URL(s); const collapsed = collapseApiPrefixHost(u.hostname);
      return collapsed === u.hostname ? s : s.replace(u.hostname, collapsed); }
    catch { return s; }
  }
  if (!s.startsWith("/")) throw new ClassifiedError(400, `Route "${key}" path must start with "/" or be a full http(s) URL.`, "CONNECTOR_ROUTES_INVALID");
  return s;
};

/** Validate + normalise an incoming definition. `existing` keeps the stored
 *  auth secret when the caller sends no new one (blank = keep, null = clear). */
export function normaliseConnectorRoutes(raw: any, existing?: ConnectorRoutesConfig | null): ConnectorRoutesConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new ClassifiedError(400, "connectorRoutes object is required.", "CONNECTOR_ROUTES_INVALID");
  const preset = normaliseConnectorPreset(raw.preset || existing?.preset || "custom");
  if (!preset)
    throw new ClassifiedError(400, `preset must be one of ${CONNECTOR_PRESETS.join(", ")} (aliases: ${Object.keys(CONNECTOR_PRESET_ALIASES).join(", ")}).`, "CONNECTOR_PRESET_UNKNOWN");
  const businessTypeIn = raw.businessType ?? existing?.businessType;
  const businessType = businessTypeIn ? normaliseBusinessType(businessTypeIn) : undefined;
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
  let pagePatterns = [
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
  if (BOT_PRESETS.includes(preset)) {
    // Bot-preset self-heal (elite/school/apartment/webcraft): the
    // unified botPublicAll pull is ensured present (preferred route;
    // a saved enabled:false toggle is preserved). Paths saved by an
    // older preset that were guesses and do not exist on the real
    // backend are dropped when they still carry the exact guessed
    // path (never owner-customised), so memory fetch stops calling
    // routes that do not exist; a path the owner edited is kept.
    const GUESSED_PATHS: Record<string, string> = {
      admissionInfo: "/api/admissions", classList: "/api/classes",
      feeStructure: "/api/fees", classRoutine: "/api/class-routines",
      transportInfo: "/api/transport",
      publicApartmentList: "/api/buildings", publicFlatMap: "/api/flats",
      duesList: "/api/dues", maintenanceList: "/api/maintenance-requests",
      maintenanceRequest: "/api/maintenance-requests",
    };
    for (const [key, guessed] of Object.entries(GUESSED_PATHS))
      if (routes[key as RouteKey]?.path === guessed) delete routes[key as RouteKey];
    if (preset === "school" && routes.noticeList?.path === "/api/notices")
      delete routes.noticeList; // school notices live on /api/bot/public/notices
    if (preset === "school") {
      // School website-page self-heal: drop shop/Elite conventions a
      // saved config may still carry (terms/privacy/delivery/policy
      // default paths, product/category/shop/page patterns, the old
      // guessed /classes/{slug} + /pages/{slug} patterns) and restore
      // the verified school page list when the saved patterns are
      // exactly the old preset guess. Owner-customised paths/patterns
      // outside those exact defaults are kept.
      for (const [key, dflt] of [["terms", "/terms"], ["privacy", "/privacy"],
        ["delivery", "/delivery"], ["policy", "/return-policy"]] as const)
        if (routes[key]?.path === dflt) delete routes[key];
      const INVALID_SCHOOL_PATTERNS = new Set([
        "/product/{slug}", "/products/{slug}", "/category/{slug}",
        "/categories/{slug}", "/shop", "/pages/{slug}", "/classes/{slug}",
        "/notices/{slug}",
      ]);
      const OLD_SCHOOL_PATTERNS = ["/admission", "/notices/{slug}", "/classes/{slug}", "/pages/{slug}"];
      pagePatterns = JSON.stringify(pagePatterns) === JSON.stringify(OLD_SCHOOL_PATTERNS)
        ? [...SCHOOL_VERIFIED_PAGE_PATHS]
        : pagePatterns.filter((x) => !INVALID_SCHOOL_PATTERNS.has(x));
      // Verified school HTML pages present + enabled when never saved
      // (a saved explicit toggle is preserved).
      for (const key of SCHOOL_VERIFIED_PAGE_KEYS)
        if (!routes[key] && existing?.routes[key] === undefined)
          routes[key] = { path: catalogByKey.get(key)!.path, method: "GET", enabled: true };
    }
    if (!routes.botPublicAll)
      routes.botPublicAll = { path: catalogByKey.get("botPublicAll")!.path, method: "GET",
        enabled: existing?.routes.botPublicAll?.enabled ?? true };
  }
  const authRaw = raw.auth && typeof raw.auth === "object" ? raw.auth : {};
  let headerName = String(authRaw.headerName || raw.authHeaderName || raw.authHeader || existing?.auth.headerName || "Authorization").trim();
  if (BOT_PRESETS.includes(preset) && headerName.toLowerCase() === "authorization")
    headerName = BOT_CLIENT_SECRET_HEADER;
  const envNameRaw = String(authRaw.envName ?? raw.authEnv ?? existing?.auth.envName ?? "").trim(); // explicit "" clears
  const envName = /^[A-Z][A-Z0-9_]*$/.test(envNameRaw) ? envNameRaw : undefined;
  if (!/^[A-Za-z0-9-]+$/.test(headerName))
    throw new ClassifiedError(400, "auth.headerName must be a valid HTTP header name.", "CONNECTOR_ROUTES_INVALID");
  const secretIn = "secret" in authRaw ? authRaw.secret : "value" in authRaw ? authRaw.value : raw.authSecret; // explicit null = clear (?? would swallow it)
  let secretEncrypted = existing?.auth.secretEncrypted;
  let secretSource = existing?.auth.secretSource;
  if (secretIn === null) { secretEncrypted = undefined; secretSource = undefined; } // explicit clear
  else if (typeof secretIn === "string" && secretIn.trim()) {
    secretEncrypted = encryptSecret(secretIn.trim());
    secretSource = authRaw.secretSource === "generated" ? "generated" : "manual";
  }
  const timeoutMs = Math.min(60_000, Math.max(1_000, Number(raw.timeoutMs) || existing?.timeoutMs || 8_000));
  // Custom routes: an explicit payload (even []) replaces them; omitting
  // the field preserves the stored ones, so older editors / preset
  // applies can never silently wipe owner-defined routes.
  const customRoutes = normaliseCustomRoutes(
    raw.customRoutes !== undefined ? raw.customRoutes : existing?.customRoutes,
    RESERVED_ROUTE_KEYS);
  return {
    preset,
    ...(businessType ? { businessType } : {}),
    backendBaseUrl: (() => { const u = cleanUrl(raw.backendBaseUrl ?? raw.baseUrl ?? existing?.backendBaseUrl, "backendBaseUrl");
      if (!u) return u;
      // Project preset paths include /api, so backendBaseUrl is the
      // origin only. Pasting the full unified route
      // (https://schoolapi.webcraft.com.bd/api/bot/public/all) into
      // Backend base URL normalises to the origin — the route path is
      // added back by resolveRouteUrl, never doubled.
      if (["elite-store", "school", "apartment", "webcraft"].includes(preset)) {
        try { return new URL(u).origin; } catch { return u; }
      }
      return preset === "real-estate"
        ? u.replace(/\/api\/bot\/public\/all$/, "").replace(/\/api$/, "") : u; })(),
    websiteUrl: cleanUrl(raw.websiteUrl ?? existing?.websiteUrl
      ?? (() => { try { return raw.baseUrl ? new URL(String(raw.baseUrl)).origin : ""; } catch { return ""; } })(), "websiteUrl"),
    routes, customRoutes, pagePatterns,
    fieldMapping: {
      listPath: String(fm.listPath ?? existing?.fieldMapping.listPath ?? "data").slice(0, 120),
      itemPath: String(fm.itemPath ?? existing?.fieldMapping.itemPath ?? "data").slice(0, 120),
      fields: Object.keys(fields).length ? fields : { ...(existing?.fieldMapping.fields || DEFAULT_FIELDS) },
    },
    auth: { headerName, ...(secretEncrypted ? { secretEncrypted } : {}), secretSet: !!secretEncrypted, ...(envName ? { envName } : {}), ...(secretEncrypted && secretSource ? { secretSource } : {}) },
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
    out.pagePatterns = { path: cfg.pagePatterns[0], method: "GET", enabled: false }; // website-kind hint, unverified
  // Re-asserting via spread would keep the original key position; delete +
  // set moves productList after the legacy-mapped productSearch entry.
  if (cfg.routes.productList) { delete out.productList; out.productList = cfg.routes.productList; }
  return out;
};

/** Preset-filtered catalog entries with this client's defined
 *  path/method/enabled overlaid. pagePatterns appears as its own
 *  website-kind entry, defined when patterns are stored. */
const catalogView = (cfg: ConnectorRoutesConfig) =>
  catalogForPreset(cfg.preset).map((c) => {
    const def = c.key === "pagePatterns"
      ? (cfg.pagePatterns.length ? { path: cfg.pagePatterns[0], method: "GET" as RouteMethod, enabled: false } : undefined)
      : cfg.routes[c.key as RouteKey];
    const genericGuess = cfg.preset === "generic-rest" && c.kind === "backend";
    // Per-preset purpose: a school client never sees Elite/shop text
    // (the shared botPublicAll catalog purpose names every project).
    const BOT_PURPOSE: Record<string, string> = {
      school: "Unified bot route (preferred): school identity/contact, admission circulars, notices, fees, classes, achievements and quick messages in one pull (data.{school,circulars,notices,fees,classes,achievements,quickMessages}+memoryText). Auth: connector auth secret in the x-chatbot-client-secret header. HTML memory fetch pages are only a supplement.",
      apartment: "Unified bot route (preferred): apartments, services/facilities, pricing and contact in one pull (data.sections.{apartments,servicesFacilities,pricing,contact}). Auth: connector auth secret in the x-chatbot-client-secret header. HTML memory fetch pages are only a supplement.",
      webcraft: "Unified bot route (preferred): site, products, packages, services, contact, about, policies, portfolio, testimonials and FAQ in one pull. Auth: connector auth secret in the x-chatbot-client-secret header. HTML memory fetch pages are only a supplement.",
      "elite-store": "Unified bot route (preferred): store, catalogue, delivery, payments, flash sales, banners, homepage sections, vendors, reviews, FAQ, policies and about in one pull (data.sections{...}+memoryText). Auth: connector auth secret in the x-chatbot-client-secret header. HTML memory fetch pages are only a supplement.",
    };
    const schoolVerifiedPage = cfg.preset === "school"
      && (SCHOOL_VERIFIED_PAGE_KEYS as readonly string[]).includes(c.key);
    return { ...c, presets: [...c.presets],
      ...(c.key === "botPublicAll" && BOT_PURPOSE[cfg.preset]
        ? { purpose: BOT_PURPOSE[cfg.preset] } : {}),
      ...(schoolVerifiedPage
        ? { verified: true, disabledReason: undefined,
            purpose: `HTML memory fetch: verified school ${c.key} page on websiteUrl (live sitemap verified 27 Dec 2026; supplement only — the unified bot route is preferred)` }
        : {}),
      ...(c.key === "pagePatterns" && cfg.preset === "school"
        ? { verified: true, disabledReason: undefined, path: cfg.pagePatterns[0] || "/",
            purpose: "HTML memory fetch: verified school website pages on websiteUrl (/, /about, /admission, /notices, /achievements, /leaderboard, /gallery, /downloads, /faq, /contact; supplement only — the unified bot route is preferred)" }
        : {}),
      ...(genericGuess ? { verified: false, disabledReason: UNVERIFIED_ROUTE_REASON } : {}),
      ...(def ? { path: def.path, method: def.method,
        enabled: def.enabled ?? (genericGuess ? false : c.enabled), defined: true }
        : { defined: false, ...(genericGuess ? { enabled: false } : {}) }) };
  });

/** Public view — the auth secret is NEVER included, only secretSet.
 *  `businessType` (optional override, e.g. the client row's current value)
 *  + `recommendedPreset` let the dashboard preselect a preset; `presets`
 *  + `presetAliases` are the full picker list. */
export const connectorRoutesView = (
  cfg: ConnectorRoutesConfig | null,
  businessType?: unknown,
) => cfg ? {
  preset: cfg.preset, backendBaseUrl: cfg.backendBaseUrl, websiteUrl: cfg.websiteUrl,
  businessType: businessType ? normaliseBusinessType(businessType) : cfg.businessType ?? null,
  recommendedPreset: recommendedConnectorPreset(businessType ?? cfg.businessType),
  presets: [...CONNECTOR_PRESETS], presetAliases: { ...CONNECTOR_PRESET_ALIASES },
  routes: viewRoutes(cfg),
  customRoutes: (cfg.customRoutes || []).map((r) => ({
    ...r, queryParams: r.queryParams.map((q) => ({ ...q })),
    variables: r.variables.map((v) => ({ ...v })),
    fieldMapping: { ...r.fieldMapping, fields: { ...r.fieldMapping.fields } },
  })),
  customRouteKeys: (cfg.customRoutes || []).map((r) => r.key),
  pagePatterns: cfg.pagePatterns, fieldMapping: cfg.fieldMapping,
  auth: { headerName: cfg.auth.headerName, secretSet: !!cfg.auth.secretSet, envName: cfg.auth.envName || null, secretSource: cfg.auth.secretSource || null },
  timeoutMs: cfg.timeoutMs, updatedAt: cfg.updatedAt || null,
  definedRoutes: ROUTE_KEYS.filter((k) => cfg.routes[k]?.path),
  // Catalog filtered by THIS client's preset (kind/verified/presets on
  // every entry): a non-elite client never receives the Elite catalog.
  // Generic-rest shares a few elite keys, but its paths are guesses, so
  // those entries are reported unverified+disabled for generic clients.
  catalog: catalogView(cfg),
  backendCatalog: catalogView(cfg).filter((c) => c.kind === "backend"),
  websiteCatalog: catalogView(cfg).filter((c) => c.kind === "website"),
  disabledModules: cfg.preset === "elite-store" ? DISABLED_MODULES : [],
  // Frontend (c799b4fe) connector shape mirrors:
  type: cfg.preset === "knowledge-only" ? "knowledge-only" : cfg.preset === "elite-store" ? "webcraft-app" : "generic-rest",
  baseUrl: cfg.backendBaseUrl, authHeader: cfg.auth.headerName, authEnv: cfg.auth.envName || "",
  // Endpoint mirrors only for keys this preset actually defines — a
  // school view carries no product/order/package keys at all.
  endpoints: Object.fromEntries(Object.entries({
    products: cfg.routes.productList?.path || cfg.routes.productSearch?.path,
    product: cfg.routes.productDetail?.path, order: cfg.routes.orderCreate?.path,
    properties: cfg.routes.propertyList?.path || cfg.routes.propertySearch?.path,
    property: cfg.routes.propertyDetail?.path,
    services: cfg.routes.serviceList?.path, packages: cfg.routes.packageList?.path,
    botPublicAll: cfg.routes.botPublicAll?.path,
  }).filter(([, v]) => v !== undefined)),
  fieldMap: cfg.fieldMapping.fields, listPath: cfg.fieldMapping.listPath, itemPath: cfg.fieldMapping.itemPath,
} : null;

/** Preselect metadata for a client with NO connector configured yet, so
 *  the dashboard can pre-tick the recommended preset before first save. */
export async function connectorRecommendation(clientKey: string): Promise<{
  businessType: PresetBusinessType; recommendedPreset: ConnectorPreset;
  presets: ConnectorPreset[]; presetAliases: Record<string, ConnectorPreset>;
} | null> {
  const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  if (!row) return null;
  const businessType = normaliseBusinessType(row.businessType || row.config?.businessType);
  return {
    businessType, recommendedPreset: recommendedConnectorPreset(businessType),
    presets: [...CONNECTOR_PRESETS], presetAliases: { ...CONNECTOR_PRESET_ALIASES },
  };
}

export async function loadConnectorRoutes(clientKey: string): Promise<ConnectorRoutesConfig | null> {
  const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  const raw = row?.config?.connectorRoutes;
  if (!raw || typeof raw !== "object") return null;
  // Client row businessType is the source of truth; the stored mirror is
  // only a fallback for rows that never set one.
  const businessType = row.businessType || row.config?.businessType || raw.businessType;
  try { return normaliseConnectorRoutes({ ...raw, businessType, auth: { headerName: raw.auth?.headerName, envName: raw.auth?.envName } },
    { ...raw, businessType, auth: { headerName: raw.auth?.headerName || "Authorization", secretEncrypted: raw.auth?.secretEncrypted, secretSet: !!raw.auth?.secretEncrypted, envName: raw.auth?.envName, secretSource: raw.auth?.secretSource } } as ConnectorRoutesConfig); }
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
  // businessType is a client field, not connector-editable: the row wins
  // over any value riding in the payload/view round-trip.
  const rowBusinessType = row.businessType || row.config?.businessType;
  const cfg = normaliseConnectorRoutes(
    rowBusinessType ? { ...raw, businessType: rowBusinessType } : raw, existing);
  const config: Record<string, any> = { ...((row.config && typeof row.config === "object") ? row.config : {}), connectorRoutes: cfg };
  // One secret everywhere (28 Dec 2026): for bot presets (school / elite /
  // apartment / webcraft) the connector secret IS the client secret. A
  // value pasted here therefore also rebinds the client-secret hash, so
  // Backend Routes, School/Shop Settings and server-to-server auth can
  // never hold two different values. Generic/custom backends keep their
  // own API key separate (no rebind).
  const secretIn = raw?.auth && "secret" in raw.auth ? raw.auth.secret : raw?.auth && "value" in raw.auth ? raw.auth.value : raw?.authSecret;
  if (typeof secretIn === "string" && secretIn.trim() && BOT_PRESETS.includes(cfg.preset)) {
    const value = secretIn.trim();
    const hash = hashClientSecret(value);
    if (config.clientSecret?.hash !== hash)
      config.clientSecret = { hash, prefix: value.startsWith("cs_") ? value.slice(0, 11) : value.slice(0, 3) + "…",
        createdAt: new Date().toISOString(), revokedAt: null };
  }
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
  const preset = normaliseConnectorPreset(presetRaw);
  if (!preset)
    throw new ClassifiedError(400, `preset must be one of ${CONNECTOR_PRESETS.join(", ")} (aliases: ${Object.keys(CONNECTOR_PRESET_ALIASES).join(", ")}).`, "CONNECTOR_PRESET_UNKNOWN");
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
    preset, businessType: existing?.businessType, backendBaseUrl: urls.backendBaseUrl ?? existing?.backendBaseUrl ?? "",
    websiteUrl: urls.websiteUrl ?? existing?.websiteUrl ?? "",
    routes: p.routes, pagePatterns: p.pagePatterns, fieldMapping: p.fieldMapping,
    // Preset applies replace catalog routes only — custom routes survive.
    customRoutes: existing?.customRoutes || [],
    // Bot presets ensure the client-secret header name (secret kept):
    // every project backend expects x-chatbot-client-secret on
    // GET /api/bot/public/all.
    auth: { headerName: BOT_PRESETS.includes(preset) ? BOT_CLIENT_SECRET_HEADER
      : existing?.auth.headerName || "Authorization" },
    timeoutMs: existing?.timeoutMs,
  }, { confirmOverwrite: urls.confirmReplace === true });
}

/**
 * One secret everywhere (owner, 28 Dec 2026): the client secret generated
 * in the Owner Portal is auto-set as the Backend Routes connector secret
 * at create and on every regenerate — the owner pastes the shown-once
 * value only into the project settings (e.g. School Settings → Chatbot
 * client secret), never into Backend Routes as a second step. Existing
 * routes/URLs/custom routes are preserved; a client with no connector
 * yet gets its recommended preset seeded so the secret has a home.
 * `secret: null` (revoke) clears the connector secret too.
 */
export async function syncGeneratedClientSecret(
  clientKey: string, secret: string | null,
  opts: { businessType?: unknown; backendBaseUrl?: string; websiteUrl?: string } = {},
): Promise<{ connectorSecretSet: boolean; preset: ConnectorPreset | null }> {
  const existing = await loadConnectorRoutes(clientKey);
  if (!secret) {
    if (!existing?.auth.secretEncrypted) return { connectorSecretSet: false, preset: existing?.preset ?? null };
    const cfg = await saveConnectorRoutes(clientKey, { ...existing,
      auth: { headerName: existing.auth.headerName, secret: null, envName: "" } });
    return { connectorSecretSet: false, preset: cfg.preset };
  }
  if (existing) {
    const cfg = await saveConnectorRoutes(clientKey, { ...existing,
      auth: { headerName: BOT_PRESETS.includes(existing.preset) ? BOT_CLIENT_SECRET_HEADER : existing.auth.headerName,
        secret, secretSource: "generated", envName: "" } });
    return { connectorSecretSet: true, preset: cfg.preset };
  }
  const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  const businessType = opts.businessType ?? row?.businessType ?? row?.config?.businessType;
  const preset = recommendedConnectorPreset(businessType);
  const seed = presetRoutes(preset);
  const cfg = await saveConnectorRoutes(clientKey, {
    preset, businessType, backendBaseUrl: opts.backendBaseUrl || "",
    websiteUrl: opts.websiteUrl || "", routes: seed.routes,
    pagePatterns: seed.pagePatterns, fieldMapping: seed.fieldMapping,
    customRoutes: [],
    auth: { headerName: preset === "real-estate" ? "Authorization" : BOT_CLIENT_SECRET_HEADER,
      secret, secretSource: "generated", envName: "" },
  });
  return { connectorSecretSet: true, preset: cfg.preset };
}

/** True when the stored connector secret decrypts to the same value the
 *  client-secret hash was made from (value itself never leaves here). */
export function connectorSecretMatchesClientSecret(
  connectorRoutesRaw: any, clientSecretHash: unknown,
): boolean {
  const enc = connectorRoutesRaw?.auth?.secretEncrypted;
  if (!enc || !clientSecretHash) return false;
  try { return hashClientSecret(decryptSecret(String(enc))) === String(clientSecretHash); }
  catch { return false; }
}

export const getPathValue = (obj: any, path?: string): any => {
  if (!path) return obj;
  return String(path).split(".").reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);
};
/** The connector auth secret (encrypted at rest, or env-named), decrypted
 *  only at call time and never returned in any view. */
const connectorSecret = (cfg: ConnectorRoutesConfig): string => {
  if (cfg.auth.secretEncrypted) { try { return decryptSecret(cfg.auth.secretEncrypted); } catch { return ""; } }
  return cfg.auth.envName ? process.env[cfg.auth.envName] || "" : "";
};
export const authHeadersFor = (cfg: ConnectorRoutesConfig): Record<string, string> => {
  const secret = connectorSecret(cfg);
  if (!secret) return {};
  // Elite Store auth middleware verifies the Authorization header as a
  // RAW JWT (no Bearer prefix — a prefix fails verification). Other
  // backends keep the Bearer convention for Authorization.
  const isAuthz = cfg.auth.headerName.toLowerCase() === "authorization";
  const value = !isAuthz ? secret
    : cfg.preset === "elite-store" ? secret.replace(/^Bearer\s+/i, "")
    : /^(bearer|basic)\s/i.test(secret) ? secret : `Bearer ${secret}`;
  return { [cfg.auth.headerName]: value };
};
/** Auth headers for one catalog route: a route with a fixed
 *  authHeaderName (botPublicAll / school sections → x-chatbot-client-secret) always
 *  sends the connector secret under THAT header name, whatever the
 *  client's general header name is set to. */
export const authHeadersForRoute = (
  cfg: ConnectorRoutesConfig, entry?: CatalogEntry | null,
): Record<string, string> => {
  if (entry?.authHeaderName) {
    const secret = connectorSecret(cfg);
    return secret ? { [entry.authHeaderName]: secret } : {};
  }
  return authHeadersFor(cfg);
};
/** Route kind for a key: website pages vs backend API routes. */
export const routeKindOf = (key: string): "backend" | "website" =>
  (WEBSITE_PAGE_KEYS as readonly string[]).includes(key) || key === "pagePatterns"
    ? "website" : catalogByKey.get(key)?.kind || "backend";
export const resolveRouteUrl = (cfg: ConnectorRoutesConfig, key: RouteKey, vars: Record<string, string> = {}): string | null => {
  const def = cfg.routes[key];
  if (!def?.path) return null;
  let path = def.path;
  for (const [k, v] of Object.entries(vars)) path = path.replaceAll(`{${k}}`, encodeURIComponent(v));
  path = path.replace(/\{[a-zA-Z]+\}/g, ""); // unfilled template vars drop out for list/test calls
  if (/^https?:\/\//i.test(path)) return path;
  // Kind separation is strict: website pages resolve on websiteUrl
  // only, backend routes on backendBaseUrl only — a missing base is a
  // configuration gap to report, never a reason to call the other host.
  const base = routeKindOf(key) === "website" ? cfg.websiteUrl : cfg.backendBaseUrl;
  if (!base) return null;
  return `${base.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
};

export interface RouteTestResult {
  ok: boolean; routeKey: string; url: string | null; method: string;
  status: number | null; ms: number; contentType: string | null;
  count: number | null; sampleKeys: string[]; sample: unknown;
  dryRun?: boolean; executed?: boolean; note?: string;
  /** True when routeKey named an owner-defined custom route. */
  custom?: boolean; name?: string;
  /** Catalog classification of the tested route, when it is one. */
  kind?: "backend" | "website"; verified?: boolean; presets?: ConnectorPreset[];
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
  const requestedKey = String(input.routeKey || "productList");
  const routeKey = canonicalRouteKey(requestedKey) as RouteKey;
  const base: RouteTestResult = { ok: false, routeKey, url: null, method: "GET", status: null, ms: 0, contentType: null, count: null, sampleKeys: [], sample: null, error: null };
  const fail = (code: string, message: string, extra: Partial<RouteTestResult> = {}): RouteTestResult =>
    ({ ...base, ...extra, error: { code, message, messageBn: new ClassifiedError(400, message, code).messageBn } });
  if (!cfg) return fail("MEMORY_ROUTES_NOT_DEFINED", "No connector routes are defined for this client yet. Apply a preset or define routes first.");
  // A non-catalog key may name an owner-defined custom route (keys are
  // unique slugs that never shadow the catalog, so this is unambiguous).
  const custom = (ROUTE_KEYS as readonly string[]).includes(routeKey) ? undefined
    : (cfg.customRoutes || []).find((r) => r.key === requestedKey || r.key === slugifyRouteKey(requestedKey));
  if (cfg.preset === "knowledge-only" && !custom) return { ...base, ok: true, error: null, sample: { mode: "knowledge-only", note: "No backend route to test — the chatbot answers from memory/knowledge only." } };
  let def: { path: string; method: string; enabled?: boolean };
  let vars: Record<string, string>;
  let url: string | null;
  let fieldMapping = cfg.fieldMapping;
  if (custom) {
    base.routeKey = custom.key; base.custom = true; base.name = custom.name;
    def = { path: custom.path, method: custom.method, enabled: custom.enabled };
    vars = { ...Object.fromEntries(custom.variables.map((v) => [v.name, v.example])), ...(input.vars || {}) };
    url = resolveCustomRouteUrl(custom, input.vars || {}, cfg.backendBaseUrl || cfg.websiteUrl);
    fieldMapping = custom.fieldMapping;
    if (!url) return fail("CONNECTOR_ROUTES_INVALID", `Custom route "${custom.key}" has no baseUrl and the connector has no backendBaseUrl/websiteUrl to resolve it against.`);
  } else {
    if (!(ROUTE_KEYS as readonly string[]).includes(routeKey))
      return fail("CONNECTOR_ROUTES_INVALID",
        `routeKey must be a catalog route (${ROUTE_KEYS.join(", ")})${cfg.customRoutes?.length ? ` or a custom route key (${cfg.customRoutes.map((r) => r.key).join(", ")})` : ""}.`);
    const catalogDef = cfg.routes[routeKey];
    if (!catalogDef?.path) return fail("ROUTE_NOT_DEFINED", `Route "${routeKey}" is not defined for this client. Define it (or apply a preset) and test again.`);
    def = catalogDef;
    vars = { ...routeVarDefaults(def.path), ...(input.vars || {}) };
    url = resolveRouteUrl(cfg, routeKey, vars);
    if (!url) return fail("CONNECTOR_ROUTES_INVALID",
      routeKindOf(routeKey) === "website"
        ? `Route "${routeKey}" is a website page but no websiteUrl is set to resolve it against (website pages never resolve on backendBaseUrl).`
        : `Route "${routeKey}" is a backend route but no backendBaseUrl is set to resolve it against (backend routes never resolve on websiteUrl).`);
  }
  base.url = url; base.method = def.method;
  // Destructive or disabled routes are NEVER executed by a test: dry-run
  // resolves the URL with placeholder vars and reports what would be called.
  const entry = custom ? undefined : catalogByKey.get(routeKey);
  if (entry) { base.kind = entry.kind; base.verified = entry.verified; base.presets = [...entry.presets]; }
  const disabled = def.enabled === false || (def.enabled === undefined && entry?.enabled === false);
  if (disabled || entry?.destructive || def.method !== "GET") {
    const why = disabled ? "route is disabled" : "route is destructive/mutating";
    return { ...base, ok: true, dryRun: true, executed: false,
      note: `Dry-run only (${why}): ${def.method} ${url} was NOT executed.`,
      sample: { dryRun: true, executed: false, method: def.method, url, vars,
        auth: entry?.auth || null, authHeaderName: entry?.authHeaderName || null,
        kind: entry?.kind || null, verified: entry?.verified ?? null,
        presets: entry?.presets || null, usage: entry?.usage || null,
        ...(entry && !entry.verified && entry.disabledReason ? { disabledReason: entry.disabledReason } : {}),
        ...(custom ? { custom: true, name: custom.name, purpose: custom.purpose } : {}) } };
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
      headers: { accept: "application/json,text/html;q=0.8", ...authHeadersForRoute(cfg, entry) },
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
    const list = (entry?.listPath ? getPathValue(json, entry.listPath) : undefined)
      ?? getPathValue(json, fieldMapping.listPath) ?? json?.data ?? json;
    const arr = Array.isArray(list) ? list
      : Array.isArray(list?.items) ? list.items
      : list && typeof list === "object"
        ? (Object.values(list).find((v) => Array.isArray(v)) as unknown[] | undefined) ?? null
        : null;
    const first = arr?.[0] ?? getPathValue(json, fieldMapping.itemPath)
      ?? (list && typeof list === "object" ? list : json);
    const sampleKeys = first && typeof first === "object" && !Array.isArray(first) ? Object.keys(first).slice(0, 30) : [];
    const mappedSample: Record<string, unknown> = {};
    if (first && typeof first === "object") {
      // Catalog hints are the exact defaults; a saved non-identity
      // mapping (owner-customised) wins over them.
      const mappingFields = { ...(entry?.fieldMappingHints || {}),
        ...Object.fromEntries(Object.entries(fieldMapping.fields)
          .filter(([k, v]) => v && v !== k)) };
      for (const [field, path] of Object.entries(
        Object.keys(mappingFields).length ? mappingFields : fieldMapping.fields)) {
        const v = getPathValue(first, path);
        if (v !== undefined && (typeof v !== "object" || v === null)) mappedSample[field] = v;
      }
    }
    return { ...base, ok: true, status: res.status, ms, contentType,
      count: arr ? arr.length : null, sampleKeys, sample: mappedSample };
  } catch (e: any) {
    const ms = Date.now() - started;
    if (e?.name === "AbortError") return fail("ROUTE_TEST_TIMEOUT", `Timed out after ${cfg.timeoutMs}ms waiting for ${url}.`, { ms });
    return fail("ROUTE_TEST_FAILED", `Could not reach ${url}: ${e?.message || e}`, { ms });
  } finally { clearTimeout(timer); }
}
