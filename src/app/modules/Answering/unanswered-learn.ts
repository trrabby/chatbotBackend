/**
 * Learning-loop correction — answer an unanswered question directly in the
 * dashboard and teach the bot in ONE step (owner or client portal):
 *   typed answer → APPROVED FAQ (saved-answer index, used next time on a
 *   same/similar question with the saved-FAQ badge) + PUBLISHED memory
 *   entry with indexed chunks (so the answering pipeline also finds it as
 *   matched data) → unanswered row resolved → audit.
 *
 * This is the direct-teach path. The older POST .../unanswered/:id/faq
 * (Phase 4) stays as the candidate-only path (e.g. no answer yet → TODO
 * candidate for later approval); answering WITH a real answer here is the
 * human approval itself, so no second approval step is needed.
 *
 * Tenant isolation: every read/write is bound to the caller's clientKey
 * (portal session, or the owner-resolved client). An id from another
 * client is a 404, never a cross-tenant write. Idempotent per normalised
 * question: re-answering updates the same FAQ + memory entry in place.
 */
import { prisma } from "../../../shared/prisma";
import { ClassifiedError } from "../../../shared/errors";
import { audit } from "../Platform/platform.audit";
import { KnowledgeBaseService } from "../KnowledgeBase/knowledgebase.service";
import { FaqStore, SynonymStore, faqView, normalizeQuestion } from "./answering.store";
import { getAnsweringSettings } from "./answering.settings";

const db = prisma as any;
const iso = (v: any): string | null => (v ? new Date(v).toISOString() : null);

export interface LearnActor {
  actorId: string;
  actorType: "owner" | "portal";
  /** Display label stored as approvedBy/resolvedBy (email or "owner"). */
  label?: string;
  ip?: string;
}

export const unansweredQueueView = (r: any) => ({
  id: String(r.id), type: "unanswered" as const, clientKey: String(r.clientKey),
  sessionId: r.sessionId || null, question: r.question, intent: r.intent || null,
  resolved: !!r.resolved, handled: !!r.resolved,
  status: r.status || (r.resolved ? "resolved" : "open"),
  occurrenceCount: r.occurrenceCount ?? 1,
  lastSeenAt: iso(r.lastSeenAt), resolvedAt: iso(r.resolvedAt), resolvedBy: r.resolvedBy || null,
  createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt),
});

/** Slim row for the question-only frontend list/tree: the question and
 *  just enough state to render + act on it, no session/tenant payload. */
export const unansweredQuestionOnlyView = (r: any) => ({
  id: String(r.id), question: r.question, intent: r.intent || null,
  resolved: !!r.resolved, status: r.status || (r.resolved ? "resolved" : "open"),
  occurrenceCount: r.occurrenceCount ?? 1,
  lastSeenAt: iso(r.lastSeenAt), createdAt: iso(r.createdAt),
});

/**
 * Open (or filtered) unanswered queue for one client — owner + portal.
 * Frontend shapes (default shape unchanged):
 *  - `?view=tree` (or `format=tree`): also returns `tree` — the page's
 *    rows grouped status → intent → question nodes
 *    ({ key, label, count, children: [{ id, question, … }] }) so the
 *    dashboard can render a collapsible tree without regrouping.
 *  - `?questionOnly=1` (or `fields=question`): `items` (and tree
 *    children) are slim question-only rows.
 */
export async function listUnansweredQueue(clientKey: string, q: any = {}) {
  const status = String(q?.status || "open").toLowerCase();
  if (!["open", "resolved", "handled", "ignored", "all", ""].includes(status))
    throw new ClassifiedError(400, "status must be open, resolved, handled, ignored or all.", "VALIDATION_ERROR");
  const view = String(q?.view || q?.format || "").toLowerCase();
  if (!["", "list", "tree"].includes(view))
    throw new ClassifiedError(400, "view must be list or tree.", "VALIDATION_ERROR");
  const questionOnly = ["1", "true", "yes"].includes(String(q?.questionOnly ?? "").toLowerCase())
    || String(q?.fields || "").toLowerCase() === "question";
  const search = String(q?.search || "").trim().slice(0, 200);
  const page = Math.max(1, Math.floor(Number(q?.page) || 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(q?.pageSize || q?.limit) || 20)));
  const where: any = { clientKey, deletedAt: null };
  if (status === "open") where.resolved = false;
  else if (["resolved", "handled", "ignored"].includes(status)) where.resolved = true;
  if (search) where.OR = [
    { question: { contains: search, mode: "insensitive" } },
    { intent: { contains: search, mode: "insensitive" } },
  ];
  const [total, open, rows] = await Promise.all([
    db.unansweredQuestion.count({ where }),
    db.unansweredQuestion.count({ where: { clientKey, deletedAt: null, resolved: false } }),
    db.unansweredQuestion.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize,
    }),
  ]);
  const items = rows.map(questionOnly ? unansweredQuestionOnlyView : unansweredQueueView);
  const out: any = { items, total, page, pageSize, counts: { unanswered: open, open } };
  if (view === "tree") {
    const byStatus = new Map<string, Map<string, any[]>>();
    for (const item of items) {
      const st = item.status || (item.resolved ? "resolved" : "open");
      const intent = item.intent || "general";
      if (!byStatus.has(st)) byStatus.set(st, new Map());
      const byIntent = byStatus.get(st)!;
      if (!byIntent.has(intent)) byIntent.set(intent, []);
      byIntent.get(intent)!.push(item);
    }
    out.tree = [...byStatus.entries()].map(([st, byIntent]) => ({
      key: st, label: st,
      count: [...byIntent.values()].reduce((n, list) => n + list.length, 0),
      children: [...byIntent.entries()].map(([intent, list]) => ({
        key: `${st}:${intent}`, label: intent, count: list.length, children: list,
      })),
    }));
  }
  return out;
}

/**
 * Delete one unanswered-queue row (owner client FAQs page / portal).
 * Soft delete (deletedAt) so the audit trail and any learned FAQ/memory
 * stay intact; the row leaves every queue list/count. Tenant-scoped:
 * an id belonging to another client — or already deleted — is a 404,
 * never a cross-tenant write. Audited like answer-learn.
 */
export async function deleteUnansweredQuestion(
  clientKey: string, id: string, actor: LearnActor,
) {
  const q = await db.unansweredQuestion.findFirst({ where: { id, clientKey, deletedAt: null } });
  if (!q) throw new ClassifiedError(404, "Unanswered question not found for this client.", "UNANSWERED_NOT_FOUND");
  const deletedAt = new Date();
  const { count } = await db.unansweredQuestion.updateMany({
    where: { id, clientKey, deletedAt: null },
    data: { deletedAt },
  });
  if (!count) throw new ClassifiedError(404, "Unanswered question not found for this client.", "UNANSWERED_NOT_FOUND");
  void audit({
    clientKey, actorType: actor.actorType, actorId: actor.actorId,
    action: `${actor.actorType}.unanswered.delete`,
    entity: "UnansweredQuestion", entityId: String(q.id), ip: actor.ip,
    metadata: {
      question: String(q.question || "").slice(0, 200),
      status: q.status || (q.resolved ? "resolved" : "open"),
      occurrenceCount: q.occurrenceCount ?? 1,
      deletedBy: actor.label || actor.actorId,
    },
  });
  return { id: String(q.id), deleted: true, deletedAt: deletedAt.toISOString() };
}

export async function answerUnansweredQuestion(
  clientKey: string, id: string, body: any, actor: LearnActor,
) {
  const answer = String(body?.answer || "").trim();
  if (answer.length < 2)
    throw new ClassifiedError(400,
      "Write the answer first (at least 2 characters) — saving it teaches the bot, so it cannot be empty.",
      "UNANSWERED_ANSWER_REQUIRED");
  if (answer.length > 8000)
    throw new ClassifiedError(400, "answer must be at most 8000 characters.", "FAQ_INVALID");
  const q = await db.unansweredQuestion.findFirst({ where: { id, clientKey, deletedAt: null } });
  if (!q) throw new ClassifiedError(404, "Unanswered question not found for this client.", "UNANSWERED_NOT_FOUND");

  const label = actor.label || actor.actorId;
  const settings = await getAnsweringSettings(clientKey);
  const synonyms = await SynonymStore.approvedMap(clientKey).catch(() => ({}));
  const question = String(q.question).trim().slice(0, 1000);
  const normalized = normalizeQuestion(question, synonyms);
  const language = /[\u0980-\u09FF]/.test(question) ? "bn" : "en";
  const meta = {
    unansweredId: String(q.id), sessionId: q.sessionId || null, intent: q.intent || null,
    needsAnswer: false, learnedFrom: "unanswered-answer", taughtBy: label,
    taughtVia: actor.actorType, taughtAt: new Date().toISOString(),
  };

  /* 1. Approved FAQ — the saved answer the bot reuses on a match. An
        existing candidate/approved row for the same normalised question
        is updated + approved in place (never a duplicate). */
  const existingFaq = (await FaqStore.list(clientKey, { limit: 500 }))
    .find((r: any) => r.normalizedQuestion === normalized
      && ["candidate", "approved", "disabled"].includes(r.status));
  let faq: any; let faqCreated = false;
  if (existingFaq) {
    faq = await FaqStore.update(clientKey, String(existingFaq.id), {
      question, answer, language, status: "approved", source: "unanswered",
      metadata: { ...((existingFaq.metadata as any) || {}), ...meta },
    }, label, settings, synonyms);
  } else {
    faq = await FaqStore.create(clientKey, {
      question, answer, language, status: "approved", source: "unanswered", metadata: meta,
    }, label, settings, synonyms);
    faqCreated = true;
  }

  /* 2. Published memory entry + indexed chunks — the same Q/A as matched
        data for the answering pipeline. Idempotent per unanswered id /
        question title; a prior draft suggestion is completed + published. */
  const title = question.slice(0, 200);
  const bodyText = `Question: ${question}\n\nAnswer: ${answer}`;
  let memory: any = null; let memoryCreated = false; let index: any = null;
  const existingEntry = await db.knowledgeEntry.findFirst({
    where: { clientKey, sourceType: "unanswered", sourceName: `unanswered:${q.id}`, deletedAt: null },
  }).catch(() => null) || await db.knowledgeEntry.findFirst({
    where: { clientKey, title, sourceType: "unanswered", deletedAt: null },
  }).catch(() => null);
  if (existingEntry) {
    const out = await KnowledgeBaseService.update(clientKey, String(existingEntry.id), {
      title, body: bodyText, status: "published", language,
      sourceType: "unanswered", sourceName: `unanswered:${q.id}`,
      metadata: { ...((existingEntry.metadata as any) || {}), ...meta, faqEntryId: String(faq.id) },
    } as any);
    memory = out?.entry || null; index = out?.index || null;
  } else {
    const out = await KnowledgeBaseService.create(clientKey, {
      title, body: bodyText, status: "published", language,
      sourceType: "unanswered", sourceName: `unanswered:${q.id}`,
      metadata: { ...meta, faqEntryId: String(faq.id) },
    } as any, label);
    memory = out.entry; index = out.index; memoryCreated = true;
  }
  const chunkCount = index?.chunks ?? memory?.chunkCount ?? null;

  /* 3. Resolve the queue row + audit. */
  await db.unansweredQuestion.updateMany({
    where: { id, clientKey },
    data: { resolved: true, status: "resolved", resolvedAt: new Date(), resolvedBy: label },
  });
  void audit({
    clientKey, actorType: actor.actorType, actorId: actor.actorId,
    action: `${actor.actorType}.unanswered.answer-learn`,
    entity: "FaqEntry", entityId: String(faq.id), ip: actor.ip,
    metadata: {
      unansweredId: String(q.id), faqCreated, memoryEntryId: memory?.id || null,
      memoryCreated, chunks: chunkCount, answerLength: answer.length,
    },
  });
  const handled = await db.unansweredQuestion.findFirst({ where: { id, clientKey } });
  return {
    learned: true,
    faq: faqView(faq, settings),
    memory: memory ? { ...memory, chunkCount, indexed: (chunkCount ?? 0) > 0 } : null,
    index: index ? { chunks: index.chunks, reembedded: index.reembedded, reused: index.reused } : null,
    created: faqCreated, faqCreated, memoryCreated,
    unanswered: handled ? unansweredQueueView(handled) : null,
    note: "Saved and learned — the bot will use this approved answer next time this or a similar question is asked.",
  };
}
