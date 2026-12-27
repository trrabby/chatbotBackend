/** V6 K-01/P-04 — knowledge CRUD + upload, always portal-authenticated and
 *  clientKey-scoped. Mounted at /api/portal/knowledge and /api/knowledge-base. */
import { Request, Response, Router } from "express";
import multer from "multer";
import { audit, ipOf } from "../Platform/platform.audit";
import { principalOf, requirePortal, requirePortalRole } from "../Portal/portal.auth";
import { extractUploadText, KbError, KnowledgeBaseService } from "./knowledgebase.service";
import { mountPortalMemoryRoutes } from "./memory.controller";
import { errorBody } from "../../../shared/errors";

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try { await fn(req, res); }
  catch (e) {
    if (!(e instanceof KbError) && !((e as any)?.status < 500)) console.error("[knowledge-base] error:", (e as Error)?.stack || e);
    const { status, body } = errorBody(e); res.status(status).json(body);
  }
};
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

export const KnowledgeBaseController = {
  list: wrap(async (req, res) => {
    const p = principalOf(req);
    if (req.query.page !== undefined || req.query.pageSize !== undefined) {
      res.json({ success: true, data: await KnowledgeBaseService.listPaged(p.clientKey, {
        page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 20,
        status: String(req.query.status || "") || undefined,
        search: String(req.query.search || "") || undefined,
        sourceType: String(req.query.sourceType || req.query.source || "") || undefined,
      }) });
      return;
    }
    res.json({ success: true, data: await KnowledgeBaseService.list(p.clientKey, {
      status: String(req.query.status || "") || undefined,
      visibility: String(req.query.visibility || "") || undefined,
      search: String(req.query.search || "") || undefined,
      sourceType: String(req.query.sourceType || req.query.source || "") || undefined,
      routeType: String(req.query.routeType || "") || undefined,
      conversionStatus: String(req.query.conversionStatus || "") || undefined,
      category: String(req.query.category || "") || undefined,
      limit: Number(req.query.limit) || undefined,
    }) });
  }),
  get: wrap(async (req, res) => {
    const entry = await KnowledgeBaseService.get(principalOf(req).clientKey, String(req.params.id));
    if (!entry) { res.status(404).json({ success: false, message: "Knowledge entry not found for this client." }); return; }
    res.json({ success: true, data: entry });
  }),
  create: wrap(async (req, res) => {
    const p = principalOf(req);
    // Manual memory added in the portal is usable immediately:
    // published unless the caller explicitly asks for a draft.
    const body = { ...(req.body || {}) };
    if (body.status === undefined && body.publish === undefined && body.published === undefined)
      body.status = "published";
    const out = await KnowledgeBaseService.create(p.clientKey, body, p.email);
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "knowledge.create", entity: "KnowledgeEntry", entityId: out.entry.id, ip: ipOf(req) });
    res.status(201).json({ success: true, data: out });
  }),
  update: wrap(async (req, res) => {
    const p = principalOf(req);
    const out = await KnowledgeBaseService.update(p.clientKey, String(req.params.id), req.body || {});
    if (!out) { res.status(404).json({ success: false, message: "Knowledge entry not found for this client." }); return; }
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "knowledge.update", entity: "KnowledgeEntry", entityId: out.entry.id, metadata: { status: out.entry.status }, ip: ipOf(req) });
    res.json({ success: true, data: out });
  }),
  remove: wrap(async (req, res) => {
    const p = principalOf(req);
    const ok = await KnowledgeBaseService.remove(p.clientKey, String(req.params.id));
    if (!ok) { res.status(404).json({ success: false, message: "Knowledge entry not found for this client." }); return; }
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "knowledge.delete", entity: "KnowledgeEntry", entityId: String(req.params.id), ip: ipOf(req) });
    res.json({ success: true, data: { id: String(req.params.id), deleted: true } });
  }),
  /** Multipart: file + optional title/language/visibility/status fields. */
  upload: wrap(async (req, res) => {
    const p = principalOf(req);
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) { res.status(400).json({ success: false, message: "Attach a .txt, .md, .pdf or .docx file as form field \"file\"." }); return; }
    const extracted = extractUploadText(file.originalname, file.buffer);
    if (!extracted.text) throw new KbError(422, "No text could be extracted from this file.");
    const b = (req.body || {}) as any;
    const out = await KnowledgeBaseService.create(p.clientKey, {
      title: String(b.title || file.originalname.replace(/\.[^.]+$/, "")).slice(0, 200),
      body: extracted.text,
      language: b.language, visibility: b.visibility,
      status: b.status || "published", expiresAt: b.expiresAt,
      sourceType: "upload", sourceName: file.originalname,
      metadata: { format: extracted.format, bytes: file.size, ...(extracted.partial ? { extractionNote: extracted.partial } : {}) },
    }, p.email);
    void audit({ clientKey: p.clientKey, actorType: "portal", actorId: p.userId, action: "knowledge.upload", entity: "KnowledgeEntry", entityId: out.entry.id, metadata: { format: extracted.format }, ip: ipOf(req) });
    res.status(201).json({ success: true, data: { ...out, extraction: { format: extracted.format, chars: extracted.text.length, partial: extracted.partial || null } } });
  }),
};

const router = Router();
router.use(requirePortal);
mountPortalMemoryRoutes(router); // memory: website sources/runs/run + test retrieval (before /:id)
router.get("/", KnowledgeBaseController.list);
router.post("/upload", requirePortalRole("staff"), (req, res, next) =>
  upload.single("file")(req, res, (err: any) => err
    ? res.status(err.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ success: false, code: err.code === "LIMIT_FILE_SIZE" ? "DOCUMENT_TOO_LARGE" : "DOCUMENT_REQUIRED", message: err.code === "LIMIT_FILE_SIZE" ? "File is too large (max 5 MB)." : `Upload failed: ${err.message}`, messageBn: err.code === "LIMIT_FILE_SIZE" ? "ফাইলটি বেশি বড় (সর্বোচ্চ ৫ MB)।" : "একটি ফাইল সংযুক্ত করুন।" })
    : next()), KnowledgeBaseController.upload);
router.post("/", requirePortalRole("staff"), KnowledgeBaseController.create);
router.get("/:id", KnowledgeBaseController.get);
router.put("/:id", requirePortalRole("staff"), KnowledgeBaseController.update);
router.patch("/:id", requirePortalRole("staff"), KnowledgeBaseController.update);
router.delete("/:id", requirePortalRole("staff"), KnowledgeBaseController.remove);
export const KnowledgeBaseRoutes = router;
