/**
 * V6 (C-01/C-03) — in-memory channel activity log + webhook dedupe.
 * Mirrors the V5.5 Facebook module's approach: bounded, restart-volatile,
 * admin/debug visibility without a DB table. Dedupe matters because Meta
 * retries webhook deliveries; a restart clears it (documented Partial —
 * Meta's own private-reply-once rule still protects comment replies).
 */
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
