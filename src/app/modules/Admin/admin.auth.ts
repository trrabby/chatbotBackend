import { Request, Response } from "express";
import { config } from "../../../config";
import { SettingsService } from "../Settings/settings.service";
import { isDeveloperRequest } from "../Developer/dev.auth";

/**
 * Shared admin auth for V4 admin endpoints (Leads, Exports), extracted from
 * SettingsController's two modes:
 *  A) Integrated: header `x-shop-jwt` — the already logged-in SHOP user's
 *     token. The shop's GET /auth/me decides; only ADMIN / SUPER_ADMIN pass.
 *  B) Server service key: header `x-chatbot-admin-key` must match config.adminKey
 *     (CHATBOT_ADMIN_KEY, kept for compat; server-to-server only, no human login UI).
 *     FAIL CLOSED: no service key configured = standalone admin refused,
 *     except explicit local-dev flag CHATBOT_ALLOW_INSECURE_ADMIN=true.
 * Returns true when the request may proceed; otherwise the error response
 * has already been sent and the caller must return immediately.
 */
export async function requireAdmin(req: Request, res: Response): Promise<boolean> {
  if (isDeveloperRequest(req)) { (req as any).adminVia = "developer"; return true; }
  const jwt = String(req.header("x-shop-jwt") || "");
  if (jwt) {
    const user = await SettingsService.verifyShopUser(jwt);
    if (!user) {
      res.status(401).json({ success: false, message: "Shop login could not be verified. Please log in to the shop again." });
      return false;
    }
    if (!SettingsService.isShopAdmin(user)) {
      res.status(403).json({ success: false, message: "Only shop ADMIN / SUPER_ADMIN users can do this.", user: { name: user.name, email: user.email, role: user.role } });
      return false;
    }
    (req as any).adminVia = "shop-jwt";
    return true;
  }
  if (!config.adminKey) {
    if (process.env.CHATBOT_ALLOW_INSECURE_ADMIN === "true" && process.env.NODE_ENV !== "production") { console.warn("[admin] CHATBOT_ALLOW_INSECURE_ADMIN=true — standalone admin open (local dev only)"); (req as any).adminVia = "insecure-dev"; return true; }
    res.status(503).json({ success: false, message: "Admin is not configured on this server. Set the server service key CHATBOT_ADMIN_KEY in .env, or sign in with a shop ADMIN / SUPER_ADMIN login." });
    return false;
  }
  if (req.header("x-chatbot-admin-key") !== config.adminKey) {
    res.status(401).json({ success: false, message: "Provide a shop admin login (x-shop-jwt) or a valid server service key." });
    return false;
  }
  (req as any).adminVia = "admin-key";
  return true;
}
/** V5.5: a shop-JWT admin is bound to this deployment's own client (config.clientKey);
 *  developer / server service key may name any client. Blocks cross-shop PII export. */
export function boundClientKey(req: Request, res: Response, requested?: string): string | null {
  const want = String(requested || config.clientKey || "");
  if ((req as any).adminVia === "shop-jwt" && config.clientKey && want !== config.clientKey) {
    res.status(403).json({ success: false, message: "This shop login can only access its own shop's data." });
    return null;
  }
  return want;
}
