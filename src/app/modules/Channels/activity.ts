/**
 * V6 (C-01/C-03) — channel activity log + webhook dedupe.
 * Activity stays a bounded in-memory debug log. Phase 8: dedupe is DURABLE
 * (webhook_events, provider "channel-event", key includes clientKey so the
 * same Meta id under two clients can never collide) and survives restart /
 * is shared across instances; the sync in-memory claim remains only as the
 * DB-down fallback inside claimDurableEvent.
 */
import { claimDurableEvent } from "../../../shared/durable-state";
export interface ChannelActivity { channel: string; kind: string; detail: string; clientKey?: string; at: Date }
export const channelActivityLog: ChannelActivity[] = [];

export function logChannelActivity(channel: string, kind: string, detail: string, clientKey?: string): void {
  channelActivityLog.push({ channel, kind, detail, clientKey, at: new Date() });
  while (channelActivityLog.length > 500) channelActivityLog.shift();
  const line = `[channels:${channel}] ${kind}: ${detail}`;
  if (/error|failed|bad|skipped|inert|unknown|blocked/.test(kind)) console.error(line); else console.log(line);
}

const seen = new Map<string, number>();
/** True the first time a key is claimed within 24h; false for duplicates. */
export function claimChannelEvent(key: string, now = Date.now()): boolean {
  for (const [k, at] of seen) if (now - at > 24 * 3600_000) seen.delete(k);
  if (seen.has(key)) return false;
  seen.set(key, now);
  while (seen.size > 5000) seen.delete(seen.keys().next().value as string);
  return true;
}
export const __resetChannelDedupe = (): void => seen.clear();
/** Phase 8 durable per-event claim (comment id / message id). */
export async function claimChannelEventDurable(key: string, clientKey?: string): Promise<boolean> {
  if (!claimChannelEvent(key)) return false; // fast path, same process
  const out = await claimDurableEvent("channel-event", key, { clientKey, channel: key.split(":")[0] });
  return out.claimed;
}
