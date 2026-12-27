/**
 * Memory module routes.
 *  - Portal (mounted inside /api/portal/knowledge + /api/knowledge-base):
 *    website run/sources/runs/schedule/delete-source + test retrieval,
 *    always bound to the portal session's one clientKey.
 *  - Developer all-clients (mounted /api/dev/memory and /api/admin/memory):
 *    DEVELOPER AUTH ONLY — the server service key or a portal session is refused.
 *    List/filter across clients, open one client's memory, audit view,
 *    run website memory for a client, test retrieval per client.
 */
import { NextFunction, Request, Response, Router } from "express";
import multer from "multer";
import { developerEnabled, isDeveloperRequest } from "../Developer/dev.auth";
import { audit, ipOf } from "../Platform/platform.audit";
import { principalOf, requirePortalRole } from "../Portal/portal.auth";
import { KbError, KnowledgeBaseService } from "./knowledgebase.service";
import { errorBody } from "../../../shared/errors";
import { clientMemory, listAllMemory, memoryAudit, memoryClientsSummary, memoryStorage, testRetrieval } from "./memory.service";
import { MemorySourceService, refreshSource, runDueSources, runWebsiteImport } from "./website.crawl";
import { deleteDocument, listDocuments, listSourcesEnriched, reindexDocument, uploadDocument } from "../Portal/portal-phase4";

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try { await fn(req, res); }
  catch (e) {
    if (!(e instanceof KbError) && !((e as any)?.status < 500)) console.error("[memory] error:", (e as Error)?.stack || e);
    const { status, body } = errorBody(e); res.status(status).json(body);
  }
};
export const requireDeveloperOnly = (req: Request, res: Response, next: NextFunction): void => {
  if (!developerEnabled()) { res.status(503).json({ success: false, message: "Developer login is not configured. Set DEV_USERNAME and DEV_PASSWORD_HASH in .env." }); return; }
  if (!isDeveloperRequest(req)) { res.status(401).json({ success: false, message: "Developer sign-in required for all-clients memory." }); return; }
  next();
};
const runInput = (b: any) => ({
  // Frontend sends {url, urls:[url]}; either spelling works, and an
  // empty url means "sync from the defined connector routes".
  url: String(b?.url || b?.startUrl || (Array.isArray(b?.urls) ? b.urls[0] : "") || ""),
  maxPages: b?.maxPages !== undefined ? Number(b.maxPages) : undefined,
  status: b?.status === "draft" ? "draft" : b?.publish === false ? "draft" : "published",
  scheduleHours: b?.scheduleHours !== undefined ? (b.scheduleHours === null || b.scheduleHours === "" ? null : Number(b.scheduleHours)) : undefined,
});

/* ── portal handlers (clientKey from session, never from the request) ──── */
export const PortalMemoryController = {
  sources: wrap(async (req, res) => {
    res.json({ success: true, data: await MemorySourceService.listSources(principalOf(req).clientKey) });
  }),
  runs: wrap(async (req, res) => {
    res.json({ success: true, data: await MemorySourceService.listRuns(principalOf(req).clientKey, Number(req.query.limit) || 20) });
  }),
  due: wrap(async (req, res) => {
    res.json({ success: true, data: await MemorySourceService.dueSources(principalOf(req).clientKey) });
  }),
  runWebsite: wrap(async (req, res) => {
    const p = principalOf(req);
    const out = await runWebsiteImport(p.clientKey, { ...runInput(req.body), createdBy: p.email, actorType: "portal" });
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "memory.website.run", entity: "MemoryRun", entityId: out.run.id, metadata: { domain: out.run.domain, status: out.run.status, created: out.run.created, updated: out.run.updated, unchanged: out.run.unchanged }, ip: ipOf(req) });
    res.status(out.run.status === "failed" ? 422 : 201).json({ success: out.run.status !== "failed", data: out, ...(out.run.status === "failed" ? { message: out.summary?.message || "Website memory run created no memory — see run errors." } : {}) });
  }),
  /** Explicit memory sync: connector routes (unified botPublicAll
   *  first) + website, no URL typed needed. Classified error when no
   *  routes/website are defined or the client is knowledge-only. */
  sync: wrap(async (req, res) => {
    const p = principalOf(req);
    const out = await runWebsiteImport(p.clientKey, { ...runInput(req.body), createdBy: p.email, actorType: "portal" });
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "memory.sync", entity: "MemoryRun", entityId: out.run.id, metadata: { domain: out.run.domain, status: out.run.status, created: out.run.created, updated: out.run.updated, unchanged: out.run.unchanged }, ip: ipOf(req) });
    res.status(out.run.status === "failed" ? 422 : 201).json({ success: out.run.status !== "failed", data: out, ...(out.run.status === "failed" ? { message: out.summary?.message || "Memory sync created no memory — see run errors." } : {}) });
  }),
  refreshSource: wrap(async (req, res) => {
    const p = principalOf(req);
    const out = await refreshSource(p.clientKey, String(req.params.id), {}, p.email);
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "memory.website.refresh", entity: "MemoryRun", entityId: out.run.id, metadata: { domain: out.run.domain, status: out.run.status }, ip: ipOf(req) });
    res.json({ success: true, data: out });
  }),
  setSchedule: wrap(async (req, res) => {
    const p = principalOf(req);
    const hours = (req.body as any)?.scheduleHours;
    const out = await MemorySourceService.setSchedule(p.clientKey, String(req.params.id), hours === null || hours === "" || hours === undefined ? null : Number(hours));
    if (!out) { res.status(404).json({ success: false, message: "Website source not found for this client." }); return; }
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "memory.website.schedule", entity: "MemorySource", entityId: out.id, metadata: { scheduleHours: out.scheduleHours }, ip: ipOf(req) });
    res.json({ success: true, data: out });
  }),
  deleteSource: wrap(async (req, res) => {
    const p = principalOf(req);
    const out = await MemorySourceService.deleteSource(p.clientKey, String(req.params.id));
    if (!out) { res.status(404).json({ success: false, message: "Website source not found for this client." }); return; }
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "memory.website.delete-source", entity: "MemorySource", entityId: String(req.params.id), metadata: out, ip: ipOf(req) });
    res.json({ success: true, data: { id: String(req.params.id), ...out } });
  }),
  deleteByDomainOrRun: wrap(async (req, res) => {
    const p = principalOf(req);
    const domain = String((req.body as any)?.domain || req.query.domain || "") || undefined;
    const runId = String((req.body as any)?.runId || req.query.runId || "") || undefined;
    if (!domain && !runId) throw new KbError(400, "Give a domain or runId whose website entries should be deleted.");
    const deletedEntries = await MemorySourceService.deleteByDomainOrRun(p.clientKey, { domain, runId });
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "memory.website.delete-entries", metadata: { domain, runId, deletedEntries }, ip: ipOf(req) });
    res.json({ success: true, data: { domain: domain || null, runId: runId || null, deletedEntries } });
  }),
  storage: wrap(async (req, res) => {
    res.json({ success: true, data: await memoryStorage(principalOf(req).clientKey) });
  }),
  testRetrieval: wrap(async (req, res) => {
    const p = principalOf(req);
    const query = String((req.body as any)?.query || (req.body as any)?.message || "").trim();
    if (!query) throw new KbError(400, "Give a query to test retrieval with.");
    res.json({ success: true, data: await testRetrieval(p.clientKey, query, { includePrivate: !!(req.body as any)?.includePrivate, language: (req.body as any)?.language, topK: Number((req.body as any)?.topK) || undefined }) });
  }),
};

/** Register portal memory routes on the knowledge router (before /:id). */
export function mountPortalMemoryRoutes(router: Router): void {
  router.get("/storage", PortalMemoryController.storage);
  router.get("/website/sources", PortalMemoryController.sources);
  router.get("/website/runs", PortalMemoryController.runs);
  router.get("/website/due", PortalMemoryController.due);
  router.post("/website/run", requirePortalRole("staff"), PortalMemoryController.runWebsite);
  router.post("/website/sync", requirePortalRole("staff"), PortalMemoryController.sync);
  router.post("/sync", requirePortalRole("staff"), PortalMemoryController.sync);
  router.post("/website/sources/:id/refresh", requirePortalRole("staff"), PortalMemoryController.refreshSource);
  router.patch("/website/sources/:id", requirePortalRole("staff"), PortalMemoryController.setSchedule);
  router.delete("/website/sources/:id", requirePortalRole("staff"), PortalMemoryController.deleteSource);
  router.post("/website/delete-source", requirePortalRole("staff"), PortalMemoryController.deleteByDomainOrRun);
  router.post("/test-retrieval", PortalMemoryController.testRetrieval);
  // flat aliases
  router.get("/sources", PortalMemoryController.sources);
  router.get("/runs", PortalMemoryController.runs);
}

/* ── developer all-clients router ───────────────────────────────────────── */
const dev = Router();
dev.use(requireDeveloperOnly);
dev.get("/", wrap(async (req, res) => {
  res.json({ success: true, data: await listAllMemory({
    clientKey: String(req.query.clientKey || "") || undefined,
    source: String(req.query.source || req.query.sourceType || "") || undefined,
    status: String(req.query.status || "") || undefined,
    conversionStatus: String(req.query.conversionStatus || "") || undefined,
    routeType: String(req.query.routeType || "") || undefined,
    search: String(req.query.search || "") || undefined,
    limit: Number(req.query.limit) || undefined,
  }) });
}));
dev.get("/clients", wrap(async (_req, res) => { res.json({ success: true, data: await memoryClientsSummary() }); }));
dev.get("/audit", wrap(async (req, res) => {
  res.json({ success: true, data: await memoryAudit({ clientKey: String(req.query.clientKey || "") || undefined, limit: Number(req.query.limit) || undefined }) });
}));
dev.get("/due", wrap(async (_req, res) => { res.json({ success: true, data: await MemorySourceService.dueSources() }); }));
dev.post("/run-due", wrap(async (req, res) => {
  const out = await runDueSources();
  void audit({ actorType: "developer", action: "memory.website.run-due", metadata: { ran: out.ran }, ip: ipOf(req) });
  res.json({ success: true, data: out });
}));
dev.get("/clients/:clientKey", wrap(async (req, res) => {
  res.json({ success: true, data: await clientMemory(String(req.params.clientKey)) });
}));
dev.post("/clients/:clientKey/website/run", wrap(async (req, res) => {
  const clientKey = String(req.params.clientKey);
  const out = await runWebsiteImport(clientKey, { ...runInput(req.body), createdBy: "developer", actorType: "developer" });
  void audit({ clientKey, actorType: "developer", action: "memory.website.run", entity: "MemoryRun", entityId: out.run.id, metadata: { domain: out.run.domain, status: out.run.status, created: out.run.created, updated: out.run.updated, unchanged: out.run.unchanged }, ip: ipOf(req) });
  res.status(out.run.status === "failed" ? 422 : 201).json({ success: out.run.status !== "failed", data: out, ...(out.run.status === "failed" ? { message: out.summary?.message } : {}) });
}));
dev.post("/clients/:clientKey/website/sources/:id/refresh", wrap(async (req, res) => {
  const clientKey = String(req.params.clientKey);
  const out = await refreshSource(clientKey, String(req.params.id), {}, "developer");
  void audit({ clientKey, actorType: "developer", action: "memory.website.refresh", entity: "MemoryRun", entityId: out.run.id, metadata: { domain: out.run.domain, status: out.run.status }, ip: ipOf(req) });
  res.json({ success: true, data: out });
}));
dev.patch("/clients/:clientKey/website/sources/:id", wrap(async (req, res) => {
  const hours = (req.body as any)?.scheduleHours;
  const out = await MemorySourceService.setSchedule(String(req.params.clientKey), String(req.params.id), hours === null || hours === "" || hours === undefined ? null : Number(hours));
  if (!out) { res.status(404).json({ success: false, message: "Website source not found for this client." }); return; }
  res.json({ success: true, data: out });
}));
dev.delete("/clients/:clientKey/website/sources/:id", wrap(async (req, res) => {
  const clientKey = String(req.params.clientKey);
  const out = await MemorySourceService.deleteSource(clientKey, String(req.params.id));
  if (!out) { res.status(404).json({ success: false, message: "Website source not found for this client." }); return; }
  void audit({ clientKey, actorType: "developer", action: "memory.website.delete-source", entity: "MemorySource", entityId: String(req.params.id), metadata: out, ip: ipOf(req) });
  res.json({ success: true, data: { id: String(req.params.id), ...out } });
}));
dev.get("/clients/:clientKey/storage", wrap(async (req, res) => {
  res.json({ success: true, data: await memoryStorage(String(req.params.clientKey)) });
}));
/* Owner manual-memory CRUD (same service as portal, any client). */
dev.get("/clients/:clientKey/entries", wrap(async (req, res) => {
  res.json({ success: true, data: await KnowledgeBaseService.list(String(req.params.clientKey), {
    status: String(req.query.status || "") || undefined, search: String(req.query.search || "") || undefined,
    sourceType: String(req.query.sourceType || req.query.source || "") || undefined,
    category: String(req.query.category || "") || undefined, limit: Number(req.query.limit) || undefined }) });
}));
dev.post("/clients/:clientKey/entries", wrap(async (req, res) => {
  const clientKey = String(req.params.clientKey);
  const body = { ...(req.body || {}) };
  if (body.status === undefined && body.publish === undefined && body.published === undefined)
    body.status = "published"; // owner-added memory is usable immediately
  const out = await KnowledgeBaseService.create(clientKey, { ...body, sourceType: body.sourceType || "manual" }, "owner");
  void audit({ clientKey, actorType: "owner", action: "knowledge.create", entity: "KnowledgeEntry", entityId: out.entry.id, ip: ipOf(req) });
  res.status(201).json({ success: true, data: out });
}));
dev.get("/clients/:clientKey/entries/:id", wrap(async (req, res) => {
  const entry = await KnowledgeBaseService.get(String(req.params.clientKey), String(req.params.id));
  if (!entry) throw new KbError(404, "Memory entry not found for this client.", "MEMORY_ENTRY_NOT_FOUND");
  res.json({ success: true, data: entry });
}));
const ownerEntryUpdate = wrap(async (req, res) => {
  const clientKey = String(req.params.clientKey);
  const out = await KnowledgeBaseService.update(clientKey, String(req.params.id), req.body || {});
  if (!out) throw new KbError(404, "Memory entry not found for this client.", "MEMORY_ENTRY_NOT_FOUND");
  void audit({ clientKey, actorType: "owner", action: "knowledge.update", entity: "KnowledgeEntry", entityId: out.entry.id, metadata: { status: out.entry.status, category: out.entry.category }, ip: ipOf(req) });
  res.json({ success: true, data: out });
});
dev.put("/clients/:clientKey/entries/:id", ownerEntryUpdate);
dev.patch("/clients/:clientKey/entries/:id", ownerEntryUpdate);
dev.delete("/clients/:clientKey/entries/:id", wrap(async (req, res) => {
  const clientKey = String(req.params.clientKey);
  const ok = await KnowledgeBaseService.remove(clientKey, String(req.params.id));
  if (!ok) throw new KbError(404, "Memory entry not found for this client.", "MEMORY_ENTRY_NOT_FOUND");
  void audit({ clientKey, actorType: "owner", action: "knowledge.delete", entity: "KnowledgeEntry", entityId: String(req.params.id), ip: ipOf(req) });
  res.json({ success: true, data: { id: String(req.params.id), deleted: true } });
}));
dev.post("/clients/:clientKey/sync", wrap(async (req, res) => {
  const clientKey = String(req.params.clientKey);
  const out = await runWebsiteImport(clientKey, { ...runInput(req.body), createdBy: "developer", actorType: "developer" });
  void audit({ clientKey, actorType: "developer", action: "memory.sync", entity: "MemoryRun", entityId: out.run.id, metadata: { domain: out.run.domain, status: out.run.status, created: out.run.created, updated: out.run.updated, unchanged: out.run.unchanged }, ip: ipOf(req) });
  res.status(out.run.status === "failed" ? 422 : 201).json({ success: out.run.status !== "failed", data: out, ...(out.run.status === "failed" ? { message: out.summary?.message } : {}) });
}));
dev.post("/clients/:clientKey/website/sync", wrap(async (req, res) => {
  const clientKey = String(req.params.clientKey);
  const out = await runWebsiteImport(clientKey, { ...runInput(req.body), createdBy: "developer", actorType: "developer" });
  void audit({ clientKey, actorType: "developer", action: "memory.sync", entity: "MemoryRun", entityId: out.run.id, metadata: { domain: out.run.domain, status: out.run.status }, ip: ipOf(req) });
  res.status(out.run.status === "failed" ? 422 : 201).json({ success: out.run.status !== "failed", data: out, ...(out.run.status === "failed" ? { message: out.summary?.message } : {}) });
}));
dev.get("/clients/:clientKey/website/sources", wrap(async (req, res) => {
  res.json({ success: true, data: await listSourcesEnriched(String(req.params.clientKey)) });
}));
dev.get("/clients/:clientKey/website/runs", wrap(async (req, res) => {
  res.json({ success: true, data: await MemorySourceService.listRuns(String(req.params.clientKey), Number(req.query.limit) || 20) });
}));
/* Owner documents (parity with portal /memory/documents). */
const ownerUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
dev.get("/clients/:clientKey/documents", wrap(async (req, res) => {
  res.json({ success: true, data: await listDocuments(String(req.params.clientKey), req.query) });
}));
dev.post("/clients/:clientKey/documents",
  (req: Request, res: Response, next: NextFunction) => ownerUpload.single("file")(req, res, (err: any) => {
    if (!err) return next();
    const tooLarge = err.code === "LIMIT_FILE_SIZE";
    res.status(tooLarge ? 413 : 400).json({ success: false,
      code: tooLarge ? "DOCUMENT_TOO_LARGE" : "DOCUMENT_REQUIRED",
      message: tooLarge ? "File is too large (max 5 MB)." : `Upload failed: ${err.message}` });
  }),
  wrap(async (req, res) => {
    const out = await uploadDocument(String(req.params.clientKey), (req as any).file, req.body || {},
      { userId: "owner", email: "owner", ip: ipOf(req), actorType: "owner" });
    res.status(201).json({ success: true, data: out });
  }));
dev.post("/clients/:clientKey/documents/:id/reindex", wrap(async (req, res) => {
  res.json({ success: true, data: await reindexDocument(String(req.params.clientKey), String(req.params.id),
    { userId: "owner", ip: ipOf(req), actorType: "owner" }) });
}));
dev.delete("/clients/:clientKey/documents/:id", wrap(async (req, res) => {
  res.json({ success: true, data: await deleteDocument(String(req.params.clientKey), String(req.params.id),
    { userId: "owner", ip: ipOf(req), actorType: "owner" }) });
}));
dev.post("/clients/:clientKey/test-retrieval", wrap(async (req, res) => {
  const query = String((req.body as any)?.query || (req.body as any)?.message || "").trim();
  if (!query) throw new KbError(400, "Give a query to test retrieval with.");
  res.json({ success: true, data: await testRetrieval(String(req.params.clientKey), query, { includePrivate: !!(req.body as any)?.includePrivate }) });
}));
export const DeveloperMemoryRoutes = dev;
