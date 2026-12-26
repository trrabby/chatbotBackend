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
export interface ParentLicenceSource { projectId?: string | null; projectName?: string | null }
export interface LicenseBookkeeping { managedBy?: "webcraft" | "manual" | "owner"; licenceKeySource?: string; billing?: Record<string, unknown>; lastIgnoredFields?: string[]; lastSyncedAt?: string; lastSyncSource?: "PUSH" | "MANUAL"; planType?: string | null; tier?: string | null; syncError?: string | null; syncErrorAt?: string | null; policy?: Partial<LicensePolicy>; webcraftKeyHash?: string;
  /** Insider only: flat features from the last parent licence push that carried
   *  any, kept as a read-only snapshot for parentLicence.chatbotFeature. Never
   *  applied to the owner-managed features/cap. Absent = unknown (no such push
   *  captured yet, e.g. pushes from before this field existed). */
  parentFeatures?: FeatureMap;
  /** Insider only: parent project identity from the push (see parseSyncBody). */
  parentSource?: ParentLicenceSource }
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

/* ── Parent licence summary (insider/embedded clients only) ─────────────────────────────────────
 * One contract for the portal licenceSummary and the dev ClientView. A parent
 * licence exists ONLY for embedded (insider) clients, where the chatbot is a
 * feature inside a parent product project's licence. Outsider (own WebCraft
 * project) and admin-only clients are explicitly not-applicable — their own
 * status/expiry/push data is never presented as a parent licence. */
export type ParentLicenceDisplayStatus =
  | "active" | "suspended" | "expired" | "cancelled" | "past-due" | "trial"
  | "not-connected" | "not-applicable";
export interface ParentLicenceSummary {
  applicable: boolean;
  isInsider: boolean;
  /** Insider AND a parent licence key hash is bound. */
  hasParentLicence: boolean;
  /** Parent licence key bound (insider only; outsider own-key does not count). */
  keyBound: boolean;
  /** From the captured pushed parent features: true/false once a push carrying
   *  flat features was captured, null = unknown (not applicable, or no such
   *  push captured yet). */
  chatbotFeature: boolean | null;
  /** Raw pushed licence status (e.g. ACTIVE), null when not applicable. */
  status: string | null;
  displayStatus: ParentLicenceDisplayStatus;
  /** Effective licence mode/reason (OPEN|LICENSED|LOCKED / lock reason). */
  mode: LicenseMode | null;
  reason: LockReason | null;
  validUntil: string | null;
  expired: boolean;
  /** Signed whole days to validUntil (ceil); negative once past it, null = no date. */
  daysRemaining: number | null;
  source: {
    type: "parent-project" | "own-project" | "admin-only";
    projectId: string | null;
    projectName: string | null;
    businessType: string | null;
    domain: string | null;
  };
  lastPushAt: string | null;
  lastPushSource: string | null;
  syncError: string | null;
  renewalGuidance: { action: string; text: string };
}
export function parentLicenceSummary(
  row: (LicenseRowLike & Record<string, any>) | null | undefined,
  commander: string,
  eff?: EffectiveLicense | null,
  now = Date.now(),
): ParentLicenceSummary {
  const isInsider = commander === "embedded";
  const sourceType = isInsider ? "parent-project" as const
    : commander === "admin-only" ? "admin-only" as const : "own-project" as const;
  if (!isInsider || !row) {
    return {
      applicable: false, isInsider, hasParentLicence: false, keyBound: false,
      chatbotFeature: null, status: null, displayStatus: "not-applicable",
      mode: null, reason: null, validUntil: null, expired: false, daysRemaining: null,
      source: { type: sourceType, projectId: null, projectName: null, businessType: null, domain: null },
      lastPushAt: null, lastPushSource: null, syncError: null,
      renewalGuidance: { action: "not-applicable", text: sourceType === "admin-only"
        ? "No parent licence — this client is managed in the Owner Console."
        : "No parent licence — this is a standalone chatbot licence on its own WebCraft project." },
    };
  }
  const bk = bookkeepingOf(row);
  const e = eff ?? resolveEffective(row, now);
  const keyBound = !!bk.webcraftKeyHash;
  const status = row.licenseStatus ? String(row.licenseStatus).toUpperCase() : null;
  const vu = e.validUntil ? new Date(e.validUntil) : null;
  const vuMs = vu && !Number.isNaN(vu.getTime()) ? vu.getTime() : null;
  const expired = status === "EXPIRED" || (vuMs !== null && vuMs <= now);
  const daysRemaining = vuMs === null ? null : Math.ceil((vuMs - now) / 86_400_000) + 0; // +0 normalises -0
  const lastPushAt = bk.lastSyncedAt ?? null;
  const parentFeatures = bk.parentFeatures && typeof bk.parentFeatures === "object" && !Array.isArray(bk.parentFeatures)
    ? bk.parentFeatures : null;
  const chatbotFeature = parentFeatures ? parentFeatures.chatbot === true : null;
  let displayStatus: ParentLicenceDisplayStatus;
  if (!keyBound || !lastPushAt) displayStatus = "not-connected";
  else if (status === "SUSPENDED") displayStatus = "suspended";
  else if (status === "CANCELLED") displayStatus = "cancelled";
  else if (status === "PAST_DUE") displayStatus = "past-due"; // grace: licensed even past validUntil
  else if (status === "EXPIRED" || (vuMs !== null && vuMs <= now)) displayStatus = "expired";
  else if (status === "TRIAL") displayStatus = "trial";
  else if (status === "ACTIVE") displayStatus = "active";
  else displayStatus = "suspended"; // unknown legacy status fails closed, like resolveEffective
  const cfg: Record<string, any> = row.config && typeof row.config === "object" ? row.config : {};
  const guidance = ((): { action: string; text: string } => {
    let g: { action: string; text: string };
    if (displayStatus === "not-connected")
      g = { action: "connect-parent-licence", text: keyBound
        ? "Parent licence key is bound but no push has arrived yet — Save & Push the parent product licence in WebCraft to connect it."
        : "Bind the parent product project's licence key, then Save & Push that licence in WebCraft to connect it." };
    else if (displayStatus === "suspended")
      g = { action: "resolve-suspension", text: "Parent licence is suspended — resolve it in WebCraft, then Save & Push to restore the chatbot." };
    else if (displayStatus === "expired")
      g = { action: "renew-parent-licence", text: "Parent licence has expired — renew the parent product licence in WebCraft, then Save & Push." };
    else if (displayStatus === "cancelled")
      g = { action: "renew-parent-licence", text: "Parent licence is cancelled — renew or reactivate the parent product licence in WebCraft, then Save & Push." };
    else if (displayStatus === "past-due")
      g = { action: "renew-parent-licence", text: "Parent licence payment is past due (grace period) — renew it in WebCraft, then Save & Push before it locks." };
    else if (chatbotFeature === false)
      g = { action: "enable-chatbot-feature", text: "The chatbot feature is off on the parent product licence — enable it in WebCraft, then Save & Push." };
    else if (daysRemaining !== null && daysRemaining <= 30)
      g = { action: "renew-parent-licence", text: `Parent licence ${displayStatus === "trial" ? "trial " : ""}ends in ${daysRemaining} day${daysRemaining === 1 ? "" : "s"} — renew it in WebCraft before then.` };
    else
      g = { action: "none", text: e.validUntil
        ? `Parent licence is ${displayStatus}; renew it in WebCraft before ${e.validUntil.slice(0, 10)}.`
        : `Parent licence is ${displayStatus} with no expiry date pushed.` };
    if (chatbotFeature === false && g.action !== "enable-chatbot-feature")
      g = { ...g, text: `${g.text} Also enable the chatbot feature on the parent licence.` };
    if (bk.syncError)
      g = { ...g, text: `${g.text} The last licence push failed (${bk.syncError}) — fix it and Save & Push again.` };
    return g;
  })();
  return {
    applicable: true, isInsider: true, hasParentLicence: keyBound, keyBound,
    chatbotFeature, status, displayStatus,
    mode: e.mode, reason: e.reason, validUntil: e.validUntil, expired, daysRemaining,
    source: {
      type: "parent-project",
      projectId: bk.parentSource?.projectId || (row.webcraftProjectId ? String(row.webcraftProjectId) : null),
      projectName: bk.parentSource?.projectName || null,
      businessType: row.businessType || cfg.businessType || null,
      domain: (Array.isArray(row.allowedDomains) && row.allowedDomains[0]) || cfg.domain || null,
    },
    lastPushAt, lastPushSource: bk.lastSyncSource ?? null, syncError: bk.syncError ?? null,
    renewalGuidance: guidance,
  };
}

/* ── WebCraft payload validation (same shape the store accepts) ─────────────────────────────────── */
export class LicenseSyncError extends Error { constructor(public status: number, message: string, public code: string = "LICENCE_SYNC_INVALID") { super(message); } }
/** Parent project identity a push may carry (insider): stored in licence
 *  bookkeeping as parentSource, never treated as flat features. */
export const PARENT_SOURCE_KEYS = ["parentProjectId", "parentProjectName", "projectId", "projectName", "productName"] as const;
const RESERVED = new Set(["status", "planType", "tier", "validUntil", "clientKey", "shopName", "shopApiBaseUrl", ...PARENT_SOURCE_KEYS, ...POLICY_KEYS]);
/** Owner-managed split (locked 17 Dec): a WebCraft push applies ONLY
 *  status/billing/expiry/renewal/suspend/policy. Feature flags, the monthly
 *  cap, domain, rate limit and shop identity are OWNER fields (Owner Portal)
 *  and are never overwritten by a push — they are parsed only so the push
 *  response/audit can report them as ignored. On a brand-new auto-provisioned
 *  row (no owner record yet) pushed features seed the row once. */
export const OWNER_FIELDS = new Set(["domain", "allowedDomains", "rateLimit", "rateLimitPerMin", "monthlyCap", "monthlyMessageCap", "features", "businessType", "name"]);
const BILLING_KEYS = new Set(["billingStatus", "billingCycle", "amount", "currency", "invoiceId", "invoiceStatus", "paidUntil", "renewalStatus", "nextBillingAt"]);
export interface ParsedSync { status: LicenseStatusValue; planType: string | null; tier: string | null; validUntil: Date | null; features: FeatureMap; policy: LicensePolicy; clientKey?: string; shopName?: string; shopApiBaseUrl?: string; billing: Record<string, unknown>; ignoredFields: string[]; appliedFields: string[];
  /** Parent identity from PARENT_SOURCE_KEYS (first non-empty wins per field);
   *  parentSourceFields = which of those keys the payload carried. */
  parentSource: ParentLicenceSource; parentSourceFields: string[] }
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
  const idStr = (v: unknown, name: string): string | null => {
    if (v === undefined || v === null || v === "") return null;
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
    if (typeof v !== "string" || v.length > 120) throw new LicenseSyncError(400, `${name} must be a string or number up to 120 characters.`);
    return v.trim() || null;
  };
  const parentSourceFields = PARENT_SOURCE_KEYS.filter((k) => b[k] !== undefined);
  const parentSource: ParentLicenceSource = {
    projectId: idStr(b.parentProjectId, "parentProjectId") ?? idStr(b.projectId, "projectId"),
    projectName: str(b.parentProjectName, 160, "parentProjectName")?.trim()
      || str(b.projectName, 160, "projectName")?.trim()
      || str(b.productName, 160, "productName")?.trim() || null,
  };
  const appliedFields = ["status", ...(b.validUntil !== undefined ? ["validUntil"] : []),
    ...(b.planType !== undefined ? ["planType"] : []), ...(b.tier !== undefined ? ["tier"] : []),
    ...POLICY_KEYS.filter((k) => b[k] !== undefined), ...Object.keys(billing), ...parentSourceFields];
  for (const k of POLICY_KEYS) { const v = b[k]; if (v !== undefined && v !== null && !["boolean","number","string"].includes(typeof v)) throw new LicenseSyncError(400, `Policy field "${k}" has an unsupported value type.`); }
  return { status: status as LicenseStatusValue, planType: str(b.planType, 40, "planType"), tier: str(b.tier, 60, "tier"), validUntil, features, policy: normalisePolicy(b),
    clientKey: str(b.clientKey, 120, "clientKey") ?? undefined, shopName: str(b.shopName, 120, "shopName") ?? undefined, shopApiBaseUrl: str(b.shopApiBaseUrl, 300, "shopApiBaseUrl") ?? undefined,
    billing, ignoredFields: [...new Set(ignoredFields)], appliedFields, parentSource, parentSourceFields };
}
