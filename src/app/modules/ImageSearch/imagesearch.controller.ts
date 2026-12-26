import { Request, Response } from "express";
import { ImageSearchService } from "./imagesearch.service";
import { detectImageMime } from "./storage";
import { imageConfig } from "../../../config/ai.config";
export const ImageSearchController = {
  search: async (req: Request, res: Response) => {
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) { res.status(400).json({ success: false, message: "No image file received (form field name: 'image')." }); return; }
    if (file.buffer.length > imageConfig.maxBytes) { res.status(413).json({ success: false, message: `Image is too large. Maximum size is ${Math.round(imageConfig.maxBytes / 1024 / 1024)} MB.` }); return; }
    const realMime = detectImageMime(file.buffer);
    if (!realMime) { res.status(400).json({ success: false, message: "That file is not a real JPG, PNG, GIF or WebP image." }); return; }
    const data = await ImageSearchService.search((req as any).clientKey || "", {
      buffer: file.buffer, originalName: file.originalname, mime: realMime,
      sessionId: req.body?.sessionId ? String(req.body.sessionId) : undefined,
      caption: req.body?.caption ? String(req.body.caption) : req.body?.text ? String(req.body.text) : undefined,
      language: req.body?.language === "bn" || req.body?.language === "en" ? req.body.language : undefined,
    });
    res.json({ success: true, data });
  },
};
