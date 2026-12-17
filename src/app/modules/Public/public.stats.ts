import type express from "express";

// Public aggregate stats for the marketing home page. Real DB counts only,
// no client names/PII, briefly cached. DB down -> available:false (page
// hides the stats section; numbers are never invented).
export interface PublicStats {
  available: boolean;
  clients: number;          // businesses on the platform (ClientConfig rows)
  conversations: number;    // chat sessions, all clients/channels
  messagesAnswered: number; // assistant messages, all clients/channels
  portalUsers: number;      // active client-portal users
  generatedAt: string;
}

const TTL_MS = 60_000;
let cache: { at: number; value: PublicStats } | null = null;

export async function getPublicStats(): Promise<PublicStats> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  let value: PublicStats;
  try {
    const { prisma } = await import("../../../shared/prisma");
    const db = prisma as any; // portalUser: generated client may lag schema on some VMs (deploy runs prisma generate)
    const [clients, conversations, messagesAnswered, portalUsers] = await Promise.all([
      prisma.clientConfig.count(),
      prisma.chatSession.count(),
      prisma.chatMessage.count({ where: { role: "assistant" } }),
      db.portalUser.count({ where: { status: "active" } }),
    ]);
    value = { available: true, clients, conversations, messagesAnswered, portalUsers, generatedAt: new Date().toISOString() };
  } catch (e: any) {
    console.error("[public-stats] database check failed:", e?.message || e);
    value = { available: false, clients: 0, conversations: 0, messagesAnswered: 0, portalUsers: 0, generatedAt: new Date().toISOString() };
  }
  cache = { at: Date.now(), value };
  return value;
}

export const publicStatsHandler = async (_req: express.Request, res: express.Response) => {
  const stats = await getPublicStats();
  res.setHeader("Cache-Control", "public, max-age=60");
  res.json({ success: true, data: stats });
};

export function webcraftContactUrl(): string {
  const raw = String(process.env.WEBCRAFT_CONTACT_URL || "").trim();
  return /^https?:\/\//i.test(raw) ? raw : "https://webcraft.com.bd/contact";
}
