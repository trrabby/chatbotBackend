import { NextFunction, Request, Response } from "express";
import { shopContext } from "../ShopConnector/shopcontext";
import { LicenseService, licenseFixFor } from "./license.service";
export const requireChatbotLicense = async (req: Request, res: Response, next: NextFunction) => {
  const clientKey = String(req.header("x-chatbot-client-key") || req.query.clientKey || "");
  const decision = await LicenseService.isChatbotEnabled(clientKey);
  if (!decision.enabled) { res.status(403).json({ success: false, message: "Chatbot is not enabled for this shop.", reason: decision.reason, fix: licenseFixFor(decision.reason), setup: "/setup" }); return; }
  (req as any).clientKey = clientKey;
  // V3 multi-store: run the rest of the request inside this client's shop
  // context (its own shop API base URL when its client_configs row sets one;
  // otherwise ShopConnector falls back to the .env single-store config).
  const baseUrl = await LicenseService.getClientShopBaseUrl(clientKey).catch(() => undefined);
  shopContext.run({ baseUrl }, next);
};
