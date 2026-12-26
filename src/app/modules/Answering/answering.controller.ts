/**
 * Answering APIs — FAQ CRUD, learning log, synonym memory, feedback.
 *
 *  Owner Console (requireDeveloper, mounted in dev.route):
 *    /api/dev/clients/:id/faq[/:faqId[/approve|reject|disable|enable]]
 *    /api/dev/clients/:id/learning-logs
 *    /api/dev/clients/:id/synonyms[/:synId[/approve|reject|disable]]
 *    /api/dev/clients/:id/answering            (summary + effective settings)
 *  Client Portal (requirePortal; staff writes, viewer reads):
 *    /api/portal/faq…  /api/portal/learning-logs  /api/portal/synonyms…
 *    /api/portal/answering
 *  Public widget (publicClientGuard, mounted in routes/index):
 *    POST /api/chat/feedback {clientKey, sessionId, logId?, faqEntryId?,
 *                             rating: "up"|"down", synonymSuggestion?}
 *    Thumbs feed the accuracy score used by learning-promotion thresholds.
 */
import { Request, Response, Router } from "express";
import { prisma } from "../../../shared/prisma";
import { ClassifiedError, errorBody } from "../../../shared/errors";
import { audit, ipOf } from "../Platform/platform.audit";
import { principalOf, requirePortal, requirePortalRole } from "../Portal/portal.auth";
import { clientKeyOfRequest } from "../Platform/public.guard";
import { config } from "../../../config";
import { ANSWERING_SETTING_DEFS, getAnsweringSettings } from "./answering.settings";
import {
  FaqStore, SynonymStore, applyFeedback, faqView, learningLogView, learningLogs, synonymView,
} from "./answering.store";
import {
  answeringAnalytics, applyFixSuggestions, bulkFaq, duplicateWarningsFor,
  faqDuplicates, getGoldenRun, goldenCatalog, goldenSetFor, listGoldenRuns,
  ownerQualityOverview, runGoldenSet,
} from "./quality";

const db = prisma as any;
const wrap = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
  try { await fn(req, res); }
  catch (e: any) {
    if (!((e?.status || 500) < 500)) console.error("[answering] error:", e?.stack || e);
    const { status, body } = errorBody(e); res.status(status).json(body);
  }
};
type Resolver = (req: Request) => Promise<{ clientKey: string; actor: string; actorType: "owner" | "portal" }>;
const portalResolver: Resolver = async (req) => {
  const p = principalOf(req);
  return { clientKey: p.clientKey, actor: p.email || p.userId, actorType: "portal" };
};
const ownerResolver: Resolver = async (req) => {
  const idOrKey = String(req.params.id || "");
  const row = await db.clientConfig.findUnique({ where: { id: idOrKey } }).catch(() => null)
    || await db.clientConfig.findUnique({ where: { clientKey: idOrKey } }).catch(() => null);
  if (!row) throw new ClassifiedError(404, "Client not found.", "CLIENT_NOT_FOUND");
  return { clientKey: String(row.clientKey), actor: "owner", actorType: "owner" };
};

function answeringHandlers(resolve: Resolver) {
  const notFound = (res: Response, what: string) =>
    res.status(404).json({ success: false, code: "NOT_FOUND", message: `${what} not found for this client.` });
  return {
    summary: wrap(async (req, res) => {
      const { clientKey } = await resolve(req);
      const settings = await getAnsweringSettings(clientKey);
      const [faq, logs, synonyms] = await Promise.all([
        FaqStore.list(clientKey, { limit: 500 }),
        learningLogs(clientKey, { limit: 500 }),
        SynonymStore.list(clientKey),
      ]);
      const byStatus = (rows: any[]) => rows.reduce((a: any, r: any) => {
        a[r.status] = (a[r.status] || 0) + 1; return a;
      }, {});
      res.json({ success: true, data: {
        clientKey, settings,
        settingDefs: ANSWERING_SETTING_DEFS.map((d) => ({
          key: d.key, label: d.label, labelBn: d.labelBn, type: d.type,
          help: d.help, min: d.min ?? null, max: d.max ?? null,
        })),
        faq: { total: faq.length, byStatus: byStatus(faq),
          candidatesReady: faq.filter((r: any) => r.status === "candidate" && r.metadata?.promotionReady).length },
        learningLogs: { total: logs.length, byStatus: byStatus(logs),
          positiveFeedback: logs.filter((l: any) => l.feedback === "positive").length,
          negativeFeedback: logs.filter((l: any) => l.feedback === "negative").length },
        synonyms: { total: synonyms.length, byStatus: byStatus(synonyms) },
      } });
    }),
    listFaq: wrap(async (req, res) => {
      const { clientKey } = await resolve(req);
      const settings = await getAnsweringSettings(clientKey);
      const rows = await FaqStore.list(clientKey, {
        status: String(req.query.status || "") || undefined,
        search: String(req.query.search || "") || undefined,
        limit: Number(req.query.limit) || undefined,
      });
      const all = await FaqStore.list(clientKey, { limit: 500 });
      const synonyms = await SynonymStore.approvedMap(clientKey).catch(() => ({}));
      res.json({ success: true, data: rows.map((r) => ({ ...faqView(r, settings),
        duplicateWarnings: duplicateWarningsFor(r, all, 0.82, synonyms) })) });
    }),
    getFaq: wrap(async (req, res) => {
      const { clientKey } = await resolve(req);
      const settings = await getAnsweringSettings(clientKey);
      const row = await FaqStore.get(clientKey, String(req.params.faqId));
      if (!row) { notFound(res, "FAQ entry"); return; }
      res.json({ success: true, data: faqView(row, settings) });
    }),
    createFaq: wrap(async (req, res) => {
      const { clientKey, actor, actorType } = await resolve(req);
      const settings = await getAnsweringSettings(clientKey);
      const synonyms = await SynonymStore.approvedMap(clientKey).catch(() => ({}));
      const row = await FaqStore.create(clientKey, req.body || {}, actor, settings, synonyms);
      void audit({ clientKey, actorType, actorId: actor, action: "faq.create",
        entity: "FaqEntry", entityId: String(row.id), metadata: { status: row.status }, ip: ipOf(req) });
      const all = await FaqStore.list(clientKey, { limit: 500 });
      res.status(201).json({ success: true, data: { ...faqView(row, settings),
        duplicateWarnings: duplicateWarningsFor(row, all, 0.82, synonyms) } });
    }),
    updateFaq: wrap(async (req, res) => {
      const { clientKey, actor, actorType } = await resolve(req);
      const settings = await getAnsweringSettings(clientKey);
      const synonyms = await SynonymStore.approvedMap(clientKey).catch(() => ({}));
      const row = await FaqStore.update(clientKey, String(req.params.faqId), req.body || {}, actor, settings, synonyms);
      if (!row) { notFound(res, "FAQ entry"); return; }
      void audit({ clientKey, actorType, actorId: actor, action: "faq.update",
        entity: "FaqEntry", entityId: String(row.id), metadata: { status: row.status }, ip: ipOf(req) });
      const all = await FaqStore.list(clientKey, { limit: 500 });
      res.json({ success: true, data: { ...faqView(row, settings),
        duplicateWarnings: duplicateWarningsFor(row, all, 0.82, synonyms) } });
    }),
    deleteFaq: wrap(async (req, res) => {
      const { clientKey, actor, actorType } = await resolve(req);
      const ok = await FaqStore.remove(clientKey, String(req.params.faqId));
      if (!ok) { notFound(res, "FAQ entry"); return; }
      void audit({ clientKey, actorType, actorId: actor, action: "faq.delete",
        entity: "FaqEntry", entityId: String(req.params.faqId), ip: ipOf(req) });
      res.json({ success: true, data: { id: String(req.params.faqId), deleted: true } });
    }),
    faqStatus: (status: string) => wrap(async (req, res) => {
      const { clientKey, actor, actorType } = await resolve(req);
      const settings = await getAnsweringSettings(clientKey);
      const row = await FaqStore.setStatus(clientKey, String(req.params.faqId), status, actor, settings);
      if (!row) { notFound(res, "FAQ entry"); return; }
      void audit({ clientKey, actorType, actorId: actor, action: `faq.${status}`,
        entity: "FaqEntry", entityId: String(row.id), ip: ipOf(req) });
      res.json({ success: true, data: faqView(row, settings) });
    }),
    listLearningLogs: wrap(async (req, res) => {
      const { clientKey } = await resolve(req);
      const rows = await learningLogs(clientKey, {
        status: String(req.query.status || "") || undefined,
        limit: Number(req.query.limit) || undefined,
      });
      res.json({ success: true, data: rows.map(learningLogView) });
    }),
    listSynonyms: wrap(async (req, res) => {
      const { clientKey } = await resolve(req);
      const rows = await SynonymStore.list(clientKey, {
        status: String(req.query.status || "") || undefined,
        search: String(req.query.search || req.query.q || "") || undefined,
        language: String(req.query.language || "") || undefined,
        source: String(req.query.source || "") || undefined,
        canonical: String(req.query.canonical || "") || undefined,
      });
      res.json({ success: true, data: rows.map(synonymView) });
    }),
    createSynonym: wrap(async (req, res) => {
      const { clientKey, actor, actorType } = await resolve(req);
      const row = await SynonymStore.create(clientKey, req.body || {}, actor);
      void audit({ clientKey, actorType, actorId: actor, action: "synonym.create",
        entity: "SynonymEntry", entityId: String(row.id),
        metadata: { term: row.term, canonical: row.canonical, status: row.status }, ip: ipOf(req) });
      res.status(201).json({ success: true, data: synonymView(row) });
    }),
    updateSynonym: wrap(async (req, res) => {
      const { clientKey, actor, actorType } = await resolve(req);
      const row = await SynonymStore.update(clientKey, String(req.params.synId), req.body || {});
      if (!row) { notFound(res, "Synonym"); return; }
      void audit({ clientKey, actorType, actorId: actor, action: "synonym.update",
        entity: "SynonymEntry", entityId: String(row.id), metadata: { status: row.status }, ip: ipOf(req) });
      res.json({ success: true, data: synonymView(row) });
    }),
    deleteSynonym: wrap(async (req, res) => {
      const { clientKey, actor, actorType } = await resolve(req);
      const ok = await SynonymStore.remove(clientKey, String(req.params.synId));
      if (!ok) { notFound(res, "Synonym"); return; }
      void audit({ clientKey, actorType, actorId: actor, action: "synonym.delete",
        entity: "SynonymEntry", entityId: String(req.params.synId), ip: ipOf(req) });
      res.json({ success: true, data: { id: String(req.params.synId), deleted: true } });
    }),
    synonymStatus: (status: string) => wrap(async (req, res) => {
      const { clientKey, actor, actorType } = await resolve(req);
      const row = await SynonymStore.update(clientKey, String(req.params.synId), { status });
      if (!row) { notFound(res, "Synonym"); return; }
      void audit({ clientKey, actorType, actorId: actor, action: `synonym.${status}`,
        entity: "SynonymEntry", entityId: String(row.id), ip: ipOf(req) });
      res.json({ success: true, data: synonymView(row) });
    }),
    /* ── Phase 6 quality loop ── */
    analytics: wrap(async (req, res) => {
      const { clientKey } = await resolve(req);
      const q = req.query as any;
      res.json({ success: true, data: await answeringAnalytics(clientKey, {
        days: q.days === undefined ? undefined : Number(q.days),
        inputRatePer1M: q.inputRatePer1M === undefined ? undefined : Number(q.inputRatePer1M),
        outputRatePer1M: q.outputRatePer1M === undefined ? undefined : Number(q.outputRatePer1M),
        currency: q.currency ? String(q.currency) : undefined,
      }) });
    }),
    bulkFaq: wrap(async (req, res) => {
      const { clientKey, actor, actorType } = await resolve(req);
      const out = await bulkFaq(clientKey, req.body || {}, actor);
      void audit({ clientKey, actorType, actorId: actor, action: `faq.bulk.${out.action}`,
        entity: "FaqEntry", metadata: { requested: out.requested, updated: out.updated }, ip: ipOf(req) });
      res.json({ success: true, data: out });
    }),
    faqDuplicates: wrap(async (req, res) => {
      const { clientKey } = await resolve(req);
      res.json({ success: true, data: await faqDuplicates(clientKey,
        Number(req.query.threshold) || undefined) });
    }),
    synonymsSummary: wrap(async (req, res) => {
      const { clientKey } = await resolve(req);
      const rows = await SynonymStore.list(clientKey);
      const count = (f: (r: any) => string) => rows.reduce((a: any, r: any) => {
        const k = f(r); a[k] = (a[k] || 0) + 1; return a;
      }, {});
      res.json({ success: true, data: { total: rows.length,
        byStatus: count((r) => r.status),
        byLanguage: count((r) => r.language || "auto"),
        bySource: count((r) => r.source || "manual"),
        canonicals: [...new Set(rows.map((r: any) => String(r.canonical)))].sort() } });
    }),
    goldenCatalog: wrap(async (req, res) => {
      const { clientKey } = await resolve(req);
      const type = String(req.query.businessType || "");
      res.json({ success: true, data: type
        ? { businessType: type, total: goldenSetFor(type).length, questions: goldenSetFor(type) }
        : { clientKey, sets: goldenCatalog() } });
    }),
    goldenRun: wrap(async (req, res) => {
      const { clientKey, actor, actorType } = await resolve(req);
      const out = await runGoldenSet(clientKey, req.body || {}, actor);
      void audit({ clientKey, actorType, actorId: actor, action: "golden.run",
        entity: "GoldenSetRun", entityId: out.runId,
        metadata: { businessType: out.businessType, total: out.total,
          passed: out.passed, accuracy: out.accuracy }, ip: ipOf(req) });
      res.status(201).json({ success: true, data: out });
    }),
    goldenRuns: wrap(async (req, res) => {
      const { clientKey } = await resolve(req);
      res.json({ success: true, data: await listGoldenRuns(clientKey,
        Number(req.query.limit) || undefined) });
    }),
    goldenRunGet: wrap(async (req, res) => {
      const { clientKey } = await resolve(req);
      const row = await getGoldenRun(clientKey, String(req.params.runId));
      if (!row) { notFound(res, "Golden-set run"); return; }
      res.json({ success: true, data: row });
    }),
    goldenApplyFixes: wrap(async (req, res) => {
      const { clientKey, actor, actorType } = await resolve(req);
      const out = await applyFixSuggestions(clientKey, req.body || {}, actor);
      void audit({ clientKey, actorType, actorId: actor, action: "golden.fix.apply",
        entity: "GoldenSetRun", metadata: { requested: out.requested, applied: out.applied },
        ip: ipOf(req) });
      res.json({ success: true, data: out });
    }),
  };
}

/** Portal router — mount at /api/portal (auth already applied there;
 *  requirePortal is re-asserted so the router is safe anywhere). */
export function portalAnsweringRoutes(): Router {
  const h = answeringHandlers(portalResolver);
  const staff = requirePortalRole("staff");
  const r = Router();
  r.use(requirePortal);
  r.get("/answering", h.summary);
  r.get("/answering/analytics", h.analytics); // Phase 6
  r.get("/quality/analytics", h.analytics);
  r.get("/analytics/answering", h.analytics); // frontend alias
  r.get("/analytics/golden-set", h.goldenCatalog);
  r.post("/analytics/golden-set/run", staff, h.goldenRun);
  r.get("/faq/duplicates", h.faqDuplicates); // before /faq/:faqId
  r.post("/faq/bulk", staff, h.bulkFaq);
  r.get("/faq", h.listFaq);
  r.post("/faq", staff, h.createFaq);
  r.get("/faq/:faqId", h.getFaq);
  r.put("/faq/:faqId", staff, h.updateFaq);
  r.patch("/faq/:faqId", staff, h.updateFaq);
  r.delete("/faq/:faqId", staff, h.deleteFaq);
  r.post("/faq/:faqId/approve", staff, h.faqStatus("approved"));
  r.post("/faq/:faqId/reject", staff, h.faqStatus("rejected"));
  r.post("/faq/:faqId/disable", staff, h.faqStatus("disabled"));
  r.post("/faq/:faqId/enable", staff, h.faqStatus("approved"));
  r.get("/learning-logs", h.listLearningLogs);
  r.get("/synonyms/summary", h.synonymsSummary);
  r.get("/synonyms", h.listSynonyms);
  r.post("/synonyms", staff, h.createSynonym);
  r.put("/synonyms/:synId", staff, h.updateSynonym);
  r.patch("/synonyms/:synId", staff, h.updateSynonym);
  r.delete("/synonyms/:synId", staff, h.deleteSynonym);
  r.post("/synonyms/:synId/approve", staff, h.synonymStatus("approved"));
  r.post("/synonyms/:synId/reject", staff, h.synonymStatus("rejected"));
  r.post("/synonyms/:synId/disable", staff, h.synonymStatus("disabled"));
  r.get("/golden-set", h.goldenCatalog); // Phase 6 (viewer reads, staff runs)
  r.post("/golden-set/run", staff, h.goldenRun);
  r.get("/golden-set/runs", h.goldenRuns);
  r.get("/golden-set/runs/:runId", h.goldenRunGet);
  r.post("/golden-set/fix-suggestions/apply", staff, h.goldenApplyFixes);
  return r;
}

/** Owner routes — register on the developer router (requireDeveloper). */
export function registerOwnerAnsweringRoutes(router: Router): void {
  const h = answeringHandlers(ownerResolver);
  router.get("/clients/:id/answering", h.summary);
  router.get("/clients/:id/answering/analytics", h.analytics); // Phase 6
  router.get("/clients/:id/quality/analytics", h.analytics);
  router.get("/clients/:id/analytics/answering", h.analytics); // frontend alias
  router.get("/clients/:id/analytics/golden-set", h.goldenCatalog);
  router.post("/clients/:id/analytics/golden-set/run", h.goldenRun);
  router.get("/quality/analytics", wrap(async (req, res) => { // owner cross-client
    const q = req.query as any;
    res.json({ success: true, data: await ownerQualityOverview({
      days: q.days === undefined ? undefined : Number(q.days),
      inputRatePer1M: q.inputRatePer1M === undefined ? undefined : Number(q.inputRatePer1M),
      outputRatePer1M: q.outputRatePer1M === undefined ? undefined : Number(q.outputRatePer1M),
      currency: q.currency ? String(q.currency) : undefined }) });
  }));
  /* Unanswered queue + answer-and-learn owner routes live in dev.route
     (GET /clients/:id/unanswered, POST .../unanswered/:uid/answer);
     portal mirror is POST /api/portal/unanswered/:id/answer. */
  router.get("/clients/:id/faq/duplicates", h.faqDuplicates);
  router.post("/clients/:id/faq/bulk", h.bulkFaq);
  router.get("/clients/:id/faq", h.listFaq);
  router.post("/clients/:id/faq", h.createFaq);
  router.get("/clients/:id/faq/:faqId", h.getFaq);
  router.put("/clients/:id/faq/:faqId", h.updateFaq);
  router.patch("/clients/:id/faq/:faqId", h.updateFaq);
  router.delete("/clients/:id/faq/:faqId", h.deleteFaq);
  router.post("/clients/:id/faq/:faqId/approve", h.faqStatus("approved"));
  router.post("/clients/:id/faq/:faqId/reject", h.faqStatus("rejected"));
  router.post("/clients/:id/faq/:faqId/disable", h.faqStatus("disabled"));
  router.post("/clients/:id/faq/:faqId/enable", h.faqStatus("approved"));
  router.get("/clients/:id/learning-logs", h.listLearningLogs);
  router.get("/clients/:id/synonyms/summary", h.synonymsSummary);
  router.get("/clients/:id/synonyms", h.listSynonyms);
  router.post("/clients/:id/synonyms", h.createSynonym);
  router.put("/clients/:id/synonyms/:synId", h.updateSynonym);
  router.patch("/clients/:id/synonyms/:synId", h.updateSynonym);
  router.delete("/clients/:id/synonyms/:synId", h.deleteSynonym);
  router.post("/clients/:id/synonyms/:synId/approve", h.synonymStatus("approved"));
  router.post("/clients/:id/synonyms/:synId/reject", h.synonymStatus("rejected"));
  router.post("/clients/:id/synonyms/:synId/disable", h.synonymStatus("disabled"));
  router.get("/clients/:id/golden-set", h.goldenCatalog); // Phase 6
  router.post("/clients/:id/golden-set/run", h.goldenRun);
  router.get("/clients/:id/golden-set/runs", h.goldenRuns);
  router.get("/clients/:id/golden-set/runs/:runId", h.goldenRunGet);
  router.post("/clients/:id/golden-set/fix-suggestions/apply", h.goldenApplyFixes);
}

/** Public thumbs feedback — mount under /api/chat behind publicClientGuard. */
export const FeedbackRoutes = (() => {
  const r = Router();
  r.post("/feedback", wrap(async (req, res) => {
    const b = (req.body || {}) as any;
    const clientKey = clientKeyOfRequest(req) || config.clientKey || "";
    if (!clientKey)
      throw new ClassifiedError(400, "clientKey is required (header x-chatbot-client-key or body clientKey).", "CLIENT_KEY_REQUIRED");
    const settings = await getAnsweringSettings(clientKey);
    const out = await applyFeedback(clientKey, {
      logId: b.logId || b.learningLogId || b.answerLogId,
      faqEntryId: b.faqEntryId || b.faqId,
      sessionId: b.sessionId,
      rating: String(b.rating || b.feedback || ""),
    }, settings);
    // Optional learned synonym suggestion riding on feedback: candidate
    // only, applied after owner/portal approval.
    let synonymSuggestions: unknown[] = [];
    const pair = b.synonymSuggestion || (b.synonymTerm && b.synonymCanonical
      ? { term: b.synonymTerm, canonical: b.synonymCanonical } : null);
    if (pair && settings.synonymLearningEnabled)
      synonymSuggestions = (await SynonymStore.suggest(clientKey, [pair], "feedback")
        .catch(() => [])).map(synonymView);
    res.json({ success: true, data: {
      log: out.log ? learningLogView(out.log) : null,
      faq: out.faq ? faqView(out.faq, settings) : null,
      accuracy: out.faq?.accuracy ?? null,
      promotion: out.promotion
        ? { ready: out.promotion.ready, promoted: out.promotion.promoted,
            reasons: out.promotion.reasons, stats: out.promotion.stats }
        : null,
      synonymSuggestions,
    } });
  }));
  return r;
})();
