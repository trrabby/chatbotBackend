/**
 * Media library HTTP handlers (2 Jan 2027, licence keys: none).
 *  - Portal (own client only): /api/portal/media…
 *    viewer+ reads (list / storage-usage / download), staff+ writes
 *    (upload / bulk-delete / change-urls).
 *  - Owner (any client): /api/dev/clients/:id/media… (:id = ClientConfig id
 *    or clientKey, the existing owner convention).
 * Envelope { success:true, data } / classified { success:false, code,
 * message, messageBn } like the rest of the platform.
 */
import { NextFunction, Request, Response, Router } from "express";
import multer from "multer";
import { ClassifiedError, errorBody } from "../../../shared/errors";
import { ipOf } from "../Platform/platform.audit";
import { principalOf, requirePortalRole } from "../Portal/portal.auth";
import { resolveClientKey } from "../Channels/phase5-alias";
import {
  MEDIA_ALLOWED_LABEL, MEDIA_MAX_BYTES, MediaActor,
  bulkDeleteMedia, changeMediaUrls, downloadMedia, listMedia, storageUsage, uploadMedia,
} from "./media.service";

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response) => {
    try { await fn(req, res); }
    catch (e: any) {
      if (!((e?.status || 500) < 500)) console.error("[media] error:", e?.stack || e);
      const { status, body } = errorBody(e);
      res.status(status).json(body);
    }
  };

const uploadMw = multer({ storage: multer.memoryStorage(), limits: { fileSize: MEDIA_MAX_BYTES, files: 1 } });
const uploadSingle = (req: Request, res: Response, next: NextFunction) =>
  uploadMw.single("file")(req, res, (err: any) => {
    if (!err) return next();
    const tooLarge = err.code === "LIMIT_FILE_SIZE";
    const { status, body } = errorBody(new ClassifiedError(tooLarge ? 413 : 400,
      tooLarge ? "File is too large. Maximum is 10 MB per file."
        : `Upload failed: ${String(err.message || err)}. Attach one file as form field "file" (${MEDIA_ALLOWED_LABEL}).`,
      tooLarge ? "MEDIA_FILE_TOO_LARGE" : "MEDIA_FILE_REQUIRED"));
    res.status(status).json(body);
  });

type ClientOf = (req: Request) => Promise<string>;
type ActorOf = (req: Request) => MediaActor;

const handlers = (clientOf: ClientOf, actorOf: ActorOf) => ({
  list: wrap(async (req, res) => {
    res.json({ success: true, data: await listMedia(await clientOf(req), req.query) });
  }),
  storageUsage: wrap(async (req, res) => {
    res.json({ success: true, data: await storageUsage(await clientOf(req)) });
  }),
  upload: wrap(async (req, res) => {
    const file = (req as any).file as Express.Multer.File | undefined;
    const data = await uploadMedia(await clientOf(req),
      file ? { buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype } : undefined,
      actorOf(req));
    res.status(201).json({ success: true, data });
  }),
  download: wrap(async (req, res) => {
    const { buffer, contentType, filename } = await downloadMedia(String(req.params.mediaId), await clientOf(req));
    const clean = (filename || "media-file").replace(/[\r\n"]/g, "_");
    const ascii = clean.replace(/[^\x20-\x7E]/g, "_");
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", String(buffer.length));
    res.setHeader("Content-Disposition", `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean)}`);
    res.status(200).send(buffer);
  }),
  bulkDelete: wrap(async (req, res) => {
    res.json({ success: true, data: await bulkDeleteMedia(await clientOf(req), req.body?.ids, actorOf(req)) });
  }),
  changeUrls: wrap(async (req, res) => {
    const data = await changeMediaUrls(await clientOf(req),
      { ids: req.body?.ids, newBase: req.body?.newBase, preview: req.body?.preview }, actorOf(req));
    res.json({ success: true, data });
  }),
});

/** Mount inside the portal router AFTER requirePortal. */
export function registerPortalMediaRoutes(router: Router): void {
  const h = handlers(
    async (req) => principalOf(req).clientKey,
    (req) => ({ actorType: "portal", actorId: principalOf(req).userId, ip: ipOf(req) }),
  );
  router.get("/media", h.list);
  router.get("/media/storage-usage", h.storageUsage);
  router.post("/media/upload", requirePortalRole("staff"), uploadSingle, h.upload);
  router.post("/media", requirePortalRole("staff"), uploadSingle, h.upload); // alias
  router.get("/media/:mediaId/download", h.download);
  router.post("/media/bulk-delete", requirePortalRole("staff"), h.bulkDelete);
  router.post("/media/change-urls", requirePortalRole("staff"), h.changeUrls);
}

/** Mount inside the owner router AFTER requireDeveloper. */
export function registerOwnerMediaRoutes(router: Router): void {
  const h = handlers(
    async (req) => resolveClientKey(String(req.params.id)),
    (req) => ({ actorType: "owner", actorId: "owner", ip: ipOf(req) }),
  );
  router.get("/clients/:id/media", h.list);
  router.get("/clients/:id/media/storage-usage", h.storageUsage);
  router.post("/clients/:id/media/upload", uploadSingle, h.upload);
  router.post("/clients/:id/media", uploadSingle, h.upload); // alias
  router.get("/clients/:id/media/:mediaId/download", h.download);
  router.post("/clients/:id/media/bulk-delete", h.bulkDelete);
  router.post("/clients/:id/media/change-urls", h.changeUrls);
}
