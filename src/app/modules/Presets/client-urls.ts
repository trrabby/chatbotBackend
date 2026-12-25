/**
 * Phase 3 — dashboard-editable CLIENT URLS, one place.
 *
 * Before Phase 3 the four URLs a preset placeholder / card / connector
 * resolves against lived in three editors (connector routes, mirror
 * settings, client wizard) with three validation rules, and a partial
 * connector save carrying only websiteUrl silently wiped the saved
 * routes. This module is the unified owner/portal surface:
 *
 *   websiteUrl     connectorRoutes.websiteUrl   (preset {websiteUrl})
 *   backendBaseUrl connectorRoutes.backendBaseUrl (preset {backendBaseUrl})
 *   publicApiBase  mirror_public_api_base row   (preset {publicApiBase})
 *   siteBaseUrl    mirror_site_base_url row     (preset {siteBaseUrl})
 *
 * Storage is unchanged (no migration); updates are partial and preserve
 * connector routes/preset/auth and every other mirror setting. All
 * fields validate BEFORE any write, so a refused save changes nothing.
 *
 * Scheme allowlist: website/backend = http(s) only, no embedded
 * credentials, no private/loopback/link-local/.local/.internal host
 * (dev escape hatches CONNECTOR_ALLOW_PRIVATE / MIRROR_ALLOW_PRIVATE_URLS,
 * never in production). Public API / site base keep the stricter mirror
 * rule: https + public host only. Clearing a field is explicit
 * (null or "") — a cleared mirror base stays cleared (explicit empty
 * row), it does not resurrect the WebCraft default.
 */
import { isIP } from "node:net";
import { prisma } from "../../../shared/prisma";
import { ClassifiedError } from "../../../shared/errors";
import { audit } from "../Platform/platform.audit";
import {
  loadConnectorRoutes, saveConnectorRoutes,
} from "../Connector/connector.routes-config";
import {
  invalidateMirrorSettings, mirrorAllowPrivate, mirrorUrlError,
} from "../Mirror/mirror.settings";
import { isPrivateIp } from "../KnowledgeBase/website.crawl";
import type { ClientUrlValues, PresetUrlPlaceholderField } from "./preset-lines";

const db = prisma as any;

export type ClientUrlField = PresetUrlPlaceholderField;
export const CLIENT_URL_FIELDS: {
  field: ClientUrlField; label: string; labelBn: string; schemes: string[];
  placeholder: string; help: string; storage: string;
}[] = [
  { field: "websiteUrl", label: "Website URL", labelBn: "ওয়েবসাইট URL", schemes: ["https", "http"],
    placeholder: "https://shop.example.com", storage: "connectorRoutes.websiteUrl",
    help: "Public website presets open ({websiteUrl}/shop) and connector page routes resolve against." },
  { field: "backendBaseUrl", label: "Backend base URL", labelBn: "ব্যাকএন্ড বেস URL", schemes: ["https", "http"],
    placeholder: "https://api.shop.example.com", storage: "connectorRoutes.backendBaseUrl",
    help: "Client backend origin connector API routes resolve against ({backendBaseUrl})." },
  { field: "publicApiBase", label: "Public API base URL", labelBn: "পাবলিক API বেস URL", schemes: ["https"],
    placeholder: "https://api.example.com/api", storage: "mirror_public_api_base",
    help: "Public list-API base the mirror syncs from ({publicApiBase}). Https public only." },
  { field: "siteBaseUrl", label: "Site link base URL", labelBn: "সাইট লিংক বেস URL", schemes: ["https"],
    placeholder: "https://example.com", storage: "mirror_site_base_url",
    help: "Base for mirror card links ({siteBaseUrl}/packages/{slug}). Https public only." },
];
const FIELD_SET = new Set(CLIENT_URL_FIELDS.map((f) => f.field));
const MIRROR_KEY: Partial<Record<ClientUrlField, string>> = {
  publicApiBase: "mirror_public_api_base", siteBaseUrl: "mirror_site_base_url",
};

const allowPrivate = (): boolean =>
  process.env.CONNECTOR_ALLOW_PRIVATE === "true" || mirrorAllowPrivate();

const invalid = (message: string): never => {
  throw new ClassifiedError(400, message, "CLIENT_URL_INVALID");
};

/** Validate one client URL. Returns the normalised value ("" = clear). */
export function validateClientUrl(field: ClientUrlField, raw: unknown): string {
  const meta = CLIENT_URL_FIELDS.find((f) => f.field === field)!;
  if (raw === null || raw === undefined) return "";
  const s = String(raw).trim().replace(/\/+$/, "");
  if (!s) return "";
  if (s.length > 500 || /\s|\\/.test(s))
    invalid(`${meta.label} (${field}) must be a single address up to 500 characters, with no spaces.`);
  if (field === "publicApiBase" || field === "siteBaseUrl") {
    const err = mirrorUrlError(s);
    if (err) invalid(`${meta.label} (${field}): ${err}`);
    return s;
  }
  let u: URL;
  try { u = new URL(s); } catch { return invalid(`${meta.label} (${field}) is not a valid URL: ${s}. Use e.g. ${meta.placeholder}.`); }
  if (u.protocol !== "https:" && u.protocol !== "http:")
    invalid(`${meta.label} (${field}) scheme must be https:// or http:// (got ${u.protocol}//). Other schemes are not allowed.`);
  if (u.username || u.password)
    invalid(`${meta.label} (${field}) must not contain embedded credentials.`);
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) invalid(`${meta.label} (${field}) must contain a host name, e.g. ${meta.placeholder}.`);
  if (!allowPrivate()) {
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal"))
      invalid(`${meta.label} (${field}) points to a local/internal host — use the public address.`);
    if (isIP(host) && isPrivateIp(host))
      invalid(`${meta.label} (${field}) points to a private/internal IP address — use the public address.`);
  }
  return s;
}

/** Input aliases accepted beside the canonical fields (Phase 3
 *  integration): the dashboard's website box is one value, so {siteUrl}
 *  writes BOTH websiteUrl (connector/preset) and siteBaseUrl (mirror
 *  card links) — they can never drift apart from that editor. Mirror
 *  setting keys map to their field; {apiBase} = publicApiBase. */
export const CLIENT_URL_ALIASES: Record<string, ClientUrlField[]> = {
  siteUrl: ["websiteUrl", "siteBaseUrl"],
  apiBase: ["publicApiBase"], publicApiBaseUrl: ["publicApiBase"],
  mirror_site_base_url: ["siteBaseUrl"],
  mirror_public_api_base: ["publicApiBase"],
};

/** Validate a partial client-urls payload. Unknown fields refuse the
 *  whole save (a typo must not look like a successful edit). */
export function validateClientUrls(input: unknown): Partial<Record<ClientUrlField, string>> {
  if (!input || typeof input !== "object" || Array.isArray(input))
    invalid("clientUrls object is required, e.g. {websiteUrl: \"https://shop.example.com\"}.");
  const raw = ((input as any).clientUrls && typeof (input as any).clientUrls === "object")
    ? (input as any).clientUrls : input;
  const unknown = Object.keys(raw).filter((k) =>
    !FIELD_SET.has(k as ClientUrlField) && !(k in CLIENT_URL_ALIASES) && k !== "confirmOverwrite");
  if (unknown.length)
    invalid(`Unknown client URL field(s): ${unknown.join(", ")}. Fields: ${[...FIELD_SET].join(", ")} (aliases: ${Object.keys(CLIENT_URL_ALIASES).join(", ")}).`);
  const out: Partial<Record<ClientUrlField, string>> = {};
  const put = (field: ClientUrlField, value: string) => {
    if (field in out && out[field] !== value)
      invalid(`Conflicting values for ${field} (canonical field and alias disagree) — send one value.`);
    out[field] = value;
  };
  for (const f of CLIENT_URL_FIELDS)
    if (f.field in raw) put(f.field, validateClientUrl(f.field, raw[f.field]));
  for (const [alias, fields] of Object.entries(CLIENT_URL_ALIASES))
    if (alias in raw)
      for (const field of fields) put(field, validateClientUrl(field, raw[alias]));
  if (!Object.keys(out).length)
    invalid(`Send at least one client URL field: ${[...FIELD_SET].join(", ")} (null or "" clears a field).`);
  return out;
}

export interface ClientUrlsView {
  clientKey: string;
  websiteUrl: string | null; backendBaseUrl: string | null;
  publicApiBase: string | null; siteBaseUrl: string | null;
  /** Frontend-spelling aliases of the resolved values (siteUrl =
   *  website, apiBase = public API) so either side reads one shape. */
  siteUrl: string | null; apiBase: string | null;
  /** Where each value came from: connector | mirror | domain | shop-api | unset. */
  sources: Record<ClientUrlField, string>;
  fields: typeof CLIENT_URL_FIELDS;
  /** Values preset placeholders resolve against (fallbacks applied),
   *  canonical fields + siteUrl/apiBase aliases. */
  resolved: Record<ClientUrlField, string | null> & { siteUrl: string | null; apiBase: string | null };
}

const clean = (v: unknown): string => String(v ?? "").trim().replace(/\/+$/, "");
const originOf = (v: unknown): string => {
  try { return new URL(clean(v)).origin; } catch { return ""; }
};

/** Read the client's URLs from their existing storage. Mirror defaults
 *  are NOT presented as the client's own — only a saved row counts. */
export async function getClientUrls(clientKey: string, knownRow?: any): Promise<ClientUrlsView> {
  const row: any = knownRow ?? await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  if (!row) throw new ClassifiedError(404, "Client not found.", "CLIENT_NOT_FOUND");
  const [routes, mirrorRows] = await Promise.all([
    loadConnectorRoutes(clientKey).catch(() => null),
    db.chatbotSetting.findMany({ where: { clientKey } }).catch(() => []),
  ]);
  const mirror = Object.fromEntries((mirrorRows || [])
    .filter((r: any) => r.key === "mirror_public_api_base" || r.key === "mirror_site_base_url")
    .map((r: any) => [r.key, String(r.value)]));
  const cfg = (row.config && typeof row.config === "object") ? row.config : {};
  const websiteUrl = clean(routes?.websiteUrl) || null;
  const backendBaseUrl = clean(routes?.backendBaseUrl) || null;
  const publicApiBase = "mirror_public_api_base" in mirror ? clean(mirror.mirror_public_api_base) || null : null;
  const siteBaseUrl = "mirror_site_base_url" in mirror ? clean(mirror.mirror_site_base_url) || null : null;
  // Placeholder fallbacks (resolution only, never shown as saved values):
  // website <- site base <- first public allowed domain <- config site url;
  // backend <- shop API base; site base <- website.
  const domains: string[] = (Array.isArray(row.allowedDomains) ? row.allowedDomains : [])
    .map((d: unknown) => String(d || "").trim().toLowerCase())
    .filter((d: string) => d && d !== "localhost" && d !== "127.0.0.1" && d.includes("."));
  const resolved: Record<ClientUrlField, string | null> = {
    websiteUrl: websiteUrl || siteBaseUrl
      || (domains.length ? `https://${domains[0].replace(/^www\./, "")}` : null)
      || originOf(cfg.websiteUrl || cfg.siteUrl || cfg.shopUrl) || null,
    backendBaseUrl: backendBaseUrl || clean(row.shopApiBaseUrl) || null,
    publicApiBase,
    siteBaseUrl: siteBaseUrl || websiteUrl || null,
  };
  return {
    clientKey, websiteUrl, backendBaseUrl, publicApiBase, siteBaseUrl,
    siteUrl: resolved.websiteUrl, apiBase: resolved.publicApiBase,
    sources: {
      websiteUrl: websiteUrl ? "connector" : resolved.websiteUrl ? (siteBaseUrl ? "mirror" : "domain") : "unset",
      backendBaseUrl: backendBaseUrl ? "connector" : resolved.backendBaseUrl ? "shop-api" : "unset",
      publicApiBase: "mirror_public_api_base" in mirror ? "mirror" : "unset",
      siteBaseUrl: "mirror_site_base_url" in mirror ? "mirror" : resolved.siteBaseUrl ? "connector" : "unset",
    },
    fields: CLIENT_URL_FIELDS,
    resolved: { ...resolved, siteUrl: resolved.websiteUrl, apiBase: resolved.publicApiBase },
  };
}

/** Placeholder-resolution values for public-config / preview. */
export async function clientUrlValues(clientKey: string, knownRow?: any): Promise<ClientUrlValues> {
  const v = await getClientUrls(clientKey, knownRow).catch(() => null);
  return v ? v.resolved : {};
}

export interface ClientUrlActor { actorType: string; actorId?: string; ip?: string | null }

/**
 * Partial update: only the sent fields change. Connector routes, preset,
 * page patterns, field mapping and the auth secret are preserved exactly;
 * mirror rows for the other base are untouched. Validation of every
 * field runs before the first write.
 */
export async function updateClientUrls(
  clientKey: string, input: unknown, actor: ClientUrlActor,
): Promise<ClientUrlsView> {
  const values = validateClientUrls(input); // throws before any write
  const confirmOverwrite = !!(input && typeof input === "object" && (input as any).confirmOverwrite === true);
  const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  if (!row) throw new ClassifiedError(404, "Client not found.", "CLIENT_NOT_FOUND");

  if ("websiteUrl" in values || "backendBaseUrl" in values) {
    const existing = await loadConnectorRoutes(clientKey).catch(() => null);
    // Rebuild the full definition from the stored one so nothing else
    // moves; a client with no connector yet gets knowledge-only + URLs.
    await saveConnectorRoutes(clientKey, existing ? {
      preset: existing.preset,
      backendBaseUrl: "backendBaseUrl" in values ? values.backendBaseUrl : existing.backendBaseUrl,
      websiteUrl: "websiteUrl" in values ? values.websiteUrl : existing.websiteUrl,
      routes: existing.routes, pagePatterns: existing.pagePatterns,
      fieldMapping: existing.fieldMapping,
      auth: { headerName: existing.auth.headerName, envName: existing.auth.envName },
      timeoutMs: existing.timeoutMs,
    } : {
      preset: "knowledge-only",
      backendBaseUrl: values.backendBaseUrl || "", websiteUrl: values.websiteUrl || "",
      routes: {}, pagePatterns: [],
    }, { confirmOverwrite });
  }
  for (const field of ["publicApiBase", "siteBaseUrl"] as const) {
    if (!(field in values)) continue;
    const key = MIRROR_KEY[field]!;
    // Explicit row even when cleared ("") so the built-in mirror default
    // does not silently come back for this client.
    await db.chatbotSetting.upsert({
      where: { clientKey_key: { clientKey, key } },
      create: { clientKey, key, value: values[field] || "", source: "client-urls", updatedBy: actor.actorId || actor.actorType },
      update: { value: values[field] || "", source: "client-urls", updatedBy: actor.actorId || actor.actorType },
    });
  }
  if ("publicApiBase" in values || "siteBaseUrl" in values) invalidateMirrorSettings(clientKey);
  void audit({
    clientKey, actorType: actor.actorType as any, actorId: actor.actorId || null,
    action: "client-urls.update", metadata: { fields: Object.keys(values) }, ip: actor.ip || null,
  });
  return getClientUrls(clientKey);
}
