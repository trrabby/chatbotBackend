/** V5.4 — chat messages used THIS calendar month (UTC) per client, for the `chatbotMonthlyMessages` cap. Counted from the
 *  chat_messages table, cached 60 s, and bumped in-process after each handled message so a burst cannot overshoot the cap
 *  between refreshes. If the DB cannot be read the cap fails OPEN (a database blip must never silence a paying shop). */
import { prisma } from "../../../shared/prisma";
import { recordUsage } from "../Platform/platform.v7";
const TTL = 60_000;
const cache = new Map<string, { at: number; used: number; month: string }>();
const monthKey = (d = new Date()) => `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`;
export async function monthlyUsed(clientKey: string): Promise<number> {
  const m = monthKey(); const hit = cache.get(clientKey);
  if (hit && hit.month === m && Date.now() - hit.at < TTL) return hit.used;
  try {
    const now = new Date(); const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const used = await prisma.chatMessage.count({ where: { role: "user", createdAt: { gte: since }, session: { clientKey } } });
    cache.set(clientKey, { at: Date.now(), used, month: m }); return used;
  } catch { return hit && hit.month === m ? hit.used : 0; }
}
export const noteMessageUsed = (clientKey: string, channel = "all"): void => {
  const h = cache.get(clientKey); if (h) h.used++;
  // V7 dual-write rollups (best-effort; chat_messages stays cap truth).
  void recordUsage(clientKey, { messages: 1, userMessages: 1 }, channel);
};
export const __resetUsage = (): void => cache.clear();
