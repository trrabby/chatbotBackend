import { Router } from "express";
import { LicenseService } from "../License/license.service";
import { requireChatbotLicense } from "../License/license.middleware";
import { StockAlertsController } from "./stockalerts.controller";
const chat = Router();
chat.post("/stock-alerts", requireChatbotLicense, async (req, res, next) => {
  const d = await LicenseService.isFeatureEnabled((req as any).clientKey || "", "chatbotStockAlerts");
  if (!d.enabled) { res.status(403).json({ success: false, message: "Stock alerts are not enabled for this shop.", reason: d.reason }); return; }
  next();
}, StockAlertsController.subscribe);
const admin = Router();
admin.get("/stock-alerts", StockAlertsController.list);
admin.post("/stock-alerts/check", StockAlertsController.check);
export const StockChatRoutes = chat;
export const StockAdminRoutes = admin;
