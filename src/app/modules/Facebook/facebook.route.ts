import { Router } from "express";
import { requireAdmin } from "../Admin/admin.auth";
import { FacebookController } from "./facebook.controller";
import { fbActivityLog } from "./facebook.service";
import { fbConfig, fbMissingConfig, isFbConfigured } from "./facebook.config";

/** V5.5 Facebook routes: webhook + admin-visible activity log. */
const router = Router();
router.get("/webhook", FacebookController.verifyWebhook);
router.post("/webhook", FacebookController.receiveWebhook);
/** GET /api/facebook/activity — admin only; failures are visible here and in server logs. */
router.get("/activity", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  res.json({ success: true, data: {
    configured: isFbConfigured(), missing: fbMissingConfig(), autoReplyEnabled: fbConfig.autoReplyEnabled,
    messengerOrdersEnabled: fbConfig.messengerOrdersEnabled, pageId: fbConfig.pageId || null,
    activity: [...fbActivityLog].reverse().slice(0, 200),
  } });
});
export const FacebookRoutes = router;
