import { Router } from "express";
import multer from "multer";
import { imageConfig } from "../../../config/ai.config";
import { LicenseService } from "../License/license.service";
import { requireChatbotLicense } from "../License/license.middleware";
import { ImageSearchController } from "./imagesearch.controller";
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: imageConfig.maxBytes },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype.startsWith("image/")) });
const router = Router();
// Main chatbot license first, then the V2 sub-feature key "chatbotImageSearch"
// in the same WebCraft features-map pattern (open mode = allowed locally).
router.post("/image-search", requireChatbotLicense, async (req, res, next) => {
  const d = await LicenseService.isFeatureEnabled((req as any).clientKey || "", "chatbotImageSearch");
  if (!d.enabled) { res.status(403).json({ success: false, message: "Picture search is not enabled for this shop.", reason: d.reason }); return; }
  next();
}, upload.single("image"), ImageSearchController.search);
export const ImageSearchRoutes = router;
