/**
 * V5.4 — developer-console service: client accounts (create / edit / rotate key / delete), feature + plan assignment,
 * per-client settings overrides, system status, and widget-version tracking. Everything rides the EXISTING
 * client_configs table (features / licenseStatus / validUntil / config JSON) — no migration.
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
import { invalidateAllowedDomains, normaliseDomain } from "../Platform/public.guard";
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
  ) {
    super(message);
  }
}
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
    licenceCommander: commanderOf(row),
    licenceKeySource: licenceKeySourceOf(row),
    allowedDomains: Array.isArray((row as any).allowedDomains) ? (row as any).allowedDomains : [],
    breakGlassUntil: (row as any).breakGlassUntil ? new Date((row as any).breakGlassUntil).toISOString() : null,
    licenceReadOnly: commanderOf(row) !== "admin-only",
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
  if (creating || b.shopName !== undefined) {
    const n = String(b.shopName ?? "").trim();
    if (n.length < 2 || n.length > 120)
      throw new DevError(400, "Shop name must be 2–120 characters.");
    out.shopName = n;
  }
  if (b.shopApiBaseUrl !== undefined) {
    const u = String(b.shopApiBaseUrl || "")
      .trim()
      .replace(/\/+$/, "");
    if (u && !isHttpUrl(u))
      throw new DevError(
        400,
        "Shop API URL must start with http:// or https://",
      );
    out.shopApiBaseUrl = u || null;
  }
  if (b.licenseStatus !== undefined) {
    const s = String(b.licenseStatus).toUpperCase();
    if (!(LICENSE_STATUSES as readonly string[]).includes(s))
      throw new DevError(
        400,
        `Licence status must be one of ${LICENSE_STATUSES.join(", ")}.`,
      );
    out.licenseStatus = s;
  }
  if (b.validUntil !== undefined) {
    if (b.validUntil === null || b.validUntil === "") out.validUntil = null;
    else {
      const d = new Date(b.validUntil);
      if (Number.isNaN(d.getTime()))
        throw new DevError(400, "Valid-until is not a valid date.");
      out.validUntil = d;
    }
  }
  // A plan sets every catalogue feature at once; `features` is a PATCH of only the keys sent (a partial edit must never
  // switch the others off — this exact slip once reset a client's whole feature set).
  if (b.plan !== undefined) {
    if (!PLANS.some((p) => p.key === b.plan))
      throw new DevError(400, "Unknown plan.");
    out.planFeatures = featuresForPlan(String(b.plan));
  }
  if (b.features !== undefined) out.featurePatch = sanitiseFeatures(b.features);
  if (b.monthlyMessageCap !== undefined) {
    if (b.monthlyMessageCap === null || b.monthlyMessageCap === "")
      out.cap = null;
    else {
      const n = Number(b.monthlyMessageCap);
      if (!Number.isFinite(n) || n < 0 || n > 1e9)
        throw new DevError(
          400,
          "Monthly message cap must be a number from 0 up (blank = unlimited).",
        );
      out.cap = Math.floor(n);
    }
  }
  return out;
};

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
  async createClient(b: any): Promise<ClientView> {
    const v = validateInput(b, true);
    const features: Record<string, FeatureValue> = {
      ...(v.planFeatures ??
        featuresForPlan(b.features !== undefined ? "" : "starter")),
      ...(v.featurePatch || {}),
    };
    if (v.cap !== undefined && v.cap !== null)
      features[MESSAGE_CAP_KEY] = v.cap;
    const commander = ["embedded", "webcraft-standalone", "admin-only"].includes(String(b.licenceCommander || ""))
      ? String(b.licenceCommander) : (String(b.licenseSource || "manual") === "webcraft" ? "webcraft-standalone" : "admin-only");
    const bindKey = b.webcraftLicenceKey || b.parentLicenceKey || b.licenceKey;
    if (commander !== "admin-only" && b.requireLicenceKey && !bindKey) throw new DevError(400, commander === "embedded" ? "Embedded client needs the parent product project licence key to bind (hashed)." : "Standalone client needs its own WebCraft project licence key to bind (hashed).");
    const row = await (prisma.clientConfig as any).create({
      data: {
        clientKey: generateClientKey(),
        shopName: v.shopName,
        shopApiBaseUrl: v.shopApiBaseUrl ?? null,
        features,
        licenseStatus: v.licenseStatus || "TRIAL",
        validUntil: v.validUntil ?? null,
        licenceCommander: commander,
        config: {
          active: true,
          notes: String(b.notes || "").slice(0, 1000),
          createdBy: "developer",
          license: { managedBy: commander === "admin-only" ? "manual" : "webcraft",
            licenceKeySource: commander === "admin-only" ? "none" : bindKey ? (commander === "embedded" ? "parent-project" : "own-project") : "legacy-shared",
            ...(bindKey && commander !== "admin-only" ? { webcraftKeyHash: hashLicenceKey(String(bindKey)) } : {}) },
        },
      },
    });
    invalidateLicenseCache(row.clientKey);
    return viewOf(row);
  },
  async updateClient(id: string, b: any): Promise<ClientView> {
    const row = await prisma.clientConfig.findUnique({ where: { id } });
    if (!row) throw new DevError(404, "Client not found.");
    const v = validateInput(b, false);
    const cfg = cfgOf(row);
    const bk = bookkeepingOf(row);
    const touchesLicence =
      v.licenseStatus !== undefined ||
      v.validUntil !== undefined ||
      v.planFeatures !== undefined ||
      v.featurePatch !== undefined ||
      v.cap !== undefined ||
      b.active !== undefined; // active toggle flips licence status below
    // One licence commander per client. A WebCraft-commanded client's
    // licence (embedded product project or standalone) is READ-ONLY here.
    // Admin-only clients (no WebCraft) are commanded from this console.
    if (commanderOf(row) !== "admin-only" && touchesLicence && b.licenceCommander === undefined)
      throw new DevError(
        403,
        `Licence is commanded by ${commanderOf(row) === "embedded" ? "the parent product project" : "its WebCraft chatbot project"} and is read-only here${bk.lastSyncedAt ? ` (last pushed ${bk.lastSyncedAt})` : " (no push received yet)"}. Change it there — it arrives by licence push. Admin-only clients are edited here. Emergency stop: break-glass pause (max 24h, audited).`,
      );
    const data: Record<string, any> = { ...v };
    delete data.cap;
    delete data.planFeatures;
    delete data.featurePatch;
    if (
      v.planFeatures !== undefined ||
      v.featurePatch !== undefined ||
      v.cap !== undefined
    ) {
      const merged: Record<string, any> = {
        ...((row.features ?? {}) as Record<string, any>),
        ...(v.planFeatures || {}),
        ...(v.featurePatch || {}),
      }; // keep flags WebCraft pushed that this console does not list
      if (v.cap !== undefined) {
        if (v.cap === null) delete merged[MESSAGE_CAP_KEY];
        else merged[MESSAGE_CAP_KEY] = v.cap;
      }
      data.features = merged;
    }
    if (Array.isArray(b.allowedDomains)) {
      data.allowedDomains = [...new Set(b.allowedDomains.map(normaliseDomain).filter(Boolean))];
      invalidateAllowedDomains(row.clientKey);
    }
    if (b.settingsMaster !== undefined && !["site", "standalone", ""].includes(String(b.settingsMaster).toLowerCase()))
      throw new DevError(400, 'settingsMaster must be "site", "standalone" or "" (auto).');
    if (b.active !== undefined || b.notes !== undefined || b.settingsMaster !== undefined)
      data.config = {
        ...cfg,
        ...(b.active !== undefined ? { active: b.active !== false } : {}),
        ...(b.notes !== undefined
          ? { notes: String(b.notes).slice(0, 1000) }
          : {}),
        ...(b.settingsMaster !== undefined
          ? { settingsMaster: String(b.settingsMaster).toLowerCase() || undefined }
          : {}),
      };
    if (
      b.active === false &&
      !data.licenseStatus &&
      String(row.licenseStatus).toUpperCase() === "ACTIVE"
    )
      data.licenseStatus = "SUSPENDED";
    if (
      b.active === true &&
      String(row.licenseStatus).toUpperCase() === "SUSPENDED" &&
      !data.licenseStatus
    )
      data.licenseStatus = "ACTIVE";
    if (b.licenceCommander !== undefined) {
      if (!["embedded", "webcraft-standalone", "admin-only"].includes(String(b.licenceCommander))) throw new DevError(400, "licenceCommander must be embedded, webcraft-standalone or admin-only.");
      data.licenceCommander = String(b.licenceCommander);
      const bindKey = b.webcraftLicenceKey || b.parentLicenceKey || b.licenceKey;
      const lic: Record<string, any> = { ...bk, managedBy: data.licenceCommander === "admin-only" ? "manual" : "webcraft",
        licenceKeySource: data.licenceCommander === "admin-only" ? "none" : bindKey || bk.webcraftKeyHash ? (data.licenceCommander === "embedded" ? "parent-project" : "own-project") : "legacy-shared" };
      if (bindKey && data.licenceCommander !== "admin-only") lic.webcraftKeyHash = hashLicenceKey(String(bindKey));
      if (data.licenceCommander === "admin-only") delete lic.webcraftKeyHash;
      data.config = { ...(data.config || cfg), license: lic };
      void audit({ clientKey: String(row.clientKey), actorType: "developer", action: "client.commander.change", entity: "ClientConfig", entityId: String(row.id), metadata: { from: commanderOf(row), to: data.licenceCommander, licenceKeySource: lic.licenceKeySource } });
    }
    const next = await prisma.clientConfig.update({ where: { id }, data });
    invalidateClientOverrides(row.clientKey);
    invalidateLicenseCache(row.clientKey);
    return viewOf(next);
  },
  async rotateKey(id: string): Promise<ClientView> {
    const row = await prisma.clientConfig.findUnique({ where: { id } });
    if (!row) throw new DevError(404, "Client not found.");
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
    if (!row) throw new DevError(404, "Client not found.");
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
    if (!row) throw new DevError(404, "Client not found.");
    const cls = classifySettingsClient(row, String(row.clientKey));
    if (cls.master === "site") {
      void audit({ clientKey: String(row.clientKey), actorType: "developer", action: "settings.save.refused.site-master", metadata: { keys: Object.keys(values || {}), masterReason: cls.reason } });
      throw new DevError(403, "Not logged in to site — read-only here; site Settings → Chatbot is the master. Log in to the site as ADMIN/SUPER_ADMIN and edit there.");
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
export const embedSnippets = (clientKey: string, baseUrl: string) => ({
  env: `NEXT_PUBLIC_CHATBOT_KEY=${clientKey}`,
  component: `<ChatbotEmbed clientKey="${clientKey}" apiUrl="${baseUrl}/api" />`,
  script: `${baseUrl}/embed/widget.js`,
});
