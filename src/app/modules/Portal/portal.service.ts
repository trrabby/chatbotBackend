/**
 * V6 P-03/P-04/P-05 — portal data service. Everything is scoped to the
 * authenticated principal's clientKey; no function here accepts a clientKey
 * from the request body/query (requirePortal already 403s a mismatch).
 * Licence data is READ-ONLY here: the portal can see what WebCraft granted
 * and edit operational settings WITHIN it, never the licence itself.
 */
import { prisma } from "../../../shared/prisma";
import { LicenseService } from "../License/license.service";
import { monthlyUsed } from "../License/license.usage";
import { SettingsService, sourceLabel } from "../Settings/settings.service";
import { getSettingsConnection } from "../Settings/settings.connection";
import { audit } from "../Platform/platform.audit";
import { CLIENT_SCOPED_KEYS, invalidateClientOverrides, sanitiseClientOverrides } from "../Settings/client.overrides";
import { SETTING_KEYS } from "../Settings/settings.keys";
import { FEATURE_CATALOG, SETTINGS_CATALOG } from "../Developer/dev.catalog";
import { KnowledgeBaseService } from "../KnowledgeBase/knowledgebase.service";
import { PortalError } from "./portal.auth";
import { buildInstallSnippet } from "../../../shared/install-snippet";
import { parentLicenceSummary } from "../License/license.effective";
import { commanderOf } from "../License/license.sync";

const db = prisma as any;
const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => { try { return await fn(); } catch { return fallback; } };

export async function licenceSummary(clientKey: string) {
  const eff = await LicenseService.getEffective(clientKey).catch(() => null);
  const row: any = await safe(() => prisma.clientConfig.findUnique({ where: { clientKey } }), null);
  const commander = row ? commanderOf(row) : "admin-only";
  const clientMode = commander === "embedded" ? "insider"
    : commander === "admin-only" ? "admin-only" : "outsider";
  /* Owner-approved stored features are the portal truth. The effective map
     is emptied while LOCKED/UNSYNCED, which used to render a real cap as
     "Unlimited" and every included feature as off — never derive the
     portal cap/included set from it. Cap null here = truly no cap set. */
  const stored: Record<string, unknown> =
    row?.features && typeof row.features === "object" ? row.features : {};
  const capRaw = stored.chatbotMonthlyMessages;
  const monthlyMessageCap = typeof capRaw === "number" && Number.isFinite(capRaw) && capRaw >= 0
    ? Math.floor(capRaw)
    : typeof capRaw === "string" && capRaw.trim() !== "" && Number.isFinite(Number(capRaw)) && Number(capRaw) >= 0
      ? Math.floor(Number(capRaw)) : null;
  const used = await monthlyUsed(clientKey).catch(() => 0);
  const locked = (eff?.mode || "LOCKED") === "LOCKED";
  return {
    managedBy: eff?.managedBy || "manual", mode: eff?.mode || "LOCKED", reason: eff?.reason || null,
    status: eff?.status || null, planType: eff?.planType || null, tier: eff?.tier || null,
    validUntil: eff?.validUntil || null, lastSyncedAt: eff?.lastSyncedAt || null,
    // Insider = parent product licence key; outsider = own newly issued key.
    clientMode, licenceCommander: commander,
    isInsider: clientMode === "insider",
    shopName: row?.shopName || null, businessType: row?.businessType || null,
    monthlyMessageCap, capUnlimited: monthlyMessageCap === null,
    messagesThisMonth: used,
    remainingMessages: monthlyMessageCap === null ? null : Math.max(0, monthlyMessageCap - used),
    features: FEATURE_CATALOG.map((f) => {
      if (f.valueType === "INT") return {
        key: f.key, label: f.label, group: f.group, valueType: "INT",
        value: monthlyMessageCap, included: monthlyMessageCap !== null,
        active: !locked,
      };
      const included = eff?.mode === "OPEN" ? true : stored[f.key] === true;
      return {
        key: f.key, label: f.label, group: f.group, valueType: "BOOLEAN",
        value: included, included, active: included && !locked,
      };
    }),
    breakGlassUntil: row?.breakGlassUntil ? new Date(row.breakGlassUntil).toISOString() : null,
    // Parent product licence (insider/embedded only; outsider/admin-only are
    // explicitly not-applicable). No row = legacy env client = admin-only.
    parentLicence: parentLicenceSummary(row, commander, row ? eff : null),
    readOnly: true,
    note: "Status/billing are pushed by WebCraft; features, cap, rate and domain are managed by the owner in the Owner Portal.",
  };
}

export async function dashboard(clientKey: string, baseUrl = "") {
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const [sessions, messages, leads, unanswered, usage, kb, channels, licence] = await Promise.all([
    safe(() => prisma.chatSession.count({ where: { clientKey } }), 0),
    safe(() => prisma.chatMessage.count({ where: { session: { clientKey } } }), 0),
    safe(() => db.lead.count({ where: { clientKey } }), 0),
    safe(() => prisma.unansweredQuestion.count({ where: { clientKey, resolved: false } }), 0),
    monthlyUsed(clientKey).catch(() => 0),
    KnowledgeBaseService.stats(clientKey),
    channelsStatus(clientKey),
    licenceSummary(clientKey),
  ]);
  const sessionsThisMonth = await safe(() => prisma.chatSession.count({ where: { clientKey, createdAt: { gte: monthStart } } }), 0);
  const install = baseUrl ? buildInstallSnippet(clientKey, baseUrl) : null;
  // Actual owner-set cap (null only when truly unlimited) — not the
  // enforcement cap, which reads 0 while LOCKED and hid the real cap.
  const cap = licence.monthlyMessageCap;
  return {
    clientKey, clientId: clientKey, generatedAt: new Date().toISOString(),
    shopName: licence.shopName, businessType: licence.businessType,
    clientMode: licence.clientMode,
    // Phase 4 row 6: canonical copyable snippet always on the dashboard payload.
    install, installSnippet: install?.snippet || null,
    usage: { messagesThisMonth: usage, monthlyMessageCap: cap, capUnlimited: licence.capUnlimited,
      remainingMessages: cap === null ? null : Math.max(0, cap - usage),
      sessions, sessionsThisMonth, messages },
    leads, unansweredOpen: unanswered, knowledge: kb, channels, licence,
  };
}

export async function usage(clientKey: string) {
  const [used, licence, sessions, messages, byChannel] = await Promise.all([
    monthlyUsed(clientKey).catch(() => 0),
    licenceSummary(clientKey),
    safe(() => prisma.chatSession.count({ where: { clientKey } }), 0),
    safe(() => prisma.chatMessage.count({ where: { session: { clientKey } } }), 0),
    safe(async () => (await prisma.chatSession.groupBy({ by: ["channel"], where: { clientKey }, _count: { _all: true } }))
      .map((g: any) => ({ channel: g.channel, sessions: g._count._all })), [] as any[]),
  ]);
  const cap = licence.monthlyMessageCap;
  return { messagesThisMonth: used, monthlyMessageCap: cap, capUnlimited: licence.capUnlimited,
    clientMode: licence.clientMode,
    remaining: cap === null ? null : Math.max(0, cap - used), sessions, messages, byChannel };
}

export async function listLeads(clientKey: string, q: { status?: string; limit?: number } = {}) {
  const where: any = { clientKey };
  if (q.status) where.status = String(q.status).toUpperCase();
  return safe(() => db.lead.findMany({ where, orderBy: { createdAt: "desc" }, take: Math.min(200, Math.max(1, q.limit || 100)) }), []);
}
export async function updateLead(clientKey: string, id: string, status: string) {
  const s = String(status || "").toUpperCase();
  if (!["NEW", "CONTACTED", "CONVERTED", "CLOSED"].includes(s)) throw new PortalError(400, "status must be NEW, CONTACTED, CONVERTED or CLOSED.");
  const out = await db.lead.updateMany({ where: { id, clientKey }, data: { status: s } });
  if (!out.count) return null;
  return db.lead.findFirst({ where: { id, clientKey } });
}

export async function listConversations(clientKey: string, limit = 50) {
  const rows = await safe(() => prisma.chatSession.findMany({
    where: { clientKey }, orderBy: { updatedAt: "desc" }, take: Math.min(200, Math.max(1, limit)),
    include: { _count: { select: { messages: true } }, messages: { orderBy: { createdAt: "desc" }, take: 1, select: { role: true, content: true, createdAt: true } } },
  }), [] as any[]);
  return rows.map((r: any) => ({
    id: r.id, channel: r.channel, visitorId: r.visitorId || null, userId: r.userId || null,
    messageCount: r._count?.messages ?? 0,
    lastMessage: r.messages?.[0] ? { role: r.messages[0].role, content: String(r.messages[0].content).slice(0, 300), at: new Date(r.messages[0].createdAt).toISOString() } : null,
    createdAt: new Date(r.createdAt).toISOString(), updatedAt: new Date(r.updatedAt).toISOString(),
  }));
}
export async function conversation(clientKey: string, id: string) {
  const row: any = await safe(() => prisma.chatSession.findFirst({
    where: { id, clientKey },
    include: { messages: { orderBy: { createdAt: "asc" }, take: 500, select: { id: true, role: true, content: true, intent: true, createdAt: true } } },
  }), null);
  if (!row) return null;
  return {
    id: row.id, channel: row.channel, visitorId: row.visitorId || null,
    createdAt: new Date(row.createdAt).toISOString(),
    messages: (row.messages || []).map((m: any) => ({ ...m, createdAt: new Date(m.createdAt).toISOString() })),
  };
}

export async function listUnanswered(clientKey: string, limit = 100) {
  return safe(() => prisma.unansweredQuestion.findMany({
    where: { clientKey, resolved: false, deletedAt: null }, orderBy: { createdAt: "desc" }, take: Math.min(200, Math.max(1, limit)),
  }), []);
}
export async function resolveUnanswered(clientKey: string, id: string, resolved: boolean) {
  const out = await prisma.unansweredQuestion.updateMany({ where: { id, clientKey, deletedAt: null }, data: { resolved } });
  return out.count ? prisma.unansweredQuestion.findFirst({ where: { id, clientKey } }) : null;
}
/** K-05: turn an unanswered question into a DRAFT knowledge entry the owner
 *  completes and publishes. Idempotent per question title. */
export async function suggestKnowledge(clientKey: string, unansweredId: string, createdBy?: string) {
  const q: any = await safe(() => prisma.unansweredQuestion.findFirst({ where: { id: unansweredId, clientKey } }), null);
  if (!q) return null;
  const title = String(q.question).trim().slice(0, 200);
  const existing = await safe(() => db.knowledgeEntry.findFirst({ where: { clientKey, title, sourceType: "unanswered" } }), null);
  if (existing) return { entry: existing, created: false, suggestion: "A draft for this question already exists — edit and publish it." };
  const { entry } = await KnowledgeBaseService.create(clientKey, {
    title,
    body: `Question customers asked: ${q.question}\n\nAnswer to add: `,
    status: "draft", sourceType: "unanswered", sourceName: `unanswered:${q.id}`,
    metadata: { unansweredId: q.id, intent: q.intent || null },
  }, createdBy);
  return { entry, created: true, suggestion: "Draft created. Write the answer, then publish it so the bot can use it." };
}

/* ── settings within licence (P-04) ─────────────────────────────────────── */
/** Setting → licence feature that must be on to edit it (absent = core). */
export const SETTING_FEATURE_REQUIREMENTS: Record<string, string> = {
  chatbot_gift_order_enabled: "chatbotGift",
  chatbot_gift_wrap_standard_fee: "chatbotGift",
  chatbot_gift_wrap_premium_fee: "chatbotGift",
  chatbot_fb_enabled: "chatbotMessenger",
};
export async function portalSettings(clientKey: string, shopJwt?: string) {
  const [resolved, licence, connection] = await Promise.all([
    SettingsService.getResolved(clientKey),
    licenceSummary(clientKey),
    getSettingsConnection(clientKey, { shopJwt: shopJwt || undefined }),
  ]);
  const featureOn = new Map(licence.features.map((f) => [f.key, f.value === true]));
  return {
    settings: CLIENT_SCOPED_KEYS.map((def) => {
      const required = SETTING_FEATURE_REQUIREMENTS[def.key] || null;
      return {
        key: def.key, kind: def.kind,
        value: (resolved as unknown as Record<string, unknown>)[def.field],
        source: resolved.sources[def.key],
        sourceLabel: sourceLabel(resolved.sources[def.key]),
        requiredFeature: required,
        editable: connection.editable && (!required || featureOn.get(required) === true),
      };
    }),
    licence,
    connection,
    catalog: SETTINGS_CATALOG.filter((c) => CLIENT_SCOPED_KEYS.some((d) => d.key === c.key)),
    note: "Secret/AI keys and licence features are not editable from the portal.",
  };
}
export async function updatePortalSettings(clientKey: string, values: Record<string, unknown>, shopJwt?: string) {
  if (!values || typeof values !== "object" || Array.isArray(values)) throw new PortalError(400, "values object is required.");
  const allowed = new Map(CLIENT_SCOPED_KEYS.map((d) => [d.key, d]));
  const rejected: string[] = [];
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    if (!allowed.has(k)) { rejected.push(k); continue; } // secrets, backend URL, licence keys…
    clean[k] = v;
  }
  if (rejected.length)
    throw new PortalError(403, `These settings cannot be changed from the portal: ${rejected.join(", ")}. Licence features are managed by WebCraft; secret keys stay server-side.`);
  if (!Object.keys(clean).length) throw new PortalError(400, "No settings to save.");
  // Within licence: a feature-gated setting needs that feature granted.
  const licence = await licenceSummary(clientKey);
  const featureOn = new Map(licence.features.map((f) => [f.key, f.value === true]));
  for (const k of Object.keys(clean)) {
    const required = SETTING_FEATURE_REQUIREMENTS[k];
    if (required && featureOn.get(required) !== true)
      throw new PortalError(403, `"${k}" needs the "${required}" licence feature, which WebCraft has not granted for this client.`);
  }
  // Settings-master rule: WebCraft-site client + no verified site admin
  // login => refuse (403, audited); with site admin login, write through
  // to the site's SiteSettings instead of a chatbot override.
  const connection = await getSettingsConnection(clientKey, { shopJwt: shopJwt || undefined, probe: false });
  if (!connection.editable) {
    void audit({ clientKey, actorType: "portal", action: "settings.save.refused.site-master", metadata: { keys: Object.keys(clean), masterReason: connection.masterReason } });
    throw new PortalError(403, `${connection.line} ${connection.howToEnable || ""}`.trim());
  }
  if (connection.saveTarget === "site" && shopJwt) {
    await SettingsService.writeThroughToShop(shopJwt, SettingsService.sanitiseIncomingValues(clean), connection.siteBaseUrl || undefined);
    return portalSettings(clientKey, shopJwt);
  }
  const sanitised = sanitiseClientOverrides(Object.fromEntries(Object.entries(clean).filter(([, v]) => v !== "" && v !== null && v !== undefined)));
  const cleared = Object.entries(clean).filter(([, v]) => v === "" || v === null || v === undefined).map(([k]) => k);
  // T-01: write the per-client ChatbotSetting rows…
  await SettingsService.saveDbOverrides({ ...sanitised, ...Object.fromEntries(cleared.map((k) => [k, ""])) } as Record<string, unknown>, clientKey);
  // …and keep the legacy config.settings overlay in sync so it can never
  // shadow a portal edit (developer console reads the same values).
  try {
    const row: any = await prisma.clientConfig.findUnique({ where: { clientKey } });
    if (row) {
      const cfg = (row.config && typeof row.config === "object" ? row.config : {}) as Record<string, any>;
      const settings = { ...sanitiseClientOverrides(cfg.settings), ...sanitised };
      for (const k of cleared) delete settings[k];
      await prisma.clientConfig.update({ where: { clientKey }, data: { config: { ...cfg, settings } as any } });
      invalidateClientOverrides(clientKey);
    }
  } catch { /* ChatbotSetting rows above are the source of truth */ }
  return portalSettings(clientKey, shopJwt);
}

/* ── channels + install (P-05) ──────────────────────────────────────────── */
const SECRET_CONFIG_KEYS = /token|secret|password|api[_-]?key/i;
export async function channelsStatus(clientKey: string) {
  const [rows, licence] = await Promise.all([
    safe(() => db.channelConfig.findMany({ where: { clientKey }, orderBy: { channel: "asc" } }), [] as any[]),
    licenceSummary(clientKey),
  ]);
  const featureOn = new Map(licence.features.map((f) => [f.key, f.value === true]));
  return {
    channels: rows.map((r: any) => ({
      id: String(r.id), channel: r.channel, externalId: r.externalId, status: r.status,
      hasToken: !!r.tokenEncrypted, // never the token itself
      config: Object.fromEntries(Object.entries((r.config || {}) as Record<string, unknown>).filter(([k]) => !SECRET_CONFIG_KEYS.test(k))),
      lastCheckedAt: r.lastCheckedAt ? new Date(r.lastCheckedAt).toISOString() : null,
      lastError: r.lastError || null,
      updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : undefined,
    })),
    licensed: { facebook: featureOn.get("chatbotMessenger") === true, whatsapp: featureOn.get("whatsappChannel") === true },
  };
}

export function installSnippet(clientKey: string, baseUrl: string) {
  return buildInstallSnippet(clientKey, baseUrl);
}
export { SETTING_KEYS };
