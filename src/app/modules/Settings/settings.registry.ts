/**
 * Owner update 17 Dec 2026 — editable settings REGISTRY.
 *
 * Two scopes:
 *  - platform (Owner Console only): defaults every client inherits —
 *    AI provider/model/key, greeting/title/colour/language, support,
 *    gift fees, monthly-cap + rate-limit defaults, channel toggles,
 *    feature defaults for new clients.
 *  - client (owner, or portal staff for non-secret keys): the same
 *    chatbot_* keys per client (incl. per-client AI key, owner-only),
 *    plus client cap/rate and the connector route definitions.
 *
 * Storage: chatbot_settings rows (scope "platform" / the clientKey);
 * secret values AES-256-GCM encrypted at rest and only ever returned as
 * isSet. Settings-master rule preserved: a WebCraft-site client's
 * chatbot_* settings are read-only here unless a verified site
 * ADMIN/SUPER_ADMIN login writes through to the site. Owner-managed
 * extras (cap/rate/routes) are not site settings and stay editable.
 * Draft autosave stores NON-SECRET values only (secrets stripped+reported).
 */
import { prisma } from "../../../shared/prisma";
import { ClassifiedError } from "../../../shared/errors";
import { audit } from "../Platform/platform.audit";
import { decryptSecret, encryptSecret, isEncrypted } from "../Platform/platform.crypto";
import {
  connectorRoutesView, loadConnectorRoutes, saveConnectorRoutes,
} from "../Connector/connector.routes-config";
import { SETTING_KEYS } from "./settings.keys";
import { SettingsService, invalidateSettingsCache } from "./settings.service";
import { getSettingsConnection } from "./settings.connection";
import { invalidateClientOverrides, sanitiseClientOverrides } from "./client.overrides";
import { FEATURE_CATALOG, SETTINGS_CATALOG } from "../Developer/dev.catalog";
import { MESSAGE_CAP_KEY } from "../License/license.effective";
import { invalidateLicenseCache } from "../License/license.service";

const db = prisma as any;
export type RegistryScope = "platform" | "client";
export interface RegistryEntryDef {
  key: string; label: string; group: string;
  type: "boolean" | "text" | "textarea" | "color" | "select" | "secret" | "number" | "json";
  scopes: RegistryScope[]; secret: boolean; help: string;
  options?: { value: string; label: string }[];
}
const metaOf = new Map(SETTINGS_CATALOG.map((m) => [m.key, m]));
const CHATBOT_ENTRIES: RegistryEntryDef[] = SETTING_KEYS.map((d) => {
  const m = metaOf.get(d.key);
  const secretish = d.secret && /api_key$/.test(d.key);
  return {
    key: d.key, label: m?.label || d.key, group: m?.group || "Advanced",
    type: secretish ? "secret" : (m?.type as RegistryEntryDef["type"]) || (d.kind === "boolean" ? "boolean" : d.kind === "text" ? "textarea" : "text"),
    scopes: ["platform", "client"], secret: d.secret,
    help: m?.help || "", options: m?.options,
  };
});
export const REGISTRY_ENTRIES: RegistryEntryDef[] = [
  ...CHATBOT_ENTRIES,
  { key: "chatbot_whatsapp_enabled", label: "WhatsApp replies", group: "Channels", type: "boolean", scopes: ["platform", "client"], secret: false, help: "Answer WhatsApp messages (also needs the whatsappChannel licence feature)." },
  { key: "platform_default_monthly_cap", label: "Default monthly message cap", group: "Defaults", type: "number", scopes: ["platform"], secret: false, help: "Applied to new clients when the wizard cap is left blank. Blank = unlimited." },
  { key: "platform_default_rate_limit", label: "Default rate limit (per minute)", group: "Defaults", type: "number", scopes: ["platform"], secret: false, help: "Applied to new clients when the wizard rate is left blank." },
  { key: "platform_default_features", label: "Default features for new clients", group: "Defaults", type: "json", scopes: ["platform"], secret: false, help: `JSON map of feature keys to true/false. Known: ${FEATURE_CATALOG.map((f) => f.key).join(", ")}.` },
  { key: "platform_channel_facebook_enabled", label: "Facebook channel (platform)", group: "Channels", type: "boolean", scopes: ["platform"], secret: false, help: "Platform-wide Facebook channel toggle default." },
  { key: "platform_channel_whatsapp_enabled", label: "WhatsApp channel (platform)", group: "Channels", type: "boolean", scopes: ["platform"], secret: false, help: "Platform-wide WhatsApp channel toggle default." },
  { key: "client_monthly_cap", label: "Monthly message cap", group: "Client limits", type: "number", scopes: ["client"], secret: false, help: "This client's monthly cap. Blank = unlimited. Owner-managed; WebCraft push never overwrites it." },
  { key: "client_rate_limit_per_min", label: "Rate limit (per minute)", group: "Client limits", type: "number", scopes: ["client"], secret: false, help: "This client's public-widget rate limit. Blank = server default." },
  { key: "connector_routes", label: "Connector route definitions", group: "Connector", type: "json", scopes: ["client"], secret: false, help: "Per-client backend/website routes, presets, field mapping (auth secret set-not-shown). See connector-routes API." },
] as RegistryEntryDef[];
const REGISTRY_DEDUPED = REGISTRY_ENTRIES.filter((e, i, arr) => arr.findIndex((x) => x.key === e.key) === i);
REGISTRY_ENTRIES.length = 0; REGISTRY_ENTRIES.push(...REGISTRY_DEDUPED);
const byKey = new Map(REGISTRY_ENTRIES.map((e) => [e.key, e]));
const CHATBOT_KEY_SET = new Set(SETTING_KEYS.map((d) => d.key));
const DRAFT_KEY = "__registry_draft";

async function rowsFor(scopeKey: string): Promise<Record<string, string>> {
  const rows: any[] = await db.chatbotSetting.findMany({ where: { clientKey: scopeKey } }).catch(() => []);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}
async function putRow(scopeKey: string, key: string, value: string | null, secret: boolean, updatedBy: string): Promise<void> {
  if (value === null || value === "") {
    await db.chatbotSetting.deleteMany({ where: { clientKey: scopeKey, key } }).catch(() => undefined);
    return;
  }
  const stored = secret && !isEncrypted(value) ? encryptSecret(value) : value;
  await db.chatbotSetting.upsert({
    where: { clientKey_key: { clientKey: scopeKey, key } },
    create: { clientKey: scopeKey, key, value: stored, source: "registry", updatedBy },
    update: { value: stored, source: "registry", updatedBy },
  });
}
const plainValue = (stored: string | undefined): string => {
  if (!stored) return "";
  if (isEncrypted(stored)) { try { return decryptSecret(stored); } catch { return ""; } }
  return stored;
};

export interface RegistryActor { actorType: "owner" | "portal" | "developer"; actorId?: string; shopJwt?: string; ip?: string | null }

export async function getSettingsRegistry(scope: RegistryScope, clientKey?: string, actor?: RegistryActor) {
  const scopeKey = scope === "platform" ? "platform" : String(clientKey || "");
  if (scope === "client" && !scopeKey) throw new ClassifiedError(400, "clientKey is required for client-scope settings.", "VALIDATION_ERROR");
  const [rows, platformRows, resolved, connection, clientRow, routes] = await Promise.all([
    rowsFor(scopeKey), scope === "client" ? rowsFor("platform") : Promise.resolve({} as Record<string, string>),
    SettingsService.getResolved(scope === "client" ? scopeKey : undefined).catch(() => null),
    scope === "client" ? getSettingsConnection(scopeKey, { shopJwt: actor?.shopJwt || undefined, probe: false }).catch(() => null) : Promise.resolve(null),
    scope === "client" ? db.clientConfig.findUnique({ where: { clientKey: scopeKey } }).catch(() => null) : Promise.resolve(null),
    scope === "client" ? loadConnectorRoutes(scopeKey).catch(() => null) : Promise.resolve(null),
  ]);
  const cfg = (clientRow?.config && typeof clientRow.config === "object") ? clientRow.config : {};
  const entries = REGISTRY_ENTRIES.filter((e) => e.scopes.includes(scope)).map((def) => {
    let value: unknown; let isSet = false; let source = "default";
    if (def.key === "connector_routes") {
      value = connectorRoutesView(routes); isSet = !!routes; source = routes ? "client" : "default";
    } else if (def.key === "client_monthly_cap") {
      const cap = clientRow?.features?.[MESSAGE_CAP_KEY];
      value = cap === undefined || cap === null ? null : Number(cap); isSet = value !== null; source = "client";
    } else if (def.key === "client_rate_limit_per_min") {
      value = Number(cfg.rateLimitPerMin) > 0 ? Number(cfg.rateLimitPerMin) : null; isSet = value !== null; source = "client";
    } else if (CHATBOT_KEY_SET.has(def.key) && resolved) {
      const field = SETTING_KEYS.find((d) => d.key === def.key)!.field;
      const v = (resolved as any)[field];
      isSet = v !== undefined && v !== null && String(v).trim() !== "";
      value = def.secret ? undefined : v;
      source = rows[def.key] !== undefined ? scope : platformRows[def.key] !== undefined && scope === "client" ? "platform" : resolved.sources[def.key] || "default";
    } else {
      const stored = rows[def.key];
      isSet = stored !== undefined && plainValue(stored) !== "";
      const raw = plainValue(stored);
      value = def.secret ? undefined
        : def.type === "boolean" ? raw === "true"
        : def.type === "number" ? (raw === "" ? null : Number(raw))
        : def.type === "json" ? (() => { try { return raw ? JSON.parse(raw) : null; } catch { return raw; } })()
        : raw;
      source = stored !== undefined ? scope : "default";
    }
    const siteLocked = scope === "client" && CHATBOT_KEY_SET.has(def.key) && connection && !connection.editable;
    const portalSecret = actor?.actorType === "portal" && def.secret;
    return {
      key: def.key, label: def.label, group: def.group, type: def.type, scope,
      secret: def.secret, isSet, ...(def.secret ? {} : { value }),
      source, help: def.help, options: def.options,
      editable: !siteLocked && !portalSecret,
      ...(siteLocked ? { lockedReason: connection!.line } : {}),
      ...(portalSecret ? { lockedReason: "Secret settings are owner-managed." } : {}),
    };
  });
  return {
    scope, clientKey: scope === "client" ? scopeKey : null,
    connection: connection ? { master: connection.master, editable: connection.editable, saveTarget: connection.saveTarget, line: connection.line, howToEnable: connection.howToEnable } : null,
    entries,
  };
}

export async function updateSettingsRegistry(
  scope: RegistryScope, clientKey: string | undefined, values: Record<string, unknown>, actor: RegistryActor,
) {
  if (!values || typeof values !== "object" || Array.isArray(values))
    throw new ClassifiedError(400, "values object is required.", "VALIDATION_ERROR");
  if (scope === "platform" && actor.actorType === "portal")
    throw new ClassifiedError(403, "Platform settings are owner-only.", "SETTINGS_PLATFORM_OWNER_ONLY");
  const scopeKey = scope === "platform" ? "platform" : String(clientKey || "");
  if (scope === "client" && !scopeKey) throw new ClassifiedError(400, "clientKey is required for client-scope settings.", "VALIDATION_ERROR");
  const unknown = Object.keys(values).filter((k) => !byKey.has(k) || !byKey.get(k)!.scopes.includes(scope));
  if (unknown.length)
    throw new ClassifiedError(400, `Unknown ${scope}-scope setting key(s): ${unknown.join(", ")}.`, "SETTINGS_KEY_UNKNOWN");
  if (actor.actorType === "portal") {
    const secretKeys = Object.keys(values).filter((k) => byKey.get(k)!.secret);
    if (secretKeys.length)
      throw new ClassifiedError(403, `Secret settings cannot be changed from the portal: ${secretKeys.join(", ")}.`, "SETTINGS_SECRET_PORTAL_FORBIDDEN");
  }
  const chatbotValues: Record<string, unknown> = {};
  const extraValues: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) (CHATBOT_KEY_SET.has(k) ? chatbotValues : extraValues)[k] = v;

  // Settings-master: site client's chatbot_* keys need a verified site admin.
  let connection: Awaited<ReturnType<typeof getSettingsConnection>> | null = null;
  if (scope === "client" && Object.keys(chatbotValues).length) {
    connection = await getSettingsConnection(scopeKey, { shopJwt: actor.shopJwt || undefined, probe: false });
    if (!connection.editable) {
      void audit({ clientKey: scopeKey, actorType: actor.actorType as any, actorId: actor.actorId || null,
        action: "settings.save.refused.site-master", metadata: { keys: Object.keys(chatbotValues), via: "registry" }, ip: actor.ip || null });
      throw new ClassifiedError(403, `${connection.line} ${connection.howToEnable || ""}`.trim(), "SETTINGS_SITE_MASTER");
    }
  }
  if (connection?.saveTarget === "site" && actor.shopJwt && Object.keys(chatbotValues).length) {
    await SettingsService.writeThroughToShop(actor.shopJwt,
      SettingsService.sanitiseIncomingValues(chatbotValues), connection.siteBaseUrl || undefined);
  } else {
    for (const [k, v] of Object.entries(chatbotValues)) {
      const def = byKey.get(k)!;
      if (def.secret && (v === "" || v === null || v === undefined)) continue; // blank secret = keep
      await putRow(scopeKey, k, v === null || v === undefined ? null : String(v), def.secret, actor.actorId || actor.actorType);
    }
    // Keep legacy per-client overlay in sync (non-secret only).
    if (scope === "client") {
      try {
        const row: any = await db.clientConfig.findUnique({ where: { clientKey: scopeKey } });
        if (row) {
          const cfg = (row.config && typeof row.config === "object") ? row.config : {};
          const settings = { ...sanitiseClientOverrides(cfg.settings) };
          for (const [k, v] of Object.entries(chatbotValues)) {
            if (byKey.get(k)!.secret) continue;
            if (v === "" || v === null || v === undefined) delete settings[k];
            else Object.assign(settings, sanitiseClientOverrides({ [k]: v }));
          }
          await db.clientConfig.update({ where: { clientKey: scopeKey }, data: { config: { ...cfg, settings } } });
        }
      } catch { /* rows above are the source of truth */ }
    }
  }
  for (const [k, v] of Object.entries(extraValues)) {
    const def = byKey.get(k)!;
    if (k === "connector_routes") {
      if (v && typeof v === "object") await saveConnectorRoutes(scopeKey, v);
      continue;
    }
    if (k === "client_monthly_cap" || k === "client_rate_limit_per_min") {
      const row: any = await db.clientConfig.findUnique({ where: { clientKey: scopeKey } }).catch(() => null);
      if (!row) throw new ClassifiedError(404, "Client not found.", "CLIENT_NOT_FOUND");
      const n = v === null || v === "" || v === undefined ? null : Number(v);
      if (n !== null && (!Number.isFinite(n) || n < 0)) throw new ClassifiedError(400, `${k} must be a number from 0 up (blank = unlimited/default).`, "VALIDATION_ERROR");
      if (k === "client_monthly_cap") {
        const features = { ...((row.features && typeof row.features === "object") ? row.features : {}) };
        if (n === null) delete features[MESSAGE_CAP_KEY]; else features[MESSAGE_CAP_KEY] = Math.floor(n);
        await db.clientConfig.update({ where: { clientKey: scopeKey }, data: { features } });
        invalidateLicenseCache(scopeKey);
      } else {
        const cfg = (row.config && typeof row.config === "object") ? row.config : {};
        await db.clientConfig.update({ where: { clientKey: scopeKey }, data: { config: { ...cfg, rateLimitPerMin: n === null ? null : Math.max(1, Math.floor(n)) } } });
      }
      continue;
    }
    if (def.type === "json" && v !== null && v !== "" && typeof v === "object") {
      if (k === "platform_default_features") {
        const bad = Object.keys(v as object).filter((f) => !FEATURE_CATALOG.some((c) => c.key === f));
        if (bad.length) throw new ClassifiedError(400, `Unknown feature key(s) in platform_default_features: ${bad.join(", ")}.`, "SETTINGS_KEY_UNKNOWN");
      }
      await putRow(scopeKey, k, JSON.stringify(v), false, actor.actorId || actor.actorType);
    } else {
      await putRow(scopeKey, k, v === null || v === undefined ? null : String(v), def.secret, actor.actorId || actor.actorType);
    }
  }
  invalidateSettingsCache(scope === "client" ? scopeKey : undefined);
  if (scope === "client") invalidateClientOverrides(scopeKey);
  void audit({ clientKey: scope === "client" ? scopeKey : null, actorType: actor.actorType as any,
    actorId: actor.actorId || null, action: "settings.registry.update",
    metadata: { scope, keys: Object.keys(values) }, ip: actor.ip || null });
  return getSettingsRegistry(scope, clientKey, actor);
}

/** Platform defaults for the create wizard (cap/rate/features). */
export async function platformDefaults(): Promise<{ monthlyCap: number | null; rateLimit: number | null; features: Record<string, boolean> | null }> {
  const rows = await rowsFor("platform").catch(() => ({} as Record<string, string>));
  const num = (k: string) => { const n = Number(plainValue(rows[k])); return plainValue(rows[k]) !== "" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null; };
  let features: Record<string, boolean> | null = null;
  try {
    const parsed = JSON.parse(plainValue(rows.platform_default_features) || "null");
    if (parsed && typeof parsed === "object")
      features = Object.fromEntries(Object.entries(parsed).filter(([k]) => FEATURE_CATALOG.some((c) => c.key === k)).map(([k, v]) => [k, v === true]));
  } catch { /* ignore */ }
  return { monthlyCap: num("platform_default_monthly_cap"), rateLimit: num("platform_default_rate_limit"), features };
}

/* ── draft autosave (secrets NEVER stored server-side) ─────────────────── */
const stripSecrets = (values: Record<string, unknown>) => {
  const kept: Record<string, unknown> = {}; const strippedKeys: string[] = [];
  for (const [k, v] of Object.entries(values || {})) {
    if (byKey.get(k)?.secret || /api[_-]?key|secret|password|token/i.test(k)) { strippedKeys.push(k); continue; }
    kept[k] = v;
  }
  return { kept, strippedKeys };
};
export async function saveRegistryDraft(scope: RegistryScope, clientKey: string | undefined, values: Record<string, unknown>, actor: RegistryActor) {
  const { kept, strippedKeys } = stripSecrets(values);
  const payload = JSON.stringify({ values: kept, savedAt: new Date().toISOString(), savedBy: actor.actorId || actor.actorType });
  if (scope === "platform") await putRow("platform", DRAFT_KEY, payload, false, actor.actorId || actor.actorType);
  else {
    const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
    if (!row) throw new ClassifiedError(404, "Client not found.", "CLIENT_NOT_FOUND");
    const cfg = (row.config && typeof row.config === "object") ? row.config : {};
    await db.clientConfig.update({ where: { clientKey }, data: { config: { ...cfg, settingsDraft: JSON.parse(payload) } } });
  }
  return { scope, clientKey: clientKey || null, savedKeys: Object.keys(kept), strippedSecretKeys: strippedKeys, savedAt: JSON.parse(payload).savedAt };
}
export async function getRegistryDraft(scope: RegistryScope, clientKey?: string) {
  if (scope === "platform") {
    const rows = await rowsFor("platform");
    try { return rows[DRAFT_KEY] ? JSON.parse(rows[DRAFT_KEY]) : null; } catch { return null; }
  }
  const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  return row?.config?.settingsDraft || null;
}
export async function clearRegistryDraft(scope: RegistryScope, clientKey?: string) {
  if (scope === "platform") await putRow("platform", DRAFT_KEY, null, false, "owner");
  else {
    const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
    if (row) {
      const cfg = { ...((row.config && typeof row.config === "object") ? row.config : {}) };
      delete cfg.settingsDraft;
      await db.clientConfig.update({ where: { clientKey }, data: { config: cfg } });
    }
  }
  return { cleared: true };
}
