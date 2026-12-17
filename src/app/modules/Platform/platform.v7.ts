/**
 * V7 foundation helpers — first real writers for the new schema tables.
 * Every helper is BEST-EFFORT: a missing table (pre-migration deploy),
 * a mocked/absent Prisma delegate, or a DB blip must never break the
 * live path it observes. Existing tables remain the source of truth
 * until a later round migrates reads (see SCHEMA.md).
 */
import { createHash, randomUUID } from "node:crypto";
import { prisma } from "../../../shared/prisma";

const db = (): any => prisma as any;
export const sha256Hex = (input: string | Buffer): string =>
  createHash("sha256").update(input).digest("hex");

/* ── Webhook idempotency (webhook_events, unique provider+eventId) ────── */
export interface WebhookClaim { claimed: boolean; persisted: boolean; id?: string }

/** Claim a webhook delivery once. Duplicate (provider,eventId) → claimed:false.
 *  DB unavailable → claimed:true, persisted:false (fail open: processing a
 *  retry twice is safer than dropping a customer message; in-memory dedupe
 *  in Channels/activity still applies downstream). */
export async function claimWebhookEvent(
  provider: string,
  eventId: string,
  meta: { clientKey?: string; channel?: string; eventType?: string; payload?: unknown } = {},
): Promise<WebhookClaim> {
  try {
    const row = await db().webhookEvent.create({
      data: {
        id: randomUUID(), provider, eventId,
        clientKey: meta.clientKey || null, channel: meta.channel || null,
        eventType: meta.eventType || null, status: "received",
        payload: (meta.payload ?? null) as any,
        payloadHash: meta.payload === undefined ? null : sha256Hex(JSON.stringify(meta.payload)),
      },
    });
    return { claimed: true, persisted: true, id: row?.id };
  } catch (e: any) {
    if (e?.code === "P2002" || /unique/i.test(String(e?.message || ""))) {
      return { claimed: false, persisted: true };
    }
    return { claimed: true, persisted: false };
  }
}

export async function markWebhookEvent(
  provider: string, eventId: string, status: "processed" | "failed", error?: string,
): Promise<void> {
  try {
    await db().webhookEvent.updateMany({
      where: { provider, eventId },
      data: { status, processedAt: new Date(), error: error ? String(error).slice(0, 500) : null },
    });
  } catch { /* best-effort */ }
}

/** Stable event id for a Meta delivery: exact retries (same body+signature)
 *  dedupe; a forged copy (different signature) never blocks the real one. */
export const webhookEventIdFor = (rawBody: unknown, signature: unknown): string =>
  sha256Hex(`${Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : JSON.stringify(rawBody ?? "")}|${String(signature || "")}`);

/* ── Usage metering (usage_daily + usage_monthly rollups) ─────────────── */
export interface UsageDelta {
  messages?: number; userMessages?: number; aiCalls?: number;
  tokensIn?: number; tokensOut?: number; imageSearches?: number;
  leads?: number; orders?: number;
}
const USAGE_FIELDS = ["messages", "userMessages", "aiCalls", "tokensIn", "tokensOut", "imageSearches", "leads", "orders"] as const;

/** Increment daily+monthly rollups for the channel row and the 'all' row.
 *  Fire-and-forget safe: resolves false instead of throwing. */
export async function recordUsage(
  clientKey: string, delta: UsageDelta, channel = "all", at = new Date(),
): Promise<boolean> {
  if (!clientKey) return false;
  const inc: Record<string, { increment: number }> = {};
  const base: Record<string, number> = {};
  for (const f of USAGE_FIELDS) {
    const v = Math.trunc(Number(delta[f] || 0));
    if (v) { inc[f] = { increment: v }; base[f] = v; }
  }
  if (!Object.keys(inc).length) return false;
  const day = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  const month = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
  const channels = channel && channel !== "all" ? [channel, "all"] : ["all"];
  try {
    for (const ch of channels) {
      await db().usageDaily.upsert({
        where: { clientKey_day_channel: { clientKey, day, channel: ch } },
        create: { id: randomUUID(), clientKey, day, channel: ch, ...base },
        update: inc,
      });
      await db().usageMonthly.upsert({
        where: { clientKey_month_channel: { clientKey, month, channel: ch } },
        create: { id: randomUUID(), clientKey, month, channel: ch, ...base },
        update: inc,
      });
    }
    return true;
  } catch { return false; }
}

/* ── Owner bootstrap (owner_users) ────────────────────────────────────── */
/** Upsert the env developer as an OwnerUser on successful dev login, so
 *  audit/future owner sessions have a stable actor. Env login remains the
 *  master and always works even if this fails (returns null). A plain
 *  DEV_PASSWORD is NEVER stored; only DEV_PASSWORD_HASH is mirrored. */
export async function bootstrapOwnerFromEnv(): Promise<{ id: string; username: string } | null> {
  const username = String(process.env.DEV_USERNAME || "").trim();
  if (!username) return null;
  const passwordHash = String(process.env.DEV_PASSWORD_HASH || "").trim() || null;
  try {
    const row = await db().ownerUser.upsert({
      where: { username },
      create: { id: randomUUID(), username, role: "owner", status: "active", passwordHash, lastLoginAt: new Date() },
      update: { lastLoginAt: new Date(), ...(passwordHash ? { passwordHash } : {}) },
    });
    return row?.id ? { id: String(row.id), username } : null;
  } catch { return null; }
}

/* ── Per-client API keys (api_keys, hashed) ───────────────────────────── */
export const hashApiKey = (plain: string): string => sha256Hex(String(plain));
export const apiKeyPrefixOf = (plain: string): string => String(plain).slice(0, 12);
