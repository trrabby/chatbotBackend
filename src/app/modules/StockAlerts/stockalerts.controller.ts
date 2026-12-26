import { Request, Response } from "express";
import { config } from "../../../config";
import { detectLanguage, txt } from "../Language/language";
import { StockAlertsService } from "./stockalerts.service";
import { isDeveloperRequest } from "../Developer/dev.auth";
const checkAdmin = (req: Request, res: Response): boolean => {
  if (isDeveloperRequest(req)) return true;   // V5.4
  if (config.adminKey && req.header("x-chatbot-admin-key") !== config.adminKey) { res.status(401).json({ success: false, message: "Invalid server service key" }); return false; }
  return true;
};
export const StockAlertsController = {
  // POST /api/chat/stock-alerts — license + chatbotStockAlerts gate are in the route.
  subscribe: async (req: Request, res: Response) => {
    const b = (req.body || {}) as any;
    const productRef = String(b.productId || b.productSlug || b.productRef || b.productName || "").trim();
    const sub = await StockAlertsService.subscribe((req as any).clientKey || "", {
      productRef, productName: b.productName ? String(b.productName) : undefined,
      contact: String(b.contact || ""), sessionId: b.sessionId ? String(b.sessionId) : undefined });
    if (!sub) { res.status(400).json({ success: false, message: "A product and a valid phone number or email are required." }); return; }
    const lang = detectLanguage(String(b.contact || ""));
    res.json({ success: true, data: { id: sub.id, productRef: sub.productRef, status: sub.status,
      // Phase 5: a real sender exists (email/WhatsApp/Messenger by
      // contact); delivery happens when stock returns, pending until then.
      deliveryStatus: "waiting-stock",
      reply: txt(lang, `Done — we will let you know at ${sub.contact} when "${sub.productName || sub.productRef}" is back in stock.`,
                       `হয়ে গেছে — "${sub.productName || sub.productRef}" স্টকে এলেই ${sub.contact}-এ জানিয়ে দেব।`) } });
  },
  // GET /api/admin/stock-alerts
  list: async (req: Request, res: Response) => {
    if (!checkAdmin(req, res)) return;
    res.json({ success: true, data: await StockAlertsService.list(String(req.query.clientKey || config.clientKey)) });
  },
  // POST /api/admin/stock-alerts/check — poll the shop now (future-cron entry point).
  check: async (req: Request, res: Response) => {
    if (!checkAdmin(req, res)) return;
    res.json({ success: true, data: await StockAlertsService.check(String(req.body?.clientKey || req.query.clientKey || config.clientKey)) });
  },
};
