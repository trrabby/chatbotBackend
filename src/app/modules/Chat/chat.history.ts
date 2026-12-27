/**
 * Phase 7 — conversation history restore for the embed widget.
 * GET /api/chat/history?sessionId=... (x-chatbot-client-key header).
 *
 * The widget persists its sessionId in localStorage; on reload it asks for
 * that session's earlier messages so a returning visitor sees the
 * conversation (text + mirror cards + reply quotes) instead of a bare
 * greeting. Tenant-scoped: the session must belong to the presented
 * clientKey, otherwise the answer is an empty history (never another
 * client's transcript, never an existence oracle). The sessionId itself is
 * the visitor's own unguessable id from their browser storage — the same
 * credential that already continues the session on POST /chat/message.
 * Read-only: no usage counted, nothing written.
 */
import { prisma } from "../../../shared/prisma";
import { orderAdvisorCards, type MirrorCard } from "../Mirror/mirror.service";

export interface HistoryMessage {
  role: "user" | "assistant";
  content: string;
  createdAt: string | null;
  cards: unknown[];
  quote: { role: "user" | "assistant"; content: string } | null;
}

export async function chatHistory(clientKey: string, sessionId: string, limit = 50): Promise<{ sessionId: string; messages: HistoryMessage[] }> {
  const sid = String(sessionId || "").trim().slice(0, 200);
  const take = Math.min(100, Math.max(1, Math.floor(limit) || 50));
  if (!clientKey || !sid) return { sessionId: sid, messages: [] };
  try {
    const session: any = await (prisma as any).chatSession.findUnique({ where: { id: sid } });
    if (!session || session.clientKey !== clientKey) return { sessionId: sid, messages: [] };
    const rows: any[] = await (prisma as any).chatMessage.findMany({
      where: { sessionId: sid }, orderBy: { createdAt: "desc" }, take,
    });
    const messages = rows.reverse()
      .filter((r) => r && (r.role === "user" || r.role === "assistant") && typeof r.content === "string")
      .map((r) => {
        const meta = (r.metadata && typeof r.metadata === "object") ? r.metadata : {};
        const quote = meta.replyTo && typeof meta.replyTo.content === "string"
          ? { role: meta.replyTo.role === "user" ? "user" as const : "assistant" as const,
              content: String(meta.replyTo.content).slice(0, 300),
              ...(meta.replyTo.entity && typeof meta.replyTo.entity === "object"
                ? { entity: meta.replyTo.entity } : {}) }
          : null;
        return {
          role: r.role as "user" | "assistant",
          content: String(r.content).slice(0, 8000),
          createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
          // Stored cards re-cleaned on read (prefixes/trial/future labels,
          // dedupe) even from an old snapshot. A stored packages answer
          // (package cards present) restores as text summary + at most
          // one product card — package cards never come back.
          cards: Array.isArray(meta.cards)
            ? (() => {
                const cleaned = orderAdvisorCards(meta.cards as MirrorCard[]);
                return cleaned.some((c) => c.type === "package")
                  ? cleaned.filter((c) => c.type === "product").slice(0, 1)
                  : cleaned.slice(0, 12);
              })()
            : [],
          quote,
        };
      });
    return { sessionId: sid, messages };
  } catch {
    return { sessionId: sid, messages: [] }; // DB unavailable: greeting-only, never an error page in the widget
  }
}
