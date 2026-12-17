/**
 * V5.4 — the EFFECTIVE licence of a chatbot client, with exactly the semantics of the store's LicenseService
 * (store backend: modules/License/license.service.ts), so one WebCraft push means the same thing in both places:
 *
 *   never synced (WebCraft-managed)  → LOCKED / UNSYNCED   (CHATBOT_LOCK_UNTIL_FIRST_SYNC, default true — like the store's LOCK_ALL_UNTIL_FIRST_SYNC)
 *   SUSPENDED                        → LOCKED / SUSPENDED
 *   EXPIRED                          → LOCKED / EXPIRED
 *   validUntil in the past           → LOCKED / EXPIRED (CANCELLED if the status is CANCELLED)
 *   PAST_DUE                         → still LICENSED (grace period, on purpose — the store does the same)
 *   CANCELLED with a FUTURE validUntil → LICENSED until that date (the period already paid for)
 *   CANCELLED with NO validUntil     → LOCKED / CANCELLED   (the one deliberate difference: the store keeps this open forever)
 *   otherwise                        → LICENSED, features map applies; a feature is ON only when its key is present and === true.
 */
export type FeatureValue = boolean | number | string | null;
export type FeatureMap = Record<string, FeatureValue>;
export type LicenseMode = "OPEN" | "LICENSED" | "LOCKED";
export type LockReason = "UNSYNCED" | "SUSPENDED" | "EXPIRED" | "CANCELLED";
export const LICENSE_STATUS_VALUES = ["TRIAL", "ACTIVE", "PAST_DUE", "SUSPENDED", "CANCELLED", "EXPIRED"] as const;
export type LicenseStatusValue = (typeof LICENSE_STATUS_VALUES)[number];

export interface LicensePolicy {
  showLicenseNoticeOnFrontend: boolean; isUnlicensedFeaturesHidden: boolean;
  licenseNoticeTitle: string | null; licenseNoticeMessage: string | null;
  pricingBasis: string | null; customDomainEnabled: boolean;
  lockBehaviour: "FULL_LOCK" | "READ_ONLY" | "NOTICE_ONLY"; gracePeriodDays: number | null;
  renewalUrl: string | null; supportContactOverride: string | null;
  allowDataExportWhenLocked: boolean; showPoweredByBranding: boolean;
  maintenanceMode: boolean; maintenanceMessage: string | null; noticeLanguage: "bn" | "en" | null;
  provisional: boolean; provisionalValidUntil: string | null;
}
export const POLICY_DEFAULTS: LicensePolicy = {
  showLicenseNoticeOnFrontend: true, isUnlicensedFeaturesHidden: false,
  licenseNoticeTitle: null, licenseNoticeMessage: null, pricingBasis: null, customDomainEnabled: false,
  lockBehaviour: "FULL_LOCK", gracePeriodDays: null, renewalUrl: null, supportContactOverride: null,
  allowDataExportWhenLocked: false, showPoweredByBranding: true,
  maintenanceMode: false, maintenanceMessage: null, noticeLanguage: null,
  provisional: false, provisionalValidUntil: null,
};
export const POLICY_KEYS = Object.keys(POLICY_DEFAULTS) as (keyof LicensePolicy)[];
export function normalisePolicy(raw: unknown): LicensePolicy {
  const r = (raw && typeof raw === "object" && !Array.isArray(raw)) ? raw as Record<string, unknown> : {};
  const bool = (k: keyof LicensePolicy) => typeof r[k] === "boolean" ? r[k] as boolean : POLICY_DEFAULTS[k] as boolean;
  const str = (k: keyof LicensePolicy) => typeof r[k] === "string" && (r[k] as string).trim() ? String(r[k]).slice(0, 2000) : null;
  const lb = String(r.lockBehaviour || "").toUpperCase();
  const nl = String(r.noticeLanguage || "").toLowerCase();
  return {
    showLicenseNoticeOnFrontend: bool("showLicenseNoticeOnFrontend"), isUnlicensedFeaturesHidden: bool("isUnlicensedFeaturesHidden"),
    licenseNoticeTitle: str("licenseNoticeTitle"), licenseNoticeMessage: str("licenseNoticeMessage"),
    pricingBasis: str("pricingBasis"), customDomainEnabled: bool("customDomainEnabled"),
    lockBehaviour: lb === "READ_ONLY" || lb === "NOTICE_ONLY" ? lb : "FULL_LOCK",
    gracePeriodDays: typeof r.gracePeriodDays === "number" && Number.isFinite(r.gracePeriodDays) ? Math.floor(r.gracePeriodDays) : null,
    renewalUrl: str("renewalUrl"), supportContactOverride: str("supportContactOverride"),
    allowDataExportWhenLocked: bool("allowDataExportWhenLocked"), showPoweredByBranding: bool("showPoweredByBranding"),
    maintenanceMode: bool("maintenanceMode"), maintenanceMessage: str("maintenanceMessage"),
    noticeLanguage: nl === "bn" || nl === "en" ? nl : null,
    provisional: bool("provisional"), provisionalValidUntil: str("provisionalValidUntil"),
  };
}
export interface LicenseBookkeeping { managedBy?: "webcraft" | "manual" | "owner"; licenceKeySource?: string; billing?: Record<string, unknown>; lastIgnoredFields?: string[]; lastSyncedAt?: string; lastSyncSource?: "PUSH" | "MANUAL"; planType?: string | null; tier?: string | null; syncError?: string | null; syncErrorAt?: string | null; policy?: Partial<LicensePolicy>; webcraftKeyHash?: string }
export interface LicenseRowLike { licenseStatus?: string | null; validUntil?: Date | string | null; features?: unknown; config?: unknown }
export interface EffectiveLicense {
  mode: LicenseMode; reason: LockReason | null; status: string | null; validUntil: string | null; features: FeatureMap;
  managedBy: "webcraft" | "manual" | "owner" | "env"; planType: string | null; tier: string | null; lastSyncedAt: string | null; lastSyncSource: string | null; syncError: string | null;
  policy: LicensePolicy;
}
export const lockUntilFirstSync = (): boolean => String(process.env.CHATBOT_LOCK_UNTIL_FIRST_SYNC ?? "true").toLowerCase() !== "false";
export const bookkeepingOf = (row: LicenseRowLike | null | undefined): LicenseBookkeeping => {
  const c = row?.config; const l = c && typeof c === "object" ? (c as any).license : null;
  return l && typeof l === "object" ? (l as LicenseBookkeeping) : {};
};
export const toFeatureMap = (v: unknown): FeatureMap => (v && typeof v === "object" && !Array.isArray(v) ? (v as FeatureMap) : {});

export function resolveEffective(row: LicenseRowLike | null | undefined, now = Date.now()): EffectiveLicense {
  const bk = bookkeepingOf(row);
  const status = row?.licenseStatus ? String(row.licenseStatus).toUpperCase() : null;
  const vu = row?.validUntil ? new Date(row.validUntil as any) : null;
  const base = {
    status, validUntil: vu && !Number.isNaN(vu.getTime()) ? vu.toISOString() : null,
    managedBy: (bk.managedBy === "webcraft" ? "webcraft" : bk.managedBy === "owner" ? "owner" : "manual") as "webcraft" | "manual" | "owner", planType: bk.planType ?? null, tier: bk.tier ?? null,
    lastSyncedAt: bk.lastSyncedAt ?? null, lastSyncSource: bk.lastSyncSource ?? null, syncError: bk.syncError ?? null,
    policy: normalisePolicy({ ...(bk.policy || {}), ...Object.fromEntries(POLICY_KEYS.filter(k => row?.features && typeof row.features === "object" && k in (row.features as any)).map(k => [k, (row!.features as any)[k]])) }),
  };
  if (!row) return { ...base, mode: "LOCKED", reason: "UNSYNCED", features: {} };
  if (bk.managedBy === "webcraft" && !bk.lastSyncedAt && lockUntilFirstSync()) return { ...base, mode: "LOCKED", reason: "UNSYNCED", features: {} };
  const expired = !!vu && !Number.isNaN(vu.getTime()) && vu.getTime() <= now;
  let reason: LockReason | null = null;
  if (status === "SUSPENDED") reason = "SUSPENDED";
  else if (status === "EXPIRED") reason = "EXPIRED";
  else if (expired && status !== "PAST_DUE") reason = status === "CANCELLED" ? "CANCELLED" : "EXPIRED"; // V5.5 contract: PAST_DUE = grace, stays licensed even though validUntil is past
  else if (status === "CANCELLED" && !vu) reason = "CANCELLED";
  else if (status && !(LICENSE_STATUS_VALUES as readonly string[]).includes(status)) reason = "SUSPENDED";   // unknown legacy value: fail closed
  // PAST_DUE stays LICENSED on purpose (grace period)
  if (reason) { const lf = { ...toFeatureMap(row.features) }; for (const k of POLICY_KEYS) delete lf[k]; return { ...base, mode: "LOCKED", reason, features: lf }; } // map kept for drift/admin; isFeatureOn still blocks when LOCKED
  const feats = { ...toFeatureMap(row.features) }; for (const k of POLICY_KEYS) delete feats[k];
  return { ...base, mode: "LICENSED", reason: null, features: feats };
}
export const isFeatureOn = (eff: EffectiveLicense, key: string): boolean => (eff.mode === "OPEN" ? true : eff.mode === "LOCKED" ? false : eff.features[key] === true);

/** Monthly chat-message cap. null = unlimited. Key absent / null / negative = unlimited (existing clients keep working);
 *  a number >= 0 is a hard cap (0 = chat blocked). LOCKED = 0. */
export const MESSAGE_CAP_KEY = "chatbotMonthlyMessages";
export function messageCapOf(eff: EffectiveLicense): number | null {
  if (eff.mode === "LOCKED") return 0;
  if (eff.mode === "OPEN") return null;
  const v = eff.features[MESSAGE_CAP_KEY];
  if (v === undefined || v === null) return null;
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/* ── WebCraft payload validation (same shape the store accepts) ─────────────────────────────────── */
export class LicenseSyncError extends Error { constructor(public status: number, message: string, public code: string = "LICENCE_SYNC_INVALID") { super(message); } }
const RESERVED = new Set(["status", "planType", "tier", "validUntil", "clientKey", "shopName", "shopApiBaseUrl", ...POLICY_KEYS]);
/** Owner-managed split (locked 17 Dec): a WebCraft push applies ONLY
 *  status/billing/expiry/renewal/suspend/policy. Feature flags, the monthly
 *  cap, domain, rate limit and shop identity are OWNER fields (Owner Portal)
 *  and are never overwritten by a push — they are parsed only so the push
 *  response/audit can report them as ignored. On a brand-new auto-provisioned
 *  row (no owner record yet) pushed features seed the row once. */
export const OWNER_FIELDS = new Set(["domain", "allowedDomains", "rateLimit", "rateLimitPerMin", "monthlyCap", "monthlyMessageCap", "features", "businessType", "name"]);
const BILLING_KEYS = new Set(["billingStatus", "billingCycle", "amount", "currency", "invoiceId", "invoiceStatus", "paidUntil", "renewalStatus", "nextBillingAt"]);
export interface ParsedSync { status: LicenseStatusValue; planType: string | null; tier: string | null; validUntil: Date | null; features: FeatureMap; policy: LicensePolicy; clientKey?: string; shopName?: string; shopApiBaseUrl?: string; billing: Record<string, unknown>; ignoredFields: string[]; appliedFields: string[] }
export function parseSyncBody(body: unknown): ParsedSync {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new LicenseSyncError(400, "Body must be a JSON object.", "LICENCE_BODY_INVALID");
  const b = body as Record<string, unknown>;
  const status = String(b.status ?? "").toUpperCase();
  if (!(LICENSE_STATUS_VALUES as readonly string[]).includes(status)) throw new LicenseSyncError(400, `status must be one of ${LICENSE_STATUS_VALUES.join(", ")}.`, "LICENCE_STATUS_INVALID");
  let validUntil: Date | null = null;
  if (b.validUntil !== undefined && b.validUntil !== null && b.validUntil !== "") {
    const s = String(b.validUntil); const d = new Date(s);
    if (!/^\d{4}-\d{2}-\d{2}T/.test(s) || Number.isNaN(d.getTime())) throw new LicenseSyncError(400, "validUntil must be an ISO datetime (e.g. 2027-01-31T23:59:59Z) or null.", "LICENCE_VALID_UNTIL_INVALID");
    validUntil = d;
  }
  const str = (v: unknown, max: number, name: string): string | null => { if (v === undefined || v === null || v === "") return null; if (typeof v !== "string" || v.length > max) throw new LicenseSyncError(400, `${name} must be a string up to ${max} characters.`); return v; };
  const features: FeatureMap = {};
  const billing: Record<string, unknown> = {};
  const ignoredFields: string[] = [];
  for (const [k, v] of Object.entries(b)) {
    if (RESERVED.has(k)) {
      if (k === "shopName" || k === "shopApiBaseUrl") ignoredFields.push(k); // owner identity, never push-overwritten on existing clients
      continue;
    }
    if (OWNER_FIELDS.has(k)) { ignoredFields.push(k); continue; }
    if (BILLING_KEYS.has(k)) {
      if (v === null || ["boolean", "number", "string"].includes(typeof v)) billing[k] = v;
      else throw new LicenseSyncError(400, `Billing field "${k}" has an unsupported value type.`, "LICENCE_BILLING_INVALID");
      continue;
    }
    // Flat feature flag: owner-managed, so a push never applies it to an
    // existing client (seed-only on auto-provision create, see sync).
    if (v === null || ["boolean", "number", "string"].includes(typeof v)) { features[k] = v as FeatureValue; ignoredFields.push(k); }
    else throw new LicenseSyncError(400, `Feature "${k}" has an unsupported value type.`, "LICENCE_FEATURE_INVALID");   // same rule as the store
  }
  const appliedFields = ["status", ...(b.validUntil !== undefined ? ["validUntil"] : []),
    ...(b.planType !== undefined ? ["planType"] : []), ...(b.tier !== undefined ? ["tier"] : []),
    ...POLICY_KEYS.filter((k) => b[k] !== undefined), ...Object.keys(billing)];
  for (const k of POLICY_KEYS) { const v = b[k]; if (v !== undefined && v !== null && !["boolean","number","string"].includes(typeof v)) throw new LicenseSyncError(400, `Policy field "${k}" has an unsupported value type.`); }
  return { status: status as LicenseStatusValue, planType: str(b.planType, 40, "planType"), tier: str(b.tier, 60, "tier"), validUntil, features, policy: normalisePolicy(b),
    clientKey: str(b.clientKey, 120, "clientKey") ?? undefined, shopName: str(b.shopName, 120, "shopName") ?? undefined, shopApiBaseUrl: str(b.shopApiBaseUrl, 300, "shopApiBaseUrl") ?? undefined,
    billing, ignoredFields: [...new Set(ignoredFields)], appliedFields };
}
