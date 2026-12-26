import type express from "express";

// Public aggregate stats for the marketing home page. Real DB counts only,
// no client names/PII, briefly cached. Numbers are never invented and
// never decorated: a genuine zero is returned as 0 with available:true
// (the home page shows it as-is), and a count that cannot be read is
// null \u2014 never a fabricated 0.
//
// Why the home page showed zeros/mismatches (correction round 3):
//  1. All four counts ran in one Promise.all, so ONE failing count
//     (e.g. a lagging generated Prisma client missing a delegate)
//     zeroed every stat at once.
//  2. That all-zero failure payload was then cached for 60s in-process
//     AND sent with Cache-Control: public, max-age=60, so browsers/CDN
//     kept serving zeros after the DB recovered.
//  3. Soft-deleted rows (deletedAt set) were still counted, inflating
//     businesses/conversations/messages/portal users vs the dashboards.
//  4. The home page labels the first stat "businesses" while the API
//     only exposed `clients`; a missing key rendered as 0. Both keys
//     are now returned with the same real value.
export interface PublicStats {
  /** True only when every count was read live from the DB. */
  available: boolean;
  clients: number | null;          // businesses on the platform (live ClientConfig rows)
  businesses: number | null;       // alias of clients (home-page label)
  conversations: number | null;    // live chat sessions, all clients/channels
  messagesAnswered: number | null; // live assistant messages, all clients/channels
  portalUsers: number | null;      // active, non-deleted client-portal users
  generatedAt: string;
}

const TTL_MS = 60_000;
let cache: { at: number; value: PublicStats } | null = null;

/** Test seam / deploy hook: drop the cached payload. */
export function clearPublicStatsCache(): void { cache = null; }

export async function getPublicStats(): Promise<PublicStats> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const { prisma } = await import("../../../shared/prisma");
  const db = prisma as any; // portalUser: generated client may lag schema on some VMs (deploy runs prisma generate)
  // Each count settles independently: one failure nulls only itself,
  // the others stay real (including real zeros).
  const settled = await Promise.allSettled([
    prisma.clientConfig.count({ where: { deletedAt: null } }),
    prisma.chatSession.count({ where: { deletedAt: null } }),
    prisma.chatMessage.count({ where: { role: "assistant", deletedAt: null } }),
    db.portalUser.count({ where: { status: "active", deletedAt: null } }),
  ]);
  const names = ["clients", "conversations", "messagesAnswered", "portalUsers"] as const;
  const values = settled.map((r, i) => {
    if (r.status === "fulfilled" && Number.isFinite(r.value)) return Number(r.value);
    console.error(`[public-stats] ${names[i]} count failed:`,
      r.status === "rejected" ? (r.reason?.message || r.reason) : "non-numeric result");
    return null;
  });
  const [clients, conversations, messagesAnswered, portalUsers] = values;
  const value: PublicStats = {
    available: values.every((v) => v !== null),
    clients, businesses: clients, conversations, messagesAnswered, portalUsers,
    generatedAt: new Date().toISOString(),
  };
  // Only a fully-read payload is cached; a partial/failed read is
  // retried on the next request instead of pinning zeros for a minute.
  if (value.available) cache = { at: Date.now(), value };
  return value;
}

export const publicStatsHandler = async (_req: express.Request, res: express.Response) => {
  const stats = await getPublicStats();
  // Never let a browser/CDN cache an unavailable payload as zeros.
  res.setHeader("Cache-Control", stats.available ? "public, max-age=60" : "no-store");
  res.json({ success: true, data: stats });
};

export function webcraftContactUrl(): string {
  const raw = String(process.env.WEBCRAFT_CONTACT_URL || "").trim();
  return /^https?:\/\//i.test(raw) ? raw : "https://webcraft.com.bd/contact";
}
