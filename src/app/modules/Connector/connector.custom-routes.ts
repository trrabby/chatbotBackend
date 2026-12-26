/**
 * Custom connector routes — owner-defined routes beyond the catalog.
 *
 * A custom route is one concrete endpoint of a client's own backend that
 * no preset knows about, e.g. generated from an example URL:
 *
 *   https://api.nexasoft.com.bd/packages/retail-pos?tab=YEARLY
 *   → { key: "packages-detail", name: "Packages detail", method: "GET",
 *       baseUrl: "https://api.nexasoft.com.bd",
 *       path: "/packages/{slug}",
 *       urlTemplate: "https://api.nexasoft.com.bd/packages/{slug}?tab={tab}",
 *       enabled: true,
 *       queryParams: [{ name: "tab", value: "YEARLY", placeholder: "{tab}" }],
 *       variables: [{ name: "slug", example: "retail-pos", source: "path" },
 *                   { name: "tab", example: "YEARLY", source: "query" }],
 *       fieldMapping: { listPath: "data", itemPath: "data", fields: {…} },
 *       purpose: "…" }
 *
 * Stored inside config.connectorRoutes.customRoutes (max 50). Keys are
 * unique slugs and must not collide with a catalog route key or alias,
 * so test-route / memory can tell catalog and custom keys apart.
 * Preset applies preserve custom routes; only an explicit customRoutes
 * payload (including []) replaces them.
 */
import { ClassifiedError } from "../../../shared/errors";
import { CONNECTOR_CATALOG, type RouteMethod } from "./connector.catalog";

export type CustomRouteMethod = RouteMethod | "PUT";
export interface CustomRouteQueryParam { name: string; value: string; placeholder: string }
export interface CustomRouteVariable { name: string; example: string; source: "path" | "query" }
export interface CustomRouteFieldMapping {
  listPath: string; itemPath: string; fields: Record<string, string>;
}
export interface CustomConnectorRoute {
  key: string;
  name: string;
  method: CustomRouteMethod;
  path: string;
  urlTemplate: string;
  enabled: boolean;
  baseUrl: string;
  queryParams: CustomRouteQueryParam[];
  variables: CustomRouteVariable[];
  fieldMapping: CustomRouteFieldMapping;
  purpose: string;
}

export const MAX_CUSTOM_ROUTES = 50;
export const CUSTOM_ROUTE_DEFAULT_FIELDS: Record<string, string> = {
  id: "id", name: "name", description: "description", category: "category",
  brand: "brand", sku: "sku", price: "price", comparePrice: "comparePrice",
  stock: "stock", url: "url", image: "image",
};
export const defaultCustomFieldMapping = (): CustomRouteFieldMapping => ({
  listPath: "data", itemPath: "data", fields: { ...CUSTOM_ROUTE_DEFAULT_FIELDS },
});

const invalid = (message: string): ClassifiedError =>
  new ClassifiedError(400, message, "CONNECTOR_ROUTES_INVALID");

export const slugifyRouteKey = (raw: unknown): string =>
  String(raw || "").trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64).replace(/-+$/, "");

const titleize = (s: string): string =>
  s.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());

/* ── generator ──────────────────────────────────────────────────────────── */

/** Literal path segments that are never a {slug}/{id} value, even after a
 *  collection segment (e.g. /api/cms/products/public, /categories/tree). */
const LITERAL_SEGMENTS = new Set([
  "api", "public", "active", "featured", "tree", "options", "search",
  "trending", "slug", "id", "publicid", "productid", "categoryid",
  "brandid", "vendorid", "track", "guest", "create", "list", "detail",
  "my-orders", "my-coupons", "my-history", "my-requests", "unread-count",
  "mark-all-read", "coupon-eligibility", "move-to-cart", "visit-booking",
  "sitemap.xml", "robots.txt", "health", "status", "config", "settings",
]);
/** Segment after one of these markers is a value of the named kind. */
const MARKER_KIND: Record<string, "slug" | "id"> = {
  slug: "slug", id: "id", publicid: "id", productid: "id",
  categoryid: "id", brandid: "id", vendorid: "id",
};
const isIdLike = (seg: string): boolean =>
  /^\d+$/.test(seg)
  || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg) // uuid
  || /^[0-9a-f]{24}$/i.test(seg); // Mongo ObjectId
const isSlugLike = (seg: string): boolean =>
  /^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(seg) && !LITERAL_SEGMENTS.has(seg);
const isCollectionLike = (seg: string): boolean =>
  /^[a-z][a-z0-9-]*s$/.test(seg) && !LITERAL_SEGMENTS.has(seg);

/**
 * Generate a custom-route template from one example URL. Pure — nothing
 * is fetched or saved. Heuristics: numeric/uuid/ObjectId segment → {id};
 * slug-like segment after a collection (or after a literal `slug`
 * marker) → {slug}; every query param → a {param} placeholder keeping
 * the example value. The first segment stays literal (it names the
 * resource), unless it is id-like.
 */
export function generateRouteTemplate(exampleUrl: string, name?: string): CustomConnectorRoute {
  const raw = String(exampleUrl || "").trim();
  let u: URL;
  try { u = new URL(raw); } catch { throw invalid(`Example URL is not a valid URL: ${raw || "(empty)"}`); }
  if (!/^https?:$/.test(u.protocol)) throw invalid("Example URL must start with http:// or https://");
  if (u.username || u.password) throw invalid("Example URL must not contain credentials.");

  const segments = u.pathname.split("/").filter(Boolean)
    .map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  const variables: CustomRouteVariable[] = [];
  const usedNames = new Set<string>();
  const varName = (base: string): string => {
    let candidate = base, n = 2;
    while (usedNames.has(candidate)) candidate = `${base}${n++}`;
    usedNames.add(candidate);
    return candidate;
  };
  const templated = segments.map((seg, i) => {
    const prev = (segments[i - 1] || "").toLowerCase();
    let kind: "slug" | "id" | null = null;
    if (isIdLike(seg)) kind = "id";
    else if (MARKER_KIND[prev]) kind = MARKER_KIND[prev];
    else if (i > 0 && isSlugLike(seg)) kind = "slug";
    else if (i > 0 && isCollectionLike(prev) && !LITERAL_SEGMENTS.has(seg.toLowerCase())
      && /^[a-z0-9][a-z0-9-]*$/.test(seg) && !isCollectionLike(seg)) kind = "slug";
    if (!kind) return seg;
    const varKey = varName(kind);
    variables.push({ name: varKey, example: seg, source: "path" });
    return `{${varKey}}`;
  });
  const path = "/" + templated.join("/");

  const queryParams: CustomRouteQueryParam[] = [];
  for (const [param, value] of u.searchParams.entries()) {
    if (queryParams.some((q) => q.name === param)) continue;
    const varKey = varName(/^[A-Za-z][A-Za-z0-9_]*$/.test(param) ? param : slugifyRouteKey(param).replace(/-/g, "_") || "param");
    queryParams.push({ name: param, value, placeholder: `{${varKey}}` });
    variables.push({ name: varKey, example: value, source: "query" });
  }

  const baseUrl = u.origin;
  const lastLiteral = [...segments].reverse()
    .find((s, idx) => templated[segments.length - 1 - idx] === s && !LITERAL_SEGMENTS.has(s.toLowerCase()));
  const derivedName = lastLiteral
    ? titleize(lastLiteral) + (variables.some((v) => v.source === "path") ? " detail" : "")
    : "Custom route";
  const routeName = String(name || "").trim().slice(0, 120) || derivedName;
  let key = slugifyRouteKey(routeName) || "custom-route";
  // A generated key must never shadow a catalog route (e.g. "Delivery").
  if (CONNECTOR_CATALOG.some((c) => c.key === key)) key = `${key}-custom`.slice(0, 64);

  return {
    key, name: routeName, method: "GET", path,
    urlTemplate: buildUrlTemplate(baseUrl, path, queryParams),
    enabled: true, baseUrl, queryParams, variables,
    fieldMapping: defaultCustomFieldMapping(),
    purpose: `Fetch ${routeName} data from the client backend.`,
  };
}

export function buildUrlTemplate(
  baseUrl: string, path: string, queryParams: CustomRouteQueryParam[],
): string {
  const qs = queryParams
    .map((q) => `${encodeURIComponent(q.name)}=${q.placeholder || encodeURIComponent(q.value)}`)
    .join("&");
  return `${baseUrl.replace(/\/+$/, "")}${path}${qs ? `?${qs}` : ""}`;
}

/* ── normalise / validate ───────────────────────────────────────────────── */

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const VAR_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const FIELD_PATH = /^[A-Za-z0-9_.$-]+$/;

const cleanBaseUrl = (v: unknown, label: string): string => {
  const s = String(v || "").trim().replace(/\/+$/, "");
  if (!s) return "";
  if (/\s|\\/.test(s)) throw invalid(`${label} must be a single http(s) URL with no spaces.`);
  let u: URL;
  try { u = new URL(s); } catch { throw invalid(`${label} is not a valid URL: ${s}`); }
  if (!/^https?:$/.test(u.protocol)) throw invalid(`${label} must start with http:// or https://`);
  if (u.username || u.password) throw invalid(`${label} must not contain credentials.`);
  return s;
};

/** Split a path/urlTemplate that may carry a query string (and, for a
 *  full URL, an origin) into { baseUrl?, path, query: [name, value][] }.
 *  Parsed by hand so {placeholder} braces survive (URL() encodes them). */
function splitTemplate(raw: string, label: string): { baseUrl?: string; path: string; query: [string, string][] } {
  let s = String(raw || "").trim();
  if (!s) throw invalid(`${label} path is required.`);
  if (/\s/.test(s)) throw invalid(`${label} path must not contain spaces.`);
  let baseUrl: string | undefined;
  const originMatch = s.match(/^(https?:\/\/[^/?#]+)(\/[^?#]*)?(?:\?([^#]*))?$/i);
  if (originMatch) {
    baseUrl = cleanBaseUrl(originMatch[1], label);
    s = (originMatch[2] || "/") + (originMatch[3] ? `?${originMatch[3]}` : "");
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(s)) {
    throw invalid(`${label} path must start with "/" or be a full http(s) URL.`);
  }
  const [pathPart, queryPart = ""] = s.split("?", 2);
  const path = pathPart.startsWith("/") ? pathPart : `/${pathPart}`;
  if (path.length > 500) throw invalid(`${label} path is too long (max 500).`);
  for (const m of path.matchAll(/\{([^}]*)\}/g))
    if (!VAR_NAME.test(m[1])) throw invalid(`${label} path has an invalid placeholder {${m[1]}}.`);
  if (/[{}]/.test(path.replace(/\{[A-Za-z][A-Za-z0-9_]*\}/g, "")))
    throw invalid(`${label} path has unbalanced placeholder braces.`);
  const query: [string, string][] = [];
  for (const pair of queryPart.split("&").filter(Boolean)) {
    const eq = pair.indexOf("=");
    const k = eq >= 0 ? pair.slice(0, eq) : pair;
    const v = eq >= 0 ? pair.slice(eq + 1) : "";
    try { query.push([decodeURIComponent(k), decodeURIComponent(v)]); }
    catch { query.push([k, v]); }
  }
  return { baseUrl, path, query };
}

function normaliseFieldMapping(raw: any, label: string): CustomRouteFieldMapping {
  const fm = raw && typeof raw === "object" ? raw : {};
  const listPath = String(fm.listPath ?? "data").trim().slice(0, 120);
  const itemPath = String(fm.itemPath ?? "data").trim().slice(0, 120);
  for (const [field, p] of [["listPath", listPath], ["itemPath", itemPath]] as const)
    if (p && !FIELD_PATH.test(p)) throw invalid(`${label} fieldMapping.${field} is not a valid field path: ${p}`);
  const fields: Record<string, string> = { ...CUSTOM_ROUTE_DEFAULT_FIELDS };
  // Tolerate the editor's flat field record (no fields wrapper).
  const flatFields = !fm.fields && Object.keys(fm).some((k) => k !== "listPath" && k !== "itemPath")
    ? Object.fromEntries(Object.entries(fm).filter(([k]) => k !== "listPath" && k !== "itemPath"))
    : null;
  if (flatFields || (fm.fields && typeof fm.fields === "object")) {
    fm.fields = fm.fields || flatFields;
    const entries = Object.entries(fm.fields);
    if (entries.length > 50) throw invalid(`${label} fieldMapping.fields has too many entries (max 50).`);
    for (const [k, v] of entries) {
      const p = String(v || "").trim();
      if (!p) { delete fields[String(k).slice(0, 40)]; continue; }
      if (!FIELD_PATH.test(p)) throw invalid(`${label} fieldMapping.fields.${k} is not a valid field path: ${p}`);
      fields[String(k).slice(0, 40)] = p.slice(0, 120);
    }
  }
  return { listPath, itemPath, fields };
}

export function normaliseCustomRoute(raw: any, index = 0): CustomConnectorRoute {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw invalid(`customRoutes[${index}] must be an object.`);
  const label = `Custom route ${raw.key || raw.name || `#${index + 1}`}`;
  const name = String(raw.name || "").trim().slice(0, 120)
    || titleize(slugifyRouteKey(raw.key) || "custom-route");
  const key = slugifyRouteKey(raw.key || name);
  if (!key) throw invalid(`${label}: key/name must contain letters or numbers.`);
  const method = String(raw.method || "GET").toUpperCase();
  if (!METHODS.includes(method))
    throw invalid(`${label}: method must be GET, POST, PUT, PATCH or DELETE.`);

  // path wins; urlTemplate only supplies what path/baseUrl/queryParams omit.
  const fromPath = raw.path ? splitTemplate(String(raw.path), label) : null;
  const fromTemplate = raw.urlTemplate ? splitTemplate(String(raw.urlTemplate), label) : null;
  const split = fromPath || fromTemplate;
  if (!split) throw invalid(`${label}: path (or urlTemplate) is required.`);
  const path = split.path;
  const baseUrl = cleanBaseUrl(raw.baseUrl, `${label} baseUrl`)
    || split.baseUrl || fromTemplate?.baseUrl || "";

  // Query params: explicit list wins; otherwise derive from the template
  // query (a literal value becomes the placeholder's example).
  let queryParams: CustomRouteQueryParam[] = [];
  if (Array.isArray(raw.queryParams) && raw.queryParams.length) {
    if (raw.queryParams.length > 20) throw invalid(`${label}: too many queryParams (max 20).`);
    for (const q of raw.queryParams) {
      const qName = String(q?.name || "").trim();
      if (!/^[A-Za-z0-9_.-]+$/.test(qName)) throw invalid(`${label}: invalid query param name "${qName}".`);
      if (queryParams.some((x) => x.name === qName)) continue;
      // Tolerate editor shape {example, variable} as well as canonical
      // {value, placeholder}.
      const placeholderIn = q?.placeholder
        ?? (q?.variable ? `{${q.variable}}` : undefined);
      const placeholder = placeholderIn === "" || placeholderIn === null || placeholderIn === false
        ? "" // fixed param: value is sent as-is
        : String(placeholderIn || `{${VAR_NAME.test(qName) ? qName : slugifyRouteKey(qName).replace(/-/g, "_")}}`);
      if (placeholder && !/^\{[A-Za-z][A-Za-z0-9_]*\}$/.test(placeholder))
        throw invalid(`${label}: query param "${qName}" placeholder must look like {name} or be empty for a fixed value.`);
      queryParams.push({ name: qName, value: String(q?.value ?? q?.example ?? "").slice(0, 200), placeholder });
    }
  } else {
    const pairs = split.query.length ? split.query : (fromTemplate?.query || []);
    for (const [qName, value] of pairs) {
      if (queryParams.some((x) => x.name === qName)) continue;
      const placeholderMatch = value.match(/^\{([A-Za-z][A-Za-z0-9_]*)\}$/);
      const varKey = placeholderMatch ? placeholderMatch[1]
        : VAR_NAME.test(qName) ? qName : slugifyRouteKey(qName).replace(/-/g, "_") || "param";
      queryParams.push({ name: qName, value: placeholderMatch ? "" : value.slice(0, 200), placeholder: `{${varKey}}` });
    }
  }

  // Variables are canonicalised from the template itself (path first,
  // then query); supplied entries only contribute their example values.
  const supplied = new Map<string, string>();
  if (Array.isArray(raw.variables))
    for (const v of raw.variables)
      if (v && VAR_NAME.test(String(v.name || "")))
        supplied.set(String(v.name), String(v.example ?? "").slice(0, 200));
  const variables: CustomRouteVariable[] = [];
  const addVariable = (varName: string, source: "path" | "query", fallback: string) => {
    if (variables.some((v) => v.name === varName)) return;
    variables.push({ name: varName, example: supplied.get(varName) ?? fallback, source });
  };
  for (const m of path.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g))
    addVariable(m[1], "path", m[1] === "id" || m[1].endsWith("Id") ? "1" : "sample-slug");
  for (const q of queryParams)
    if (q.placeholder) addVariable(q.placeholder.slice(1, -1), "query", q.value);

  return {
    key, name, method: method as CustomRouteMethod, path,
    urlTemplate: buildUrlTemplate(baseUrl, path, queryParams),
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
    baseUrl, queryParams, variables,
    fieldMapping: normaliseFieldMapping(raw.fieldMapping, label),
    purpose: String(raw.purpose || "").trim().slice(0, 500),
  };
}

/**
 * Validate + normalise the whole customRoutes list. `reservedKeys` are
 * the catalog route keys + aliases a custom key must not shadow.
 */
export function normaliseCustomRoutes(raw: unknown, reservedKeys: ReadonlySet<string>): CustomConnectorRoute[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw invalid("customRoutes must be an array.");
  if (raw.length > MAX_CUSTOM_ROUTES)
    throw invalid(`customRoutes has ${raw.length} routes (max ${MAX_CUSTOM_ROUTES}).`);
  const out: CustomConnectorRoute[] = [];
  const seen = new Set<string>();
  raw.forEach((entry, i) => {
    const route = normaliseCustomRoute(entry, i);
    if (reservedKeys.has(route.key))
      throw invalid(`Custom route key "${route.key}" collides with a built-in connector route key. Choose a different key.`);
    if (seen.has(route.key))
      throw invalid(`Duplicate custom route key "${route.key}" — keys must be unique.`);
    seen.add(route.key);
    out.push(route);
  });
  return out;
}

/** Resolve a custom route to a concrete URL: variable examples are the
 *  defaults, caller vars override. Falls back to the connector-level
 *  base URLs when the route carries none of its own. */
export function resolveCustomRouteUrl(
  route: CustomConnectorRoute,
  vars: Record<string, string> = {},
  fallbackBase = "",
): string | null {
  const values: Record<string, string> = {};
  for (const v of route.variables) values[v.name] = v.example;
  for (const q of route.queryParams)
    if (q.placeholder && values[q.placeholder.slice(1, -1)] === undefined)
      values[q.placeholder.slice(1, -1)] = q.value;
  Object.assign(values, vars);
  const fill = (s: string): string =>
    s.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (_m, k) =>
      values[k] !== undefined && values[k] !== "" ? encodeURIComponent(values[k]) : "");
  const base = (route.baseUrl || fallbackBase).replace(/\/+$/, "");
  if (!base) return null;
  const qs = route.queryParams
    .map((q) => `${encodeURIComponent(q.name)}=${q.placeholder ? fill(q.placeholder) : encodeURIComponent(q.value)}`)
    .join("&");
  return `${base}${fill(route.path)}${qs ? `?${qs}` : ""}`;
}
