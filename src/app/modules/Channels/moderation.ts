/**
 * Phase 5 (row 89) — Facebook Page comment moderation, per client.
 *
 * Rules (dashboard settings, client scope in chatbot_settings, platform
 * rows are defaults; registry entries in settings.registry):
 *   fb_moderation_spam_mode / _abuse_mode / _link_mode / _phone_mode /
 *   _competitor_mode   each: off | approval | hide | delete  (default off)
 *   fb_moderation_competitor_words / _spam_words / _abuse_words
 *                      comma/newline lists the client maintains.
 * Detection is deterministic (no AI guess): link + phone patterns,
 * competitor/custom word lists, a small abuse list, spam signals
 * (promo phrases, hashtag/mention floods, repeated text). A link to the
 * client's own allowed domain is never flagged. Complaints are NOT
 * abuse ("fraud/scam/refund" stay for the human-priority reply path).
 *
 * Action: strongest matched mode wins (delete > hide > approval).
 * approval = queue row, comment stays visible, no auto-reply until a
 * human decides. hide/delete call Graph (POST {is_hidden:true} /
 * DELETE /{comment-id}); failure leaves the row `failed` with the Graph
 * error for retry — never reported as done. Every transition writes an
 * audit row + the queue row itself (comment, rules, mode, actor).
 * Restore = unhide (POST {is_hidden:false}); a deleted comment cannot
 * be restored (Meta has no undelete) and the API says so (409).
 *
 * Real Page use needs pages_manage_engagement + Meta App Review; until
 * then Graph errors surface honestly in the queue. Licence keys: none
 * (rides the existing chatbotMessenger feature).
 */
import { prisma } from "../../../shared/prisma";
import { AppError } from "../../../shared/AppError";
import { audit } from "../Platform/platform.audit";
import { graphRequest } from "./graph";
import { channelToken, findChannelByExternal } from "./store";
import { fbConfig, isFbConfigured } from "../Facebook/facebook.config";

const db = prisma as any;

export type ModerationMode = "off" | "approval" | "hide" | "delete";
export type ModerationRule = "spam" | "abuse" | "link" | "phone" | "competitor";
export const MODERATION_RULES: ModerationRule[] = ["spam", "abuse", "link", "phone", "competitor"];
export const MODERATION_MODES: ModerationMode[] = ["off", "approval", "hide", "delete"];

export interface ModerationSettings {
  modes: Record<ModerationRule, ModerationMode>;
  competitorWords: string[];
  spamWords: string[];
  abuseWords: string[];
}
export const modeKey = (rule: ModerationRule): string => `fb_moderation_${rule}_mode`;
const WORD_KEYS = {
  competitorWords: "fb_moderation_competitor_words",
  spamWords: "fb_moderation_spam_words",
  abuseWords: "fb_moderation_abuse_words",
} as const;

export const parseWordList = (v: unknown): string[] =>
  (Array.isArray(v) ? v.map(String) : String(v || "").split(/[\n,;]+/))
    .map((s) => s.trim().toLowerCase()).filter(Boolean).slice(0, 200);

const asMode = (v: unknown): ModerationMode =>
  MODERATION_MODES.includes(String(v || "").toLowerCase() as ModerationMode)
    ? String(v).toLowerCase() as ModerationMode : "off";

export function normaliseModerationSettings(raw: Record<string, unknown> = {}): ModerationSettings {
  const modes = {} as Record<ModerationRule, ModerationMode>;
  for (const rule of MODERATION_RULES)
    modes[rule] = asMode(raw[modeKey(rule)] ?? (raw.modes as any)?.[rule]);
  return {
    modes,
    competitorWords: parseWordList(raw[WORD_KEYS.competitorWords] ?? raw.competitorWords),
    spamWords: parseWordList(raw[WORD_KEYS.spamWords] ?? raw.spamWords),
    abuseWords: parseWordList(raw[WORD_KEYS.abuseWords] ?? raw.abuseWords),
  };
}

/** Client rows win over platform defaults; missing = off/empty. */
export async function getModerationSettings(clientKey: string): Promise<ModerationSettings> {
  const keys = [...MODERATION_RULES.map(modeKey), ...Object.values(WORD_KEYS)];
  const [platform, client] = await Promise.all([
    db.chatbotSetting.findMany({ where: { clientKey: "platform", key: { in: keys } } }).catch(() => []),
    db.chatbotSetting.findMany({ where: { clientKey, key: { in: keys } } }).catch(() => []),
  ]);
  const raw: Record<string, unknown> = {};
  for (const r of [...platform, ...client]) raw[r.key] = r.value;
  return normaliseModerationSettings(raw);
}

export async function saveModerationSettings(
  clientKey: string, input: Record<string, unknown>,
  actor: { actorType: "owner" | "portal" | "developer" | "admin"; actorId?: string | null },
): Promise<ModerationSettings> {
  // Validate strictly: an unknown mode is a classified 400, never stored.
  const modesIn = (input.modes && typeof input.modes === "object" ? input.modes : {}) as Record<string, unknown>;
  for (const rule of MODERATION_RULES) {
    const v = input[modeKey(rule)] ?? modesIn[rule];
    if (v !== undefined && !MODERATION_MODES.includes(String(v).toLowerCase() as ModerationMode))
      throw new AppError(400, `${modeKey(rule)} must be one of: ${MODERATION_MODES.join(", ")}.`);
  }
  const next = normaliseModerationSettings(input);
  const rows: [string, string][] = [
    ...MODERATION_RULES.map((r) => [modeKey(r), next.modes[r]] as [string, string]),
    [WORD_KEYS.competitorWords, next.competitorWords.join("\n")],
    [WORD_KEYS.spamWords, next.spamWords.join("\n")],
    [WORD_KEYS.abuseWords, next.abuseWords.join("\n")],
  ];
  for (const [key, value] of rows) {
    await db.chatbotSetting.upsert({
      where: { clientKey_key: { clientKey, key } },
      create: { clientKey, key, value, source: "moderation", updatedBy: actor.actorId || actor.actorType },
      update: { value, source: "moderation", updatedBy: actor.actorId || actor.actorType },
    });
  }
  void audit({ clientKey, actorType: actor.actorType, actorId: actor.actorId || null,
    action: "fb.moderation.settings", entity: "fb_moderation",
    metadata: { modes: next.modes, competitorWords: next.competitorWords.length } });
  return next;
}

/* ── detection (pure) ─────────────────────────────────────────────────── */
const LINK_RE = /(https?:\/\/|www\.)[^\s]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(com|net|org|info|xyz|top|shop|store|online|site|link|click|bd|io|me|co)(\/[^\s]*)?/i;
// BD mobile (01…/8801…/+8801…) with optional separators, or intl +<10-15 digits>.
const PHONE_RE = /(?:\+?880|0)1[3-9](?:[\s-]*\d){8}\b|\+\d(?:[\s-]*\d){9,14}\b/;
const SPAM_PHRASES = [
  "earn money", "make money online", "free gift", "free recharge", "inbox me",
  "whatsapp me", "telegram me", "join my group", "click here", "limited offer!!!",
  "টাকা আয়", "ফ্রি গিফট", "ইনবক্স করুন", "জয়েন করুন",
];
const ABUSE_WORDS = [
  "idiot", "stupid", "moron", "loser", "shut up", "hate you", "kill yourself",
  "বোকা", "গাধা", "শালা", "হারামজাদা",
];

export interface ModerationMatch { rule: ModerationRule; mode: ModerationMode; evidence: string }

const containsWord = (text: string, word: string): boolean => {
  if (!word) return false;
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}])${esc}([^\\p{L}\\p{N}]|$)`, "iu").test(text);
};

export function detectModerationMatches(
  message: string, settings: ModerationSettings, ownDomains: string[] = [],
): ModerationMatch[] {
  const text = String(message || "");
  const lower = text.toLowerCase();
  const matches: ModerationMatch[] = [];
  const add = (rule: ModerationRule, evidence: string) => {
    if (settings.modes[rule] !== "off" && !matches.some((m) => m.rule === rule))
      matches.push({ rule, mode: settings.modes[rule], evidence: evidence.slice(0, 120) });
  };

  const link = text.match(LINK_RE);
  if (link) {
    const host = link[0].toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];
    const own = ownDomains.map((d) => String(d).toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0])
      .some((d) => d && (host === d || host.endsWith(`.${d}`)));
    if (!own) add("link", link[0]);
  }
  const phone = text.match(PHONE_RE);
  if (phone) add("phone", phone[0]);

  for (const w of settings.competitorWords) if (containsWord(lower, w)) { add("competitor", w); break; }
  for (const w of [...ABUSE_WORDS, ...settings.abuseWords]) if (containsWord(lower, w)) { add("abuse", w); break; }

  const spamWord = [...SPAM_PHRASES, ...settings.spamWords].find((w) => lower.includes(w));
  const hashtags = (text.match(/#/g) || []).length;
  const mentions = (text.match(/@/g) || []).length;
  const repeated = /(.)\1{7,}/.test(text) || /\b(\S+)(?:\s+\1){4,}\b/i.test(text);
  if (spamWord) add("spam", spamWord);
  else if (hashtags >= 5) add("spam", `${hashtags} hashtags`);
  else if (mentions >= 5) add("spam", `${mentions} mentions`);
  else if (repeated) add("spam", "repeated text");
  return matches;
}

const MODE_RANK: Record<ModerationMode, number> = { off: 0, approval: 1, hide: 2, delete: 3 };
export const strongestMode = (matches: ModerationMatch[]): ModerationMode =>
  matches.reduce<ModerationMode>((best, m) => (MODE_RANK[m.mode] > MODE_RANK[best] ? m.mode : best), "off");

/* ── Graph executor ───────────────────────────────────────────────────── */
export interface ModerationGraphResult { ok: boolean; status: number; error?: string }
async function graphModerate(
  pageId: string, commentId: string, action: "hide" | "unhide" | "delete",
): Promise<ModerationGraphResult> {
  const row = pageId ? await findChannelByExternal("facebook", pageId).catch(() => null) : null;
  const token = channelToken(row) || (isFbConfigured() && (!pageId || pageId === fbConfig.pageId) ? fbConfig.pageAccessToken : null);
  if (!token)
    return { ok: false, status: 0, error: "No Facebook Page token is connected for this comment's Page — reconnect the Page, then retry." };
  const r = action === "delete"
    ? await graphRequest("DELETE", `/${commentId}`, { token })
    : await graphRequest("POST", `/${commentId}`, { token, body: { is_hidden: action === "hide" } });
  if (r.ok) return { ok: true, status: r.status };
  return { ok: false, status: r.status,
    error: String(r.json?.error?.message || `Graph ${action} failed (${r.status || "unreachable"})`).slice(0, 300) };
}

/* ── queue ────────────────────────────────────────────────────────────── */
export const moderationView = (r: any) => ({
  id: String(r.id), clientKey: r.clientKey, pageId: r.pageId, commentId: r.commentId,
  postId: r.postId || null, senderId: r.senderId || null, senderName: r.senderName || null,
  message: r.message, matchedRules: r.matchedRules || [], mode: r.mode, status: r.status,
  action: r.action || null, actorType: r.actorType || null, actorId: r.actorId || null,
  graphStatus: r.graphStatus ?? null, error: r.error || null,
  decidedAt: r.decidedAt ? new Date(r.decidedAt).toISOString() : null,
  decidedBy: r.decidedBy || null,
  createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
  updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
});

async function ownDomainsFor(clientKey: string): Promise<string[]> {
  const row = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  const domains: string[] = Array.isArray(row?.allowedDomains) ? row.allowedDomains.map(String) : [];
  if (row?.shopApiBaseUrl) domains.push(String(row.shopApiBaseUrl));
  return domains;
}

export interface ModerationOutcome {
  matched: ModerationMatch[];
  mode: ModerationMode;
  /** true = caller must NOT auto-reply (queued/hidden/deleted/failed-action) */
  suppressReply: boolean;
  row?: ReturnType<typeof moderationView>;
}

/**
 * Evaluate one incoming Page comment. No match / all off -> suppressReply
 * false and no row. Otherwise a queue row is written first, then the
 * Graph action (hide/delete) is attempted and its real outcome stored.
 */
export async function moderateComment(input: {
  clientKey: string; pageId: string; commentId: string; postId?: string;
  senderId?: string; senderName?: string; message?: string;
}): Promise<ModerationOutcome> {
  const settings = await getModerationSettings(input.clientKey);
  if (MODERATION_RULES.every((r) => settings.modes[r] === "off"))
    return { matched: [], mode: "off", suppressReply: false };
  const matched = detectModerationMatches(input.message || "", settings, await ownDomainsFor(input.clientKey));
  if (!matched.length) return { matched, mode: "off", suppressReply: false };
  const mode = strongestMode(matched);

  const existing = await db.fbCommentModeration.findFirst({
    where: { clientKey: input.clientKey, commentId: input.commentId },
  }).catch(() => null);
  if (existing) return { matched, mode, suppressReply: true, row: moderationView(existing) };

  let row = await db.fbCommentModeration.create({
    data: {
      clientKey: input.clientKey, pageId: input.pageId || "", commentId: input.commentId,
      postId: input.postId || null, senderId: input.senderId || null,
      senderName: input.senderName || null, message: String(input.message || "").slice(0, 2000),
      matchedRules: matched as any, mode,
      status: mode === "approval" ? "pending" : "pending",
      action: mode === "approval" ? "queued" : mode,
      actorType: "system", actorId: "moderation-rule",
    },
  });
  void audit({ clientKey: input.clientKey, actorType: "system", actorId: "moderation-rule",
    action: "fb.moderation.matched", entity: "fb_comment", entityId: input.commentId,
    metadata: { rules: matched.map((m) => m.rule), mode, queueId: row.id } });

  if (mode === "hide" || mode === "delete") {
    const g = await graphModerate(input.pageId, input.commentId, mode);
    row = await db.fbCommentModeration.update({
      where: { id: row.id },
      data: g.ok
        ? { status: mode === "hide" ? "hidden" : "deleted", graphStatus: g.status, error: null, decidedAt: new Date(), decidedBy: "moderation-rule" }
        : { status: "failed", graphStatus: g.status || null, error: g.error || "Graph action failed" },
    }).catch(() => row);
    void audit({ clientKey: input.clientKey, actorType: "system", actorId: "moderation-rule",
      action: g.ok ? `fb.moderation.${mode === "hide" ? "hidden" : "deleted"}` : "fb.moderation.failed",
      entity: "fb_comment", entityId: input.commentId,
      metadata: { mode, graphStatus: g.status, error: g.error || null, queueId: row.id } });
  }
  return { matched, mode, suppressReply: true, row: moderationView(row) };
}

export async function listModerationQueue(
  clientKey: string, status?: string, limit = 100,
): Promise<ReturnType<typeof moderationView>[]> {
  const rows = await db.fbCommentModeration.findMany({
    where: { clientKey, ...(status ? { status } : {}) },
    orderBy: { createdAt: "desc" }, take: Math.min(500, Math.max(1, limit)),
  });
  return rows.map(moderationView);
}

/**
 * Human decision on a queue row: approve (keep visible) | hide | delete |
 * restore (unhide). Graph failures keep the row actionable (failed +
 * error) and throw a classified 502 — success is never faked.
 */
export async function decideModeration(
  clientKey: string, id: string, decision: "approve" | "hide" | "delete" | "restore",
  actor: { actorType: "owner" | "portal" | "developer" | "admin"; actorId?: string | null },
): Promise<ReturnType<typeof moderationView>> {
  const row = await db.fbCommentModeration.findFirst({ where: { id, clientKey } }).catch(() => null);
  if (!row) throw new AppError(404, "Moderation queue item not found for this client.");
  if (row.status === "deleted" && decision !== "delete")
    throw new AppError(409, "This comment was deleted on Facebook. Meta does not allow restoring a deleted comment.");
  if (decision === "restore" && row.status !== "hidden" && row.status !== "failed")
    throw new AppError(409, `Only a hidden comment can be restored (current status: ${row.status}).`);
  if (decision === "approve" && !["pending", "failed"].includes(row.status))
    throw new AppError(409, `Only a pending comment can be approved (current status: ${row.status}). Use restore to unhide a hidden comment.`);

  const finish = async (data: Record<string, unknown>, auditAction: string) => {
    const updated = await db.fbCommentModeration.update({ where: { id: row.id }, data });
    void audit({ clientKey, actorType: actor.actorType, actorId: actor.actorId || null,
      action: auditAction, entity: "fb_comment", entityId: row.commentId,
      metadata: { queueId: row.id, decision, from: row.status, to: data.status } });
    return moderationView(updated);
  };

  if (decision === "approve")
    return finish({ status: "approved", action: "approved", actorType: actor.actorType,
      actorId: actor.actorId || null, decidedAt: new Date(), decidedBy: actor.actorId || actor.actorType, error: null },
      "fb.moderation.approved");

  const graphAction = decision === "restore" ? "unhide" : decision;
  const g = await graphModerate(row.pageId, row.commentId, graphAction);
  if (!g.ok) {
    await db.fbCommentModeration.update({ where: { id: row.id },
      data: { status: row.status === "hidden" && decision === "restore" ? "hidden" : "failed",
        action: decision, graphStatus: g.status || null, error: g.error || "Graph action failed",
        actorType: actor.actorType, actorId: actor.actorId || null } }).catch(() => null);
    void audit({ clientKey, actorType: actor.actorType, actorId: actor.actorId || null,
      action: "fb.moderation.failed", entity: "fb_comment", entityId: row.commentId,
      metadata: { queueId: row.id, decision, graphStatus: g.status, error: g.error || null } });
    throw new AppError(502, `Facebook ${decision} failed: ${g.error || "Graph error"}. The queue item stays actionable — fix the Page connection/permission and retry.`);
  }
  const status = decision === "hide" ? "hidden" : decision === "delete" ? "deleted" : "restored";
  return finish({ status, action: decision, graphStatus: g.status, error: null,
    actorType: actor.actorType, actorId: actor.actorId || null,
    decidedAt: new Date(), decidedBy: actor.actorId || actor.actorType },
    `fb.moderation.${status}`);
}
