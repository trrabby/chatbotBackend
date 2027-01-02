/**
 * Owner Portal service (locked model 17 Dec 2026): the owner wholly manages
 * client create / features / monthly cap / rate limit / domain / channels /
 * memory / settings and the client secret, in EVERY mode. Licence key is
 * mandatory at create — outsider = new WebCraft issue, insider = parent
 * project key — stored hashed, never shown. WebCraft pushes only
 * status/billing/expiry/policy (license.sync split). Rides the EXISTING
 * client_configs table (features / licenseStatus / validUntil / config JSON,
 * businessType + allowedDomains columns) — no migration.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../../shared/prisma";
import { buildInstallSnippet, installSnippetString } from "../../../shared/install-snippet";
import { config } from "../../../config";
import { SettingsService } from "../Settings/settings.service";
import {
  invalidateClientOverrides,
  sanitiseClientOverrides,
} from "../Settings/client.overrides";
import { ProductIndexService } from "../ProductIndex/productindex.service";
import {
  FEATURE_KEYS,
  LICENSE_STATUSES,
  PLANS,
  featuresForPlan,
  sanitiseFeatures,
} from "./dev.catalog";
import { CURRENT_WIDGET_VERSION, compareVersions } from "./widget.version";
import { developerEnabled, developerUsesPlainPassword } from "./dev.auth";
import { invalidateLicenseCache } from "../License/license.service";
import { commanderOf, hashLicenceKey, licenceKeySourceOf } from "../License/license.sync";
import { hashClientSecret, invalidateAllowedDomains, normaliseDomain } from "../Platform/public.guard";
import { createInvite, createPortalUserWithPreset, isEmail, isUsername, normaliseEmail, normaliseUsername } from "../Portal/portal.auth";
import { platformDefaults, updateSettingsRegistry } from "../Settings/settings.registry";
import { PRESET_LINES_KEY, defaultPresetLines, validatePresetLines } from "../Presets/preset-lines";
import { audit } from "../Platform/platform.audit";
import { startupSecurityWarnings } from "../../../shared/durable-state";
import { classifySettingsClient } from "../Settings/settings.connection";
import {
  connectorSecretMatchesClientSecret, syncGeneratedClientSecret,
} from "../Connector/connector.routes-config";
import { deleteAllMediaForClient } from "../Media/media.service";
import { ImageStorage } from "../ImageSearch/storage";
import {
  FeatureValue,
  MESSAGE_CAP_KEY,
  ParentLicenceSummary,
  bookkeepingOf,
  POLICY_DEFAULTS,
  messageCapOf,
  parentLicenceSummary,
  resolveEffective,
} from "../License/license.effective";

export class DevError extends Error {
  constructor(
    public status: number,
    message: string,
    public code: string = "VALIDATION_ERROR",
  ) {
    super(message);
  }
}
export type ClientMode = "insider" | "outsider" | "admin-only";
export const modeOfCommander = (c: string): ClientMode =>
  c === "embedded" ? "insider" : c === "admin-only" ? "admin-only" : "outsider";
export const commanderOfMode = (m: string): string | null =>
  m === "insider" || m === "embedded" ? "embedded"
  : m === "outsider" || m === "standalone" || m === "webcraft-standalone" ? "webcraft-standalone"
  : m === "admin-only" || m === "legacy" ? "admin-only" : null;
export const generateClientSecret = (): string => `cs_${randomBytes(24).toString("base64url")}`;
const DOMAIN_RE = /^(\*\.)?([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
export const validateDomain = (raw: unknown): string => {
  const d = normaliseDomain(raw);
  if (!d) throw new DevError(400, "Domain is required — the chatbot only answers on this domain.", "DOMAIN_REQUIRED");
  if (d !== "localhost" && !DOMAIN_RE.test(d))
    throw new DevError(400, `Domain "${String(raw)}" is not a valid domain (example: shop.example.com).`, "DOMAIN_INVALID");
  return d;
};
export const generateClientKey = (): string =>
  `ck_${randomBytes(18).toString("base64url")}`;
const isHttpUrl = (v: string): boolean => {
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
};
const cfgOf = (row: any): Record<string, any> =>
  row?.config && typeof row.config === "object" ? row.config : {};
const detectPlan = (features: Record<string, boolean>): string => {
  const on = FEATURE_KEYS.filter((k) => features[k] === true)
    .sort()
    .join(",");
  return (
    PLANS.find((p) => [...p.features].sort().join(",") === on)?.key || "custom"
  );
};

export interface ClientView {
  id: string;
  source: "db" | "env";
  clientKey: string;
  shopName: string;
  shopApiBaseUrl: string;
  licenseStatus: string;
  validUntil: string | null;
  expired: boolean;
  active: boolean;
  plan: string;
  features: Record<string, boolean>;
  settings: Record<string, unknown>;
  notes: string;
  widget: { version: string; seenAt: string; outdated: boolean } | null;
  stats: { sessions: number };
  /** Phase 8 list only: this month's usage vs cap (dashboard cap-risk). */
  usage?: { messagesThisMonth: number; monthlyMessageCap: number | null };
  messagesThisMonth?: number;
  createdAt?: string;
  /** V5.4: what the licence ACTUALLY resolves to right now (store-parity rules) and where it came from. */
  license: {
    managedBy: "webcraft" | "manual" | "env";
    mode: string;
    reason: string | null;
    lastSyncedAt: string | null;
    lastSyncSource: string | null;
    planType: string | null;
    tier: string | null;
    syncError: string | null;
    policy: import("../License/license.effective").LicensePolicy;
  };
  /** Flags WebCraft pushed that the chatbot catalogue does not know (kept as-is, shown read-only). */
  extraFeatures: Record<string, FeatureValue>;
  /** chatbotMonthlyMessages: null = unlimited. */
  monthlyMessageCap: number | null;
  /** V6: WebCraft link, domain allowlist, break-glass pause, licence read-only. */
  webcraftProjectId: string | null;
  /** Owner-model aliases (frontend wizard): clientId = public clientKey. */
  clientId: string;
  name: string;
  businessType: string | null;
  mode: ClientMode;
  domain: string | null;
  monthlyCap: number | null;
  rateLimit: number | null;
  rateLimitPerMin: number | null;
  licenceKeySet: boolean;
  clientSecretSet: boolean;
  /** Backend Routes connector secret present (encrypted, value never shown). */
  connectorSecretSet: boolean;
  /** Connector secret === client secret (one secret everywhere). */
  secretUnified: boolean;
  clientSecretPrefix: string | null;
  clientSecretRevokedAt: string | null;
  ownerEditable: true;
  statusManagedBy: "webcraft" | "owner";
  licenceCommander: "embedded" | "webcraft-standalone" | "admin-only";
  licenceKeySource: "parent-project" | "own-project" | "none" | "legacy-shared";
  /** Parent product licence summary — applicable only for insider (embedded);
   *  outsider/admin-only are explicitly not-applicable. Same contract as the
   *  portal licenceSummary.parentLicence. */
  parentLicence: ParentLicenceSummary;
  allowedDomains: string[];
  breakGlassUntil: string | null;
  licenceReadOnly: boolean;
  /** Settings master: site (WebCraft site SiteSettings) vs standalone. */
  settingsConnection: { master: "site" | "standalone"; masterReason: string; siteBaseUrl: string | null; editableHere: boolean; line: string; howToEnable: string | null };
}
export const viewOf = (row: any, sessions = 0): ClientView => {
  const cfg = cfgOf(row);
  const stored = (row.features ?? {}) as Record<string, unknown>;
  const features = Object.fromEntries(
    FEATURE_KEYS.map((k) => [k, stored[k] === true]),
  ) as Record<string, boolean>;
  const w =
    cfg.widget && typeof cfg.widget.version === "string" ? cfg.widget : null;
  const eff = resolveEffective(row);
  const extraFeatures = Object.fromEntries(
    Object.entries(stored).filter(
      ([k]) => !FEATURE_KEYS.includes(k) && k !== MESSAGE_CAP_KEY && !["showLicenseNoticeOnFrontend","isUnlicensedFeaturesHidden","licenseNoticeTitle","licenseNoticeMessage","pricingBasis","customDomainEnabled","lockBehaviour","gracePeriodDays","renewalUrl","supportContactOverride","allowDataExportWhenLocked","showPoweredByBranding","maintenanceMode","maintenanceMessage","noticeLanguage","provisional","provisionalValidUntil"].includes(k),
    ),
  ) as Record<string, FeatureValue>;
  const validUntil = row.validUntil
    ? new Date(row.validUntil).toISOString()
    : null;
  return {
    id: String(row.id),
    source: "db",
    clientKey: String(row.clientKey),
    shopName: row.shopName || "",
    shopApiBaseUrl: row.shopApiBaseUrl || "",
    licenseStatus: String(row.licenseStatus || "TRIAL").toUpperCase(),
    validUntil,
    expired: !!(validUntil && new Date(validUntil).getTime() < Date.now()),
    active: cfg.active !== false,
    plan: detectPlan(features),
    features,
    settings: sanitiseClientOverrides(cfg.settings),
    notes: String(cfg.notes || ""),
    widget: w
      ? {
          version: w.version,
          seenAt: String(w.seenAt || ""),
          outdated: compareVersions(w.version, CURRENT_WIDGET_VERSION) < 0,
        }
      : null,
    stats: { sessions },
    createdAt: row.createdAt
      ? new Date(row.createdAt).toISOString()
      : undefined,
    license: {
      managedBy: eff.managedBy as any,
      mode: eff.mode,
      reason: eff.reason,
      lastSyncedAt: eff.lastSyncedAt,
      lastSyncSource: eff.lastSyncSource,
      planType: eff.planType,
      tier: eff.tier,
      syncError: eff.syncError, policy: eff.policy,
    },
    extraFeatures,
    monthlyMessageCap:
      stored[MESSAGE_CAP_KEY] === undefined || stored[MESSAGE_CAP_KEY] === null
        ? null
        : messageCapOf({ ...eff, mode: "LICENSED", features: stored as any }),
    webcraftProjectId: (row as any).webcraftProjectId || null,
    clientId: String(row.clientKey),
    name: row.shopName || "",
    businessType: (row as any).businessType || cfg.businessType || null,
    mode: modeOfCommander(commanderOf(row)),
    domain: (Array.isArray((row as any).allowedDomains) && (row as any).allowedDomains[0]) || cfg.domain || null,
    monthlyCap: stored[MESSAGE_CAP_KEY] === undefined || stored[MESSAGE_CAP_KEY] === null ? null
      : messageCapOf({ ...eff, mode: "LICENSED", features: stored as any }),
    rateLimit: Number(cfg.rateLimitPerMin) > 0 ? Math.floor(Number(cfg.rateLimitPerMin)) : null,
    rateLimitPerMin: Number(cfg.rateLimitPerMin) > 0 ? Math.floor(Number(cfg.rateLimitPerMin)) : null,
    licenceKeySet: !!bookkeepingOf(row).webcraftKeyHash,
    clientSecretSet: !!cfg.clientSecret?.hash && !cfg.clientSecret?.revokedAt,
    // One secret everywhere: connector (Backend Routes) secret state +
    // whether it is the same value as the client secret (never the value).
    connectorSecretSet: !!cfg.connectorRoutes?.auth?.secretEncrypted,
    secretUnified: connectorSecretMatchesClientSecret(cfg.connectorRoutes, cfg.clientSecret?.hash)
      && !cfg.clientSecret?.revokedAt,
    clientSecretPrefix: cfg.clientSecret?.prefix || null,
    clientSecretRevokedAt: cfg.clientSecret?.revokedAt || null,
    ownerEditable: true,
    statusManagedBy: commanderOf(row) === "admin-only" ? "owner" : "webcraft",
    licenceCommander: commanderOf(row),
    licenceKeySource: licenceKeySourceOf(row),
    parentLicence: parentLicenceSummary(row, commanderOf(row), eff),
    allowedDomains: Array.isArray((row as any).allowedDomains) ? (row as any).allowedDomains : [],
    breakGlassUntil: (row as any).breakGlassUntil ? new Date((row as any).breakGlassUntil).toISOString() : null,
    licenceReadOnly: false, // owner edits features/cap/rate/domain in all modes; only status is WebCraft-pushed
    settingsConnection: (() => { const c = classifySettingsClient(row, String(row.clientKey));
      return { master: c.master, masterReason: c.reason, siteBaseUrl: c.siteBaseUrl, editableHere: c.master === "standalone",
        line: c.master === "site" ? "Not logged in to site — read-only here; site Settings → Chatbot is the master." : "Standalone — settings here are the master.",
        howToEnable: c.master === "site" ? "Open chatbot settings from the site dashboard (Settings → Chatbot) while logged in to the site as ADMIN/SUPER_ADMIN." : null }; })(),
  };
};
const envClientView = (sessions: number): ClientView | null => {
  if (!config.clientKey) return null;
  const open = (process.env.LICENSE_MODE || "open").toLowerCase() !== "enforce";
  const list = (process.env.LICENSE_FEATURES || "")
    .split(",")
    .map((s) => s.trim());
  const features = Object.fromEntries(
    FEATURE_KEYS.map((k) => [k, open || list.includes(k)]),
  ) as Record<string, boolean>;
  return {
    id: "env",
    source: "env",
    clientKey: config.clientKey,
    shopName: "Legacy single-shop client (from .env)",
    shopApiBaseUrl: process.env.SHOP_API_BASE_URL || "",
    licenseStatus: (process.env.LICENSE_STATUS || "ACTIVE").toUpperCase(),
    validUntil: process.env.LICENSE_VALID_UNTIL || null,
    expired: false,
    active: true,
    plan: detectPlan(features),
    features,
    settings: {},
    notes: open
      ? "Legacy .env client, LICENSE_MODE=open — every feature is on. Platform clients are gated by their own licence record."
      : "Legacy licence from LICENSE_* in .env (deprecated single-shop fallback).",
    widget: null,
    stats: { sessions },
    license: {
      managedBy: "env",
      mode: open ? "OPEN" : "LICENSED",
      reason: null,
      lastSyncedAt: null,
      lastSyncSource: null,
      planType: null,
      tier: null,
      syncError: null,
      policy: { ...POLICY_DEFAULTS },
    },
    extraFeatures: {},
    monthlyMessageCap: null,
    webcraftProjectId: null,
    clientId: config.clientKey, name: "Legacy single-shop client (from .env)", businessType: null,
    mode: "admin-only", domain: null, monthlyCap: null, rateLimit: null, rateLimitPerMin: null,
    licenceKeySet: false, clientSecretSet: false, connectorSecretSet: false, secretUnified: false, clientSecretPrefix: null, clientSecretRevokedAt: null,
    ownerEditable: true, statusManagedBy: "owner",
    licenceCommander: "admin-only",
    licenceKeySource: "none",
    parentLicence: parentLicenceSummary(null, "admin-only"),
    allowedDomains: [],
    breakGlassUntil: null,
    licenceReadOnly: false,
    settingsConnection: (() => { const c = classifySettingsClient(null, config.clientKey);
      return { master: c.master, masterReason: c.reason, siteBaseUrl: c.siteBaseUrl, editableHere: c.master === "standalone",
        line: c.master === "site" ? "Not logged in to site — read-only here; site Settings → Chatbot is the master." : "Standalone — settings here are the master.",
        howToEnable: c.master === "site" ? "Open chatbot settings from the site dashboard (Settings → Chatbot) while logged in to the site as ADMIN/SUPER_ADMIN." : null }; })(),
  };
};

const validateInput = (b: any, creating: boolean) => {
  const out: Record<string, any> = {};
  const nameRaw = b.name !== undefined ? b.name : b.shopName;
  if (creating || nameRaw !== undefined) {
    const n = String(nameRaw ?? "").trim();
    if (!n) throw new DevError(400, "Client name is required.", "NAME_REQUIRED");
    if (n.length < 2 || n.length > 120)
      throw new DevError(400, "Client name must be 2–120 characters.", "NAME_INVALID");
    out.shopName = n;
  }
  if (b.businessType !== undefined) {
    const bt = String(b.businessType || "").trim().slice(0, 60);
    out.businessType = bt || null;
  }
  if (b.shopApiBaseUrl !== undefined) {
    const u = String(b.shopApiBaseUrl || "").trim().replace(/\/+$/, "");
    if (u && !isHttpUrl(u))
      throw new DevError(400, "Shop API URL must start with http:// or https://", "SHOP_API_URL_INVALID");
    out.shopApiBaseUrl = u || null;
  }
  const statusRaw = b.licenseStatus !== undefined ? b.licenseStatus : b.status;
  if (statusRaw !== undefined) {
    const st = String(statusRaw).toUpperCase();
    if (!(LICENSE_STATUSES as readonly string[]).includes(st))
      throw new DevError(400, `Licence status must be one of ${LICENSE_STATUSES.join(", ")}.`, "STATUS_INVALID");
    out.licenseStatus = st;
  }
  if (b.validUntil !== undefined) {
    if (b.validUntil === null || b.validUntil === "") out.validUntil = null;
    else {
      const d = new Date(b.validUntil);
      if (Number.isNaN(d.getTime())) throw new DevError(400, "Valid-until is not a valid date.", "VALID_UNTIL_INVALID");
      out.validUntil = d;
    }
  }
  // A plan sets every catalogue feature at once; `features` is a PATCH of only
  // the keys sent (a partial edit must never switch the others off).
  if (b.plan !== undefined) {
    if (!PLANS.some((pl) => pl.key === b.plan)) throw new DevError(400, "Unknown plan.", "PLAN_UNKNOWN");
    out.planFeatures = featuresForPlan(String(b.plan));
  }
  if (b.features !== undefined) {
    if (!b.features || typeof b.features !== "object" || Array.isArray(b.features))
      throw new DevError(400, "features must be an object of feature keys to true/false.", "FEATURES_INVALID");
    const unknown = Object.keys(b.features).filter((k) => !FEATURE_KEYS.includes(k));
    if (unknown.length)
      throw new DevError(400, `Unknown feature key(s): ${unknown.join(", ")}. Known: ${FEATURE_KEYS.join(", ")}.`, "UNKNOWN_FEATURE");
    out.featurePatch = sanitiseFeatures(b.features);
  }
  const capRaw = b.monthlyCap !== undefined ? b.monthlyCap : b.monthlyMessageCap;
  if (capRaw !== undefined) {
    if (capRaw === null || capRaw === "") out.cap = null;
    else {
      const n = Number(capRaw);
      if (!Number.isFinite(n) || n < 0 || n > 1e9)
        throw new DevError(400, "Monthly cap must be a number from 0 up (null = unlimited).", "MONTHLY_CAP_INVALID");
      out.cap = Math.floor(n);
    }
  }
  const rateRaw = b.rateLimit !== undefined ? b.rateLimit : b.rateLimitPerMin;
  if (rateRaw !== undefined) {
    if (rateRaw === null || rateRaw === "") out.rateLimitPerMin = null;
    else {
      const n = Number(rateRaw);
      if (!Number.isFinite(n) || n < 1 || n > 100000)
        throw new DevError(400, "Rate limit must be 1–100000 requests per minute (null = server default).", "RATE_LIMIT_INVALID");
      out.rateLimitPerMin = Math.floor(n);
    }
  }
  if (b.domain !== undefined) out.domain = b.domain === null || b.domain === "" ? null : validateDomain(b.domain);
  if (b.allowedDomains !== undefined) {
    if (!Array.isArray(b.allowedDomains))
      throw new DevError(400, "allowedDomains must be an array of domains.", "DOMAIN_INVALID");
    out.allowedDomains = [...new Set(b.allowedDomains.map((d: unknown) => validateDomain(d)))];
  }
  return out;
};

const licenceKeyOf = (b: any): string =>
  String(b.licenceKey || b.licenseKey || b.webcraftLicenceKey || b.parentLicenceKey || "").trim();

export const DevService = {
  /** Phase 8: server-side pagination + search/filter for the owner client
   *  list (500+ clients). Canonical frontend params page/pageSize/q/
   *  status/mode and legacy aliases limit/search are both accepted by the
   *  controller (canonical wins when both are sent). Session counts are
   *  grouped ONLY for the page's clientKeys. Default page 1 / limit 100,
   *  max limit 500. The legacy env client is counted in total and shown
   *  on page 1 when it matches the filters.
   *  counts = KPI counts over the FILTERED set (dashboard fetches
   *  unfiltered, so its KPIs are global): {total, returned, active
   *  (ACTIVE|TRIAL), insider, outsider, legacy, capRisk (>=80% of cap
   *  used this month), missingDomain}. Computed from a lightweight
   *  select of the filtered rows; the page payload stays paginated. */
  async listClientsPage(q: { page?: number; limit?: number; search?: string; status?: string; mode?: string; businessType?: string } = {}):
    Promise<{ items: ClientView[]; page: number; limit: number; total: number; totalPages: number; hasMore: boolean;
      counts: { total: number; returned: number; active: number; insider: number; outsider: number; legacy: number; capRisk: number; missingDomain: number } }> {
    const limit = Math.min(500, Math.max(1, Math.floor(q.limit || 100)));
    const page = Math.max(1, Math.floor(q.page || 1));
    const search = String(q.search || "").trim().slice(0, 100);
    const status = String(q.status || "").trim().toUpperCase();
    const where: Record<string, unknown> = {};
    if (search) {
      const or: Record<string, unknown>[] = ["shopName", "clientKey", "businessType", "shopApiBaseUrl"]
        .map((f) => ({ [f]: { contains: search, mode: "insensitive" } }));
      // Domain substring: allowedDomains is JSONB — parameterised ILIKE on
      // its text form (never config: that holds secret hashes). Mocked /
      // non-Postgres delegates fall back to exact array_contains.
      let domainKeys: string[] | null = null;
      try {
        const raw = (prisma as any).$queryRawUnsafe;
        // DATABASE_URL guard: mocked unit suites replace delegates but the
        // raw client would still try a real connection; production always
        // has DATABASE_URL set (dotenv), so live behaviour is unchanged.
        if (process.env.DATABASE_URL && typeof raw === "function") {
          const pat = "%" + search.replace(/[!%_]/g, (c) => "!" + c) + "%";
          const found = await raw.call(prisma,
            'SELECT "clientKey" FROM "client_configs" WHERE "allowedDomains"::text ILIKE $1 ESCAPE \'!\' LIMIT 1000', pat);
          if (Array.isArray(found)) domainKeys = found.map((r: any) => String(r.clientKey)).filter(Boolean);
        }
      } catch { domainKeys = null; }
      if (domainKeys?.length) or.push({ clientKey: { in: domainKeys } });
      else if (!domainKeys) or.push({ allowedDomains: { array_contains: search.toLowerCase() } });
      // Owner/portal email (and username) search -> that client's key.
      try {
        const pu = (prisma as any).portalUser;
        if (process.env.DATABASE_URL && pu?.findMany) {
          const users = await pu.findMany({
            where: { OR: [{ email: { contains: search, mode: "insensitive" } },
              { username: { contains: search, mode: "insensitive" } }] },
            select: { clientKey: true }, take: 1000,
          }).catch(() => []);
          const keys = [...new Set((users || []).map((u: any) => String(u.clientKey)).filter(Boolean))];
          if (keys.length) or.push({ clientKey: { in: keys } });
        }
      } catch { /* email search is best-effort */ }
      where.OR = or;
    }
    if (status && status !== "ALL") where.licenseStatus = status;
    if (q.businessType) where.businessType = String(q.businessType);
    const mode = String(q.mode || "").trim().toLowerCase();
    const commander = mode && mode !== "all" ? (commanderOfMode(mode) || "") : "";
    if (commander) where.licenceCommander = commander;
    const envMatches = !!config.clientKey
      && (!search || config.clientKey.toLowerCase().includes(search.toLowerCase()) || "legacy single-shop client (from .env)".includes(search.toLowerCase()))
      && (!status || status === "ALL" || (process.env.LICENSE_STATUS || "ACTIVE").toUpperCase() === status)
      && (!commander || commander === "admin-only") && !q.businessType;
    const take = page === 1 && envMatches ? Math.max(0, limit - 1) : limit;
    // Env client occupies one slot on page 1, so later pages shift by one
    // (otherwise the DB row at index limit-1 would never be shown).
    const skip = Math.max(0, (page - 1) * limit - (envMatches && page > 1 ? 1 : 0));
    const [rows, dbTotal, light] = await Promise.all([
      prisma.clientConfig.findMany({
        where: where as any, orderBy: { createdAt: "desc" },
        skip, take,
      }).catch(() => [] as any[]),
      (prisma.clientConfig as any).count({ where }).catch(() => null),
      prisma.clientConfig.findMany({
        where: where as any,
        select: { clientKey: true, licenseStatus: true, licenceCommander: true, allowedDomains: true, config: true, features: true },
      } as any).catch(() => null),
    ]);
    const keys = [...rows.map((r: any) => String(r.clientKey)), ...(envMatches && page === 1 ? [config.clientKey] : [])];
    const sessionCounts = new Map<string, number>();
    if (keys.length) {
      try {
        for (const g of await prisma.chatSession.groupBy({
          by: ["clientKey"], where: { clientKey: { in: keys } }, _count: { _all: true },
        })) sessionCounts.set(g.clientKey, (g as any)._count._all);
      } catch { /* no stats */ }
    }
    // This month's usage (rollup channel=all) for cap-risk + page usage.
    const lightRows: any[] = Array.isArray(light) ? light : rows;
    const capOfRow = (r: any): number | null => {
      const v = (r?.features || {})[MESSAGE_CAP_KEY];
      const n = Number(v);
      return v === null || v === undefined || !Number.isFinite(n) || n <= 0 ? null : n;
    };
    const cappedKeys = lightRows.filter((r) => capOfRow(r) !== null).map((r) => String(r.clientKey));
    const usageKeys = [...new Set([...keys, ...cappedKeys])];
    const usedByKey = new Map<string, number>();
    if (usageKeys.length && process.env.DATABASE_URL) {
      try {
        const now = new Date();
        const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
        const groups = await (prisma as any).usageMonthly.groupBy({
          by: ["clientKey"], where: { clientKey: { in: usageKeys }, month, channel: "all" },
          _sum: { messages: true },
        });
        for (const g of groups || []) usedByKey.set(String(g.clientKey), Number(g._sum?.messages) || 0);
      } catch { /* usage rollup unavailable: capRisk stays 0, never guessed */ }
    }
    const items = rows.map((r: any) => {
      const v = viewOf(r, sessionCounts.get(r.clientKey) || 0);
      const used = usedByKey.get(String(r.clientKey)) || 0;
      v.usage = { messagesThisMonth: used, monthlyMessageCap: v.monthlyCap };
      v.messagesThisMonth = used;
      return v;
    });
    if (envMatches && page === 1 && !items.some((i) => i.clientKey === config.clientKey)) {
      const env = envClientView(sessionCounts.get(config.clientKey) || 0);
      if (env) {
        const used = usedByKey.get(config.clientKey) || 0;
        env.usage = { messagesThisMonth: used, monthlyMessageCap: null };
        env.messagesThisMonth = used;
        items.unshift(env);
      }
    }
    const total = (typeof dbTotal === "number" ? dbTotal : lightRows.length) + (envMatches ? 1 : 0);
    const counts = { total, returned: items.length, active: 0, insider: 0, outsider: 0, legacy: 0, capRisk: 0, missingDomain: 0 };
    for (const r of lightRows) {
      const st = String(r.licenseStatus || "").toUpperCase();
      if (st === "ACTIVE" || st === "TRIAL") counts.active++;
      const cmd = commanderOf(r);
      if (cmd === "embedded") counts.insider++;
      else if (cmd === "admin-only") counts.legacy++;
      else counts.outsider++;
      const domains = Array.isArray(r.allowedDomains) ? r.allowedDomains.filter(Boolean) : [];
      if (!domains.length && !cfgOf(r).domain) counts.missingDomain++;
      const cap = capOfRow(r);
      if (cap !== null && (usedByKey.get(String(r.clientKey)) || 0) >= cap * 0.8) counts.capRisk++;
    }
    if (envMatches) {
      const st = (process.env.LICENSE_STATUS || "ACTIVE").toUpperCase();
      if (st === "ACTIVE" || st === "TRIAL") counts.active++;
      counts.legacy++; counts.missingDomain++;
    }
    return { items, page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)), hasMore: page * limit < total, counts };
  },
  async listClients(): Promise<ClientView[]> {
    return (await this.listClientsPage({ page: 1, limit: 500 })).items;
  },
  /**
   * Owner wizard create (locked): {name, businessType?, mode insider|outsider,
   * licenceKey, domain, features, monthlyCap, rateLimit, ownerEmail?}.
   * Domain + licence key mandatory; key hashed, never shown. Submission
   * issues public clientID + client secret (shown once) + install snippet
   * (controller) + portal invite (when ownerEmail given). Legacy
   * {shopName, plan, licenseSource} creates keep working for old tooling.
   */
  async createClient(b: any): Promise<ClientView & { clientSecret: string; invite: any }> {
    const wizard = b.mode !== undefined || b.name !== undefined || b.domain !== undefined;
    const v = validateInput(b, true);
    let commander: string;
    if (b.mode !== undefined) {
      const c = commanderOfMode(String(b.mode).toLowerCase());
      if (!c || c === "admin-only")
        throw new DevError(400, 'mode must be "insider" (parent project licence key) or "outsider" (new WebCraft licence key).', "MODE_INVALID");
      commander = c;
    } else if (["embedded", "webcraft-standalone", "admin-only"].includes(String(b.licenceCommander || ""))) {
      commander = String(b.licenceCommander);
    } else {
      commander = String(b.licenseSource || "manual") === "webcraft" ? "webcraft-standalone" : "admin-only";
    }
    const bindKey = licenceKeyOf(b);
    if (wizard || commander !== "admin-only") {
      if (!bindKey)
        throw new DevError(400, commander === "embedded"
          ? "Licence key is required: insider clients use the parent product project's licence key."
          : "Licence key is required: outsider clients use the new licence key issued in WebCraft.", "LICENCE_KEY_REQUIRED");
      if (bindKey.length < 8)
        throw new DevError(400, "Licence key looks too short — paste the full key issued in WebCraft.", "LICENCE_KEY_INVALID");
    }
    let domain: string | null = null;
    let allowedDomains: string[] = v.allowedDomains || [];
    if (wizard) {
      if (!v.domain && !allowedDomains.length)
        throw new DevError(400, "Domain is required — the chatbot only answers on the client's domain.", "DOMAIN_REQUIRED");
      domain = (v.domain as string) || allowedDomains[0];
      if (!allowedDomains.includes(domain)) allowedDomains = [domain, ...allowedDomains];
    } else if (v.domain) {
      domain = v.domain as string;
      if (!allowedDomains.includes(domain)) allowedDomains = [domain, ...allowedDomains];
    }
    const ownerEmail = b.ownerEmail ? normaliseEmail(b.ownerEmail) : "";
    if (ownerEmail && !isEmail(ownerEmail))
      throw new DevError(400, "ownerEmail is not a valid email address.", "OWNER_EMAIL_INVALID");
    const ownerUsername = b.ownerUsername ? normaliseUsername(b.ownerUsername) : "";
    if (ownerUsername && !isUsername(ownerUsername))
      throw new DevError(400, "ownerUsername must be 3–40 chars: lowercase letters, digits, . _ -.", "PORTAL_USERNAME_INVALID");
    const ownerPreset = b.ownerDefaultPassword ?? b.ownerPassword ?? b.defaultPassword;
    // Orbit/preset round: optional preset lines in the wizard payload —
    // validated BEFORE the client row exists; omitted = businessType defaults.
    const wizardPresets = b.presetLines !== undefined ? validatePresetLines(b.presetLines) : null;
    // Platform registry defaults fill wizard blanks (cap/rate/features).
    const defaults = await platformDefaults().catch(() => ({ monthlyCap: null, rateLimit: null, features: null }));
    if (v.cap === undefined && defaults.monthlyCap !== null) v.cap = defaults.monthlyCap;
    if (v.rateLimitPerMin === undefined && defaults.rateLimit !== null) v.rateLimitPerMin = defaults.rateLimit;
    const features: Record<string, FeatureValue> = {
      ...(v.planFeatures ?? (b.features !== undefined ? {} : defaults.features ?? featuresForPlan("starter"))),
      ...(v.featurePatch || {}),
    };
    if (v.cap !== undefined) { if (v.cap === null) delete features[MESSAGE_CAP_KEY]; else features[MESSAGE_CAP_KEY] = v.cap; }
    const clientSecret = generateClientSecret();
    const now = new Date().toISOString();
    const row = await (prisma.clientConfig as any).create({
      data: {
        clientKey: generateClientKey(),
        shopName: v.shopName,
        shopApiBaseUrl: v.shopApiBaseUrl ?? null,
        businessType: v.businessType ?? null,
        features,
        // Owner-created with an issued licence key: live at once; WebCraft
        // push then only moves status/billing (suspend locks, active unlocks).
        licenseStatus: v.licenseStatus || (wizard ? "ACTIVE" : "TRIAL"),
        validUntil: v.validUntil ?? null,
        licenceCommander: commander,
        allowedDomains,
        config: {
          active: true,
          ownerManaged: true,
          domain,
          businessType: v.businessType ?? null,
          rateLimitPerMin: v.rateLimitPerMin ?? null,
          notes: String(b.notes || "").slice(0, 1000),
          createdBy: "owner",
          clientSecret: { hash: hashClientSecret(clientSecret), prefix: clientSecret.slice(0, 11), createdAt: now, revokedAt: null },
          license: { managedBy: commander === "admin-only" ? "manual" : "owner",
            licenceKeySource: commander === "admin-only" ? "none" : commander === "embedded" ? "parent-project" : "own-project",
            ...(bindKey && commander !== "admin-only" ? { webcraftKeyHash: hashLicenceKey(bindKey) } : {}) },
        },
      },
    });
    invalidateLicenseCache(row.clientKey); invalidateAllowedDomains(row.clientKey);
    // One secret everywhere: the generated client secret is auto-set as
    // the Backend Routes connector secret (encrypted) right now — the
    // owner pastes the shown-once value only into the project settings
    // (School/Shop Settings → Chatbot client secret).
    const secretSync = await syncGeneratedClientSecret(String(row.clientKey), clientSecret, {
      businessType: v.businessType, backendBaseUrl: v.shopApiBaseUrl || undefined,
      websiteUrl: domain && !domain.startsWith("*.") && domain !== "localhost" ? `https://${domain}` : undefined,
    }).catch(() => ({ connectorSecretSet: false, preset: null }));
    if (wizardPresets)
      await updateSettingsRegistry("client", String(row.clientKey),
        { [PRESET_LINES_KEY]: wizardPresets }, { actorType: "owner", actorId: "owner" }).catch(() => undefined);
    let invite: any = null;
    let portalUser: any = null;
    if ((ownerEmail || ownerUsername) && ownerPreset) {
      const created = await createPortalUserWithPreset(String(row.clientKey), {
        email: ownerEmail || undefined, username: ownerUsername || undefined,
        name: b.ownerName ? String(b.ownerName) : undefined, role: "owner",
        defaultPassword: String(ownerPreset), invite: b.ownerInvite === true,
      }, { actorType: "owner", actorId: "owner" });
      portalUser = created.user;
      if (created.inviteToken) invite = { email: created.user.email, status: created.user.status, alreadyActive: false,
        inviteToken: created.inviteToken, invitePath: created.invitePath, inviteExpiresAt: created.inviteExpiresAt };
    } else if (ownerEmail) {
      const inv = await createInvite(String(row.clientKey), ownerEmail, "owner", b.ownerName ? String(b.ownerName) : undefined);
      invite = { email: inv.user.email, status: inv.user.status, alreadyActive: inv.alreadyActive,
        inviteToken: inv.inviteToken, invitePath: inv.inviteToken ? `/portal?invite=${inv.inviteToken}` : null,
        inviteExpiresAt: (inv as any).inviteExpiresAt || null };
    }
    void audit({ clientKey: String(row.clientKey), actorType: "owner", action: "client.create", entity: "ClientConfig",
      entityId: String(row.id), metadata: { mode: modeOfCommander(commander), domain, businessType: v.businessType ?? null,
        monthlyCap: v.cap ?? null, rateLimitPerMin: v.rateLimitPerMin ?? null, ownerInvited: !!invite?.inviteToken } });
    return { ...viewOf(row), clientSecret, invite, portalUser,
      connectorSecretSet: secretSync.connectorSecretSet, secretUnified: secretSync.connectorSecretSet,
      secretHeader: "x-chatbot-client-secret",
      presetLines: wizardPresets ?? defaultPresetLines(v.businessType) } as any;
  },
  /**
   * Owner PATCH: features / cap / rate / domain / name / businessType are
   * ALWAYS owner-editable, every mode. Only status/validUntil belong to
   * WebCraft for insider/outsider (push); admin-only status is owner's.
   */
  async updateClient(id: string, b: any): Promise<ClientView> {
    const row = await prisma.clientConfig.findUnique({ where: { id } });
    if (!row) throw new DevError(404, "Client not found.", "CLIENT_NOT_FOUND");
    const v = validateInput(b, false);
    const cfg = cfgOf(row);
    const bk = bookkeepingOf(row);
    const commander = commanderOf(row);
    if (commander !== "admin-only" && (v.licenseStatus !== undefined || v.validUntil !== undefined) && b.mode === undefined && b.licenceCommander === undefined)
      throw new DevError(403,
        `Status and expiry are pushed by WebCraft for ${commander === "embedded" ? "insider (parent project)" : "outsider"} clients — change them in WebCraft. Features, cap, rate and domain are edited here. Emergency stop: break-glass pause (max 24h, audited).`,
        "STATUS_MANAGED_BY_WEBCRAFT");
    const data: Record<string, any> = {};
    if (v.shopName !== undefined) data.shopName = v.shopName;
    if (v.shopApiBaseUrl !== undefined) data.shopApiBaseUrl = v.shopApiBaseUrl;
    if (v.businessType !== undefined) data.businessType = v.businessType;
    if (v.licenseStatus !== undefined) data.licenseStatus = v.licenseStatus;
    if (v.validUntil !== undefined) data.validUntil = v.validUntil;
    if (v.planFeatures !== undefined || v.featurePatch !== undefined || v.cap !== undefined) {
      const merged: Record<string, any> = { ...((row.features ?? {}) as Record<string, any>), ...(v.planFeatures || {}), ...(v.featurePatch || {}) };
      if (v.cap !== undefined) { if (v.cap === null) delete merged[MESSAGE_CAP_KEY]; else merged[MESSAGE_CAP_KEY] = v.cap; }
      data.features = merged;
    }
    let allowedDomains: string[] | undefined = v.allowedDomains;
    if (v.domain !== undefined) {
      if (v.domain === null && cfg.ownerManaged)
        throw new DevError(400, "Domain is required — a client must keep at least one approved domain.", "DOMAIN_REQUIRED");
      const rest: string[] = (Array.isArray((row as any).allowedDomains) ? (row as any).allowedDomains : []).filter((d: string) => d !== cfg.domain);
      allowedDomains = v.domain ? [v.domain as string, ...rest.filter((d: string) => d !== v.domain)] : rest;
    }
    if (allowedDomains !== undefined) {
      if (!allowedDomains.length && cfg.ownerManaged)
        throw new DevError(400, "Domain is required — a client must keep at least one approved domain.", "DOMAIN_REQUIRED");
      data.allowedDomains = allowedDomains;
    }
    if (b.settingsMaster !== undefined && !["site", "standalone", ""].includes(String(b.settingsMaster).toLowerCase()))
      throw new DevError(400, 'settingsMaster must be "site", "standalone" or "" (auto).', "SETTINGS_MASTER_INVALID");
    const nextCfg: Record<string, any> = { ...cfg, ownerManaged: true };
    if (v.domain !== undefined) nextCfg.domain = v.domain;
    else if (allowedDomains !== undefined) nextCfg.domain = allowedDomains[0] || null;
    if (v.rateLimitPerMin !== undefined) nextCfg.rateLimitPerMin = v.rateLimitPerMin;
    if (v.businessType !== undefined) nextCfg.businessType = v.businessType;
    if (b.active !== undefined) nextCfg.active = b.active !== false;
    if (b.notes !== undefined) nextCfg.notes = String(b.notes).slice(0, 1000);
    if (b.settingsMaster !== undefined) nextCfg.settingsMaster = String(b.settingsMaster).toLowerCase() || undefined;
    const modeRaw = b.mode !== undefined ? String(b.mode).toLowerCase() : undefined;
    const commanderRaw = modeRaw !== undefined ? commanderOfMode(modeRaw)
      : b.licenceCommander !== undefined ? String(b.licenceCommander) : undefined;
    if (commanderRaw !== undefined) {
      if (!commanderRaw || !["embedded", "webcraft-standalone", "admin-only"].includes(commanderRaw))
        throw new DevError(400, 'mode must be "insider", "outsider" or "admin-only".', "MODE_INVALID");
      const bindKey = licenceKeyOf(b);
      if (commanderRaw !== "admin-only" && !bindKey && !bk.webcraftKeyHash)
        throw new DevError(400, commanderRaw === "embedded"
          ? "Licence key is required: insider clients use the parent product project's licence key."
          : "Licence key is required: outsider clients use the new licence key issued in WebCraft.", "LICENCE_KEY_REQUIRED");
      if (bindKey && bindKey.length < 8)
        throw new DevError(400, "Licence key looks too short — paste the full key issued in WebCraft.", "LICENCE_KEY_INVALID");
      data.licenceCommander = commanderRaw;
      const lic: Record<string, any> = { ...bk, managedBy: commanderRaw === "admin-only" ? "manual" : bk.lastSyncedAt ? "webcraft" : "owner",
        licenceKeySource: commanderRaw === "admin-only" ? "none" : commanderRaw === "embedded" ? "parent-project" : "own-project" };
      if (bindKey && commanderRaw !== "admin-only") lic.webcraftKeyHash = hashLicenceKey(bindKey);
      if (commanderRaw === "admin-only") delete lic.webcraftKeyHash;
      // A mode change or a different bound key invalidates the captured parent
      // snapshot — it must not describe the previous parent licence.
      if (commanderRaw !== commander || (bindKey && lic.webcraftKeyHash !== bk.webcraftKeyHash)) {
        delete lic.parentFeatures; delete lic.parentSource;
      }
      nextCfg.license = lic;
      void audit({ clientKey: String(row.clientKey), actorType: "owner", action: "client.mode.change", entity: "ClientConfig",
        entityId: String(row.id), metadata: { from: modeOfCommander(commander), to: modeOfCommander(commanderRaw), licenceKeySource: lic.licenceKeySource } });
    } else if (licenceKeyOf(b)) {
      // Owner rebinds a rotated WebCraft licence key (hashed, never shown).
      if (commander === "admin-only")
        throw new DevError(400, "Admin-only clients have no licence key. Set mode insider/outsider with the key instead.", "LICENCE_KEY_NOT_APPLICABLE");
      const bindKey = licenceKeyOf(b);
      if (bindKey.length < 8) throw new DevError(400, "Licence key looks too short — paste the full key issued in WebCraft.", "LICENCE_KEY_INVALID");
      const rebindHash = hashLicenceKey(bindKey);
      nextCfg.license = { ...bk, webcraftKeyHash: rebindHash,
        licenceKeySource: commander === "embedded" ? "parent-project" : "own-project" };
      if (rebindHash !== bk.webcraftKeyHash) {
        delete nextCfg.license.parentFeatures; delete nextCfg.license.parentSource;
      }
      void audit({ clientKey: String(row.clientKey), actorType: "owner", action: "client.licence_key.rebind", entity: "ClientConfig", entityId: String(row.id) });
    }
    if (b.active === false && commander === "admin-only" && !data.licenseStatus && String(row.licenseStatus).toUpperCase() === "ACTIVE")
      data.licenseStatus = "SUSPENDED";
    if (b.active === true && commander === "admin-only" && String(row.licenseStatus).toUpperCase() === "SUSPENDED" && !data.licenseStatus)
      data.licenseStatus = "ACTIVE";
    data.config = nextCfg;
    const next = await prisma.clientConfig.update({ where: { id }, data });
    invalidateClientOverrides(row.clientKey);
    invalidateLicenseCache(row.clientKey);
    invalidateAllowedDomains(row.clientKey);
    void audit({ clientKey: String(row.clientKey), actorType: "owner", action: "client.update", entity: "ClientConfig",
      entityId: String(row.id), metadata: { fields: Object.keys(b || {}).filter((k) => !/key|secret/i.test(k)) } });
    return viewOf(next);
  },
  /** Regenerate the ONE client secret: shown ONCE (paste into School/Shop
   *  Settings), old stops at once, and the Backend Routes connector
   *  secret is updated to the same new value automatically. */
  async rotateSecret(id: string): Promise<ClientView & { clientSecret: string; secretHeader: string }> {
    const row = await prisma.clientConfig.findUnique({ where: { id } });
    if (!row) throw new DevError(404, "Client not found.", "CLIENT_NOT_FOUND");
    const clientSecret = generateClientSecret();
    const cfg = cfgOf(row);
    const next = await prisma.clientConfig.update({ where: { id }, data: { config: { ...cfg,
      clientSecret: { hash: hashClientSecret(clientSecret), prefix: clientSecret.slice(0, 11), createdAt: new Date().toISOString(), revokedAt: null } } } });
    invalidateAllowedDomains(String(row.clientKey));
    const secretSync = await syncGeneratedClientSecret(String(row.clientKey), clientSecret)
      .catch(() => ({ connectorSecretSet: false, preset: null }));
    void audit({ clientKey: String(row.clientKey), actorType: "owner", action: "client.secret.rotate", entity: "ClientConfig", entityId: String(row.id) });
    return { ...viewOf(next), clientSecret,
      connectorSecretSet: secretSync.connectorSecretSet, secretUnified: secretSync.connectorSecretSet,
      secretHeader: "x-chatbot-client-secret" };
  },
  async revokeSecret(id: string): Promise<ClientView> {
    const row = await prisma.clientConfig.findUnique({ where: { id } });
    if (!row) throw new DevError(404, "Client not found.", "CLIENT_NOT_FOUND");
    const cfg = cfgOf(row);
    const next = await prisma.clientConfig.update({ where: { id }, data: { config: { ...cfg,
      clientSecret: { hash: null, prefix: cfg.clientSecret?.prefix || null, createdAt: cfg.clientSecret?.createdAt || null, revokedAt: new Date().toISOString() } } } });
    invalidateAllowedDomains(String(row.clientKey));
    await syncGeneratedClientSecret(String(row.clientKey), null).catch(() => undefined);
    void audit({ clientKey: String(row.clientKey), actorType: "owner", action: "client.secret.revoke", entity: "ClientConfig", entityId: String(row.id) });
    return viewOf(next);
  },
  async rotateKey(id: string): Promise<ClientView> {
    const row = await prisma.clientConfig.findUnique({ where: { id } });
    if (!row) throw new DevError(404, "Client not found.", "CLIENT_NOT_FOUND");
    const oldKey = String(row.clientKey); // captured BEFORE the update: the old key must stop working at once, not after the 30 s cache
    const next = await prisma.clientConfig.update({
      where: { id },
      data: { clientKey: generateClientKey() },
    });
    invalidateClientOverrides(oldKey);
    invalidateLicenseCache(oldKey);
    void audit({ clientKey: next.clientKey, actorType: "developer", action: "client.key.rotate", entity: "ClientConfig", entityId: String(next.id) });
    return viewOf(next);
  },
  async deleteClient(id: string): Promise<void> {
    const row = await prisma.clientConfig.findUnique({ where: { id } });
    if (!row) throw new DevError(404, "Client not found.", "CLIENT_NOT_FOUND");
    const key = String(row.clientKey);
    // Delete audit (2 Jan 2027): media rows+bytes and image-search
    // logs+origin files are clientKey-scoped with no FK cascade — deleting
    // only the config orphaned them. Clean them first; on any partial
    // failure abort (client NOT deleted) so the owner can fix storage and
    // retry — already-removed files stay removed, the rest are listed.
    const media = await deleteAllMediaForClient(key);
    const imageFailed: { storageKey: string; provider: string; message: string }[] = [];
    let imagesRemoved = 0;
    for (;;) {
      const logs = await (prisma as any).imageSearchLog?.findMany?.({ where: { clientKey: key }, take: 200 }).catch(() => []) ?? [];
      if (!logs?.length) break;
      let progressed = false;
      for (const log of logs) {
        try {
          await ImageStorage.remove(log.storageKey, log.storageProvider || "local");
          await (prisma as any).imageSearchLog.delete({ where: { id: log.id } });
          imagesRemoved++; progressed = true;
        } catch (e: any) {
          if (e?.code === "P2025") { imagesRemoved++; progressed = true; continue; }
          if (!imageFailed.some((f) => f.storageKey === log.storageKey))
            imageFailed.push({ storageKey: log.storageKey, provider: log.storageProvider || "local",
              message: String(e?.message || e).slice(0, 200) });
        }
      }
      if (!progressed) break;
    }
    if (media.failed.length || imageFailed.length) {
      void audit({ clientKey: key, actorType: "developer", action: "client.delete.blocked", entity: "ClientConfig", entityId: String(id),
        metadata: { mediaDeleted: media.deletedCount, mediaFailed: media.failed, imagesRemoved, imageFailed } });
      throw new DevError(409,
        `Client not deleted: ${media.deletedCount} media file(s) and ${imagesRemoved} search image(s) were removed, but ` +
        `${media.failed.length} media file(s) and ${imageFailed.length} search image(s) could not be deleted from storage ` +
        `(${[...media.failed.map((f) => f.message), ...imageFailed.map((f) => f.message)].join("; ").slice(0, 300)}). ` +
        `Fix the storage problem, then delete the client again — files already removed stay removed.`,
        "CLIENT_DELETE_STORAGE_FAILED");
    }
    await prisma.clientConfig.delete({ where: { id } });
    void audit({ clientKey: key, actorType: "developer", action: "client.delete", entity: "ClientConfig", entityId: String(id),
      metadata: { mediaDeleted: media.deletedCount, imagesRemoved } });
    invalidateClientOverrides(key);
    invalidateLicenseCache(key);
  },
  /** Merge per-client setting overrides. A null / "" value clears that override (the client inherits again). */
  async setClientSettings(
    id: string,
    values: Record<string, unknown>,
  ): Promise<ClientView> {
    const row = await prisma.clientConfig.findUnique({ where: { id } });
    if (!row) throw new DevError(404, "Client not found.", "CLIENT_NOT_FOUND");
    const cls = classifySettingsClient(row, String(row.clientKey));
    if (cls.master === "site") {
      void audit({ clientKey: String(row.clientKey), actorType: "developer", action: "settings.save.refused.site-master", metadata: { keys: Object.keys(values || {}), masterReason: cls.reason } });
      throw new DevError(403, "Not logged in to site — read-only here; site Settings → Chatbot is the master. Log in to the site as ADMIN/SUPER_ADMIN and edit there.", "SETTINGS_SITE_MASTER");
    }
    const cfg = cfgOf(row);
    const current = sanitiseClientOverrides(cfg.settings);
    const next: Record<string, unknown> = { ...current };
    for (const [k, v] of Object.entries(values || {})) {
      if (v === null || v === "" || v === undefined) delete next[k];
      else Object.assign(next, sanitiseClientOverrides({ [k]: v }));
    }
    const saved = await prisma.clientConfig.update({
      where: { id },
      data: { config: { ...cfg, settings: next } as Prisma.InputJsonValue },
    });
    invalidateClientOverrides(row.clientKey);
    return viewOf(saved);
  },
  async systemStatus(): Promise<Record<string, unknown>> {
    let version = "unknown";
    try {
      version = JSON.parse(
        fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
      ).version;
    } catch {
      /* ignore */
    }
    let db = false;
    try {
      await prisma.clientConfig.count();
      db = true;
    } catch {
      /* db down */
    }
    const ai = await SettingsService.getAiConfig().catch(() => null);
    const index = await ProductIndexService.getStatus(config.clientKey).catch(
      () => null,
    );
    return {
      version,
      node: process.version,
      uptimeSeconds: Math.round(process.uptime()),
      db,
      licenseMode: (process.env.LICENSE_MODE || "open").toLowerCase(),
      adminKeySet: !!config.adminKey,
      developerLogin: developerEnabled(),
      developerPlainPassword: developerUsesPlainPassword(),
      shopApiBaseUrl: process.env.SHOP_API_BASE_URL || "",
      ai: {
        configured: !!ai?.apiKey,
        provider: ai?.provider || "",
        model: ai?.model || "",
      },
      widget: {
        current: CURRENT_WIDGET_VERSION,
        bundleBuilt: fs.existsSync(
          path.join(
            __dirname,
            "..",
            "..",
            "..",
            "..",
            "public",
            "embed",
            "widget.js",
          ),
        ),
      },
      productIndex: index,
      securityWarnings: startupSecurityWarnings(),
    };
  },
};

/* ── widget version tracking (the widget sends ?wv=<version> with its config request) ───────────────────── */
const seen = new Map<string, { version: string; persistedAt: number }>();
export async function noteWidgetVersion(
  clientKey: string,
  version: string,
): Promise<void> {
  const v = String(version || "").slice(0, 20);
  if (!clientKey || !/^\d+\.\d+\.\d+/.test(v)) return;
  const prev = seen.get(clientKey);
  if (
    prev &&
    prev.version === v &&
    Date.now() - prev.persistedAt < 6 * 3600_000
  )
    return;
  seen.set(clientKey, { version: v, persistedAt: Date.now() });
  try {
    const row = await prisma.clientConfig.findUnique({ where: { clientKey } });
    if (!row) return;
    await prisma.clientConfig.update({
      where: { clientKey },
      data: {
        config: {
          ...cfgOf(row),
          widget: { version: v, seenAt: new Date().toISOString() },
        },
      },
    });
  } catch {
    /* best-effort */
  }
}
// Phase 4 row 6: canonical snippet (data-chatbot-key + data-api-url) —
// single generator in shared/install-snippet, same as the portal.
export const installSnippet = (clientKey: string, baseUrl: string): string =>
  installSnippetString(clientKey, baseUrl);
export const embedSnippets = (clientKey: string, baseUrl: string) => {
  const install = buildInstallSnippet(clientKey, baseUrl);
  return {
    env: install.env,
    component: install.react,
    script: `${String(baseUrl).replace(/\/+$/, "")}/embed/widget.js`,
    installSnippet: install.snippet,
    snippet: install.snippet,
    clientId: install.clientId,
    apiUrl: install.apiUrl,
  };
};
