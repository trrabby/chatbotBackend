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
import { classifySettingsClient } from "../Settings/settings.connection";
import {
  FeatureValue,
  MESSAGE_CAP_KEY,
  bookkeepingOf,
  POLICY_DEFAULTS,
  messageCapOf,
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
  : m === "admin-only" ? "admin-only" : null;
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
  clientSecretPrefix: string | null;
  clientSecretRevokedAt: string | null;
  ownerEditable: true;
  statusManagedBy: "webcraft" | "owner";
  licenceCommander: "embedded" | "webcraft-standalone" | "admin-only";
  licenceKeySource: "parent-project" | "own-project" | "none" | "legacy-shared";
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
    clientSecretPrefix: cfg.clientSecret?.prefix || null,
    clientSecretRevokedAt: cfg.clientSecret?.revokedAt || null,
    ownerEditable: true,
    statusManagedBy: commanderOf(row) === "admin-only" ? "owner" : "webcraft",
    licenceCommander: commanderOf(row),
    licenceKeySource: licenceKeySourceOf(row),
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
    licenceKeySet: false, clientSecretSet: false, clientSecretPrefix: null, clientSecretRevokedAt: null,
    ownerEditable: true, statusManagedBy: "owner",
    licenceCommander: "admin-only",
    licenceKeySource: "none",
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
  async listClients(): Promise<ClientView[]> {
    const rows = await prisma.clientConfig
      .findMany({ orderBy: { createdAt: "desc" }, take: 500 })
      .catch(() => [] as any[]);
    const counts = new Map<string, number>();
    try {
      for (const g of await prisma.chatSession.groupBy({
        by: ["clientKey"],
        _count: { _all: true },
      }))
        counts.set(g.clientKey, (g as any)._count._all);
    } catch {
      /* no stats */
    }
    const items = rows.map((r: any) => viewOf(r, counts.get(r.clientKey) || 0));
    const env = envClientView(counts.get(config.clientKey) || 0);
    if (env && !items.some((i) => i.clientKey === env.clientKey))
      items.unshift(env);
    return items;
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
      nextCfg.license = lic;
      void audit({ clientKey: String(row.clientKey), actorType: "owner", action: "client.mode.change", entity: "ClientConfig",
        entityId: String(row.id), metadata: { from: modeOfCommander(commander), to: modeOfCommander(commanderRaw), licenceKeySource: lic.licenceKeySource } });
    } else if (licenceKeyOf(b)) {
      // Owner rebinds a rotated WebCraft licence key (hashed, never shown).
      if (commander === "admin-only")
        throw new DevError(400, "Admin-only clients have no licence key. Set mode insider/outsider with the key instead.", "LICENCE_KEY_NOT_APPLICABLE");
      const bindKey = licenceKeyOf(b);
      if (bindKey.length < 8) throw new DevError(400, "Licence key looks too short — paste the full key issued in WebCraft.", "LICENCE_KEY_INVALID");
      nextCfg.license = { ...bk, webcraftKeyHash: hashLicenceKey(bindKey),
        licenceKeySource: commander === "embedded" ? "parent-project" : "own-project" };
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
  /** Rotate the client secret: new secret shown ONCE, old stops at once. */
  async rotateSecret(id: string): Promise<ClientView & { clientSecret: string }> {
    const row = await prisma.clientConfig.findUnique({ where: { id } });
    if (!row) throw new DevError(404, "Client not found.", "CLIENT_NOT_FOUND");
    const clientSecret = generateClientSecret();
    const cfg = cfgOf(row);
    const next = await prisma.clientConfig.update({ where: { id }, data: { config: { ...cfg,
      clientSecret: { hash: hashClientSecret(clientSecret), prefix: clientSecret.slice(0, 11), createdAt: new Date().toISOString(), revokedAt: null } } } });
    invalidateAllowedDomains(String(row.clientKey));
    void audit({ clientKey: String(row.clientKey), actorType: "owner", action: "client.secret.rotate", entity: "ClientConfig", entityId: String(row.id) });
    return { ...viewOf(next), clientSecret };
  },
  async revokeSecret(id: string): Promise<ClientView> {
    const row = await prisma.clientConfig.findUnique({ where: { id } });
    if (!row) throw new DevError(404, "Client not found.", "CLIENT_NOT_FOUND");
    const cfg = cfgOf(row);
    const next = await prisma.clientConfig.update({ where: { id }, data: { config: { ...cfg,
      clientSecret: { hash: null, prefix: cfg.clientSecret?.prefix || null, createdAt: cfg.clientSecret?.createdAt || null, revokedAt: new Date().toISOString() } } } });
    invalidateAllowedDomains(String(row.clientKey));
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
    await prisma.clientConfig.delete({ where: { id } });
    void audit({ clientKey: key, actorType: "developer", action: "client.delete", entity: "ClientConfig", entityId: String(id) });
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
export const installSnippet = (clientKey: string, baseUrl: string): string =>
  `<script src="${baseUrl}/embed/widget.js" data-client-key="${clientKey}" async></script>`;
export const embedSnippets = (clientKey: string, baseUrl: string) => ({
  env: `NEXT_PUBLIC_CHATBOT_KEY=${clientKey}`,
  component: `<ChatbotEmbed clientKey="${clientKey}" apiUrl="${baseUrl}/api" />`,
  script: `${baseUrl}/embed/widget.js`,
  installSnippet: installSnippet(clientKey, baseUrl),
});
