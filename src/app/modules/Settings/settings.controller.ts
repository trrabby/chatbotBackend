import { Request, Response } from "express";
import { config } from "../../../config";
import { LicenseService } from "../License/license.service";
import { SettingsService } from "./settings.service";
import { isDeveloperRequest } from "../Developer/dev.auth";
import { getSettingsConnection } from "./settings.connection";
import { audit, ipOf } from "../Platform/platform.audit";
import { resolveClientTheme } from "./theme.service";

/**
 * V3.2 settings endpoints.
 * - GET  /api/config          public resolved config (NEVER secrets)
 * - GET  /api/admin/settings  admin view (secrets shown as set/not-set only)
 * - POST /api/admin/settings  save edits
 *
 * Admin auth has two modes:
 *  A) Integrated: header `x-shop-jwt` (or body.shopJwt) — the already
 *     logged-in SHOP user's token. The shop's GET /auth/me decides; only
 *     ADMIN / SUPER_ADMIN may proceed. Edits WRITE THROUGH to the shop's
 *     PATCH /site-settings/admin; a failed write is surfaced, never saved
 *     locally instead.
 *  B) Standalone: header `x-chatbot-admin-key` (existing behaviour for other
 *     shops). Edits save to this service's own DB overrides.
 */
const shopJwtOf = (req: Request): string => String(req.header("x-shop-jwt") || (req.body as any)?.shopJwt || "");

export const SettingsController = {
  /** Public resolved config so the widget / any frontend can hide itself and
   *  pick up title, greeting, colour, language and backend URL. */
  publicConfig: async (req: Request, res: Response) => {
    const clientKey = String(req.query.clientKey || req.header("x-chatbot-client-key") || "");
    const pub = await SettingsService.getPublicConfig(clientKey || undefined);   // V5.4: per-client overrides
    let enabled = pub.show;
    let reason: string | undefined;
    if (clientKey) {
      const d = await LicenseService.isChatbotEnabled(clientKey);
      enabled = pub.show && d.enabled;
      if (!pub.show) reason = "chatbot_show=false in settings";
      else if (!d.enabled) reason = d.reason;
    }
    // Same widget theme contract as /api/license/public-config.
    const theme = await resolveClientTheme(clientKey, {
      primaryColor: pub.primaryColor, accentColor: pub.accentColor,
    }).catch(() => null);
    res.json({ success: true, data: { ...pub, enabled, reason,
      ...(theme ? { primaryColor: theme.primary, accentColor: theme.accent, theme } : {}) } });
  },

  adminGet: async (req: Request, res: Response) => {
    // V6 T-01/T-02: ?clientKey= scopes the view; a shop-JWT admin is bound to its own client.
    const requestedClient = String(req.query.clientKey || "");
    const jwt = shopJwtOf(req);
    const connection = await getSettingsConnection(requestedClient || undefined, { shopJwt: jwt || undefined });
    if (jwt) {
      const user = await SettingsService.verifyShopUser(jwt, connection.siteBaseUrl || undefined);
      if (!user) { res.status(401).json({ success: false, message: "Shop login could not be verified. Please log in to the shop again." }); return; }
      if (!SettingsService.isShopAdmin(user)) { res.status(403).json({ success: false, message: "Only shop ADMIN / SUPER_ADMIN users can change chatbot settings.", user: { name: user.name, email: user.email, role: user.role } }); return; }
      if (requestedClient && config.clientKey && requestedClient !== config.clientKey) { res.status(403).json({ success: false, message: "This shop login can only access its own shop's settings." }); return; }
      const resolved = await SettingsService.getResolved(requestedClient || undefined);
      res.json({ success: true, data: { mode: "shop", writeThrough: true, clientKey: requestedClient || config.clientKey || "default", user: { name: user.name, email: user.email, role: user.role }, connection, settings: SettingsService.adminViewFrom(resolved) } });
      return;
    }
    if (!isDeveloperRequest(req) && (!config.adminKey ? !(process.env.CHATBOT_ALLOW_INSECURE_ADMIN === "true" && process.env.NODE_ENV !== "production") : req.header("x-chatbot-admin-key") !== config.adminKey)) { res.status(401).json({ success: false, message: "Provide a shop admin login (x-shop-jwt) or a valid server service key." }); return; }
    const resolved = await SettingsService.getResolved(requestedClient || undefined);
    res.json({ success: true, data: { mode: connection.master === "site" ? "site-readonly" : "standalone", writeThrough: false, clientKey: requestedClient || config.clientKey || "default", user: null, connection, settings: SettingsService.adminViewFrom(resolved) } });
  },

  adminSave: async (req: Request, res: Response) => {
    const body = (req.body || {}) as any;
    const values = SettingsService.sanitiseIncomingValues(body.values || {});
    if (!Object.keys(values).length) { res.status(400).json({ success: false, message: "No settings to save (blank secrets are kept, not cleared)." }); return; }
    const jwt = shopJwtOf(req);
    const targetClient = String(body.clientKey || req.query.clientKey || "");
    const connection = await getSettingsConnection(targetClient || undefined, { shopJwt: jwt || undefined, probe: false });
    if (jwt) {
      const user = await SettingsService.verifyShopUser(jwt, connection.siteBaseUrl || undefined);
      if (!user) { res.status(401).json({ success: false, message: "Shop login could not be verified. Please log in to the shop again." }); return; }
      if (!SettingsService.isShopAdmin(user)) { res.status(403).json({ success: false, message: "Only shop ADMIN / SUPER_ADMIN users can change chatbot settings.", user: { name: user.name, email: user.email, role: user.role } }); return; }
      try {
        const data = await SettingsService.writeThroughToShop(jwt, values, connection.siteBaseUrl || undefined);
        res.json({ success: true, data: { mode: "shop", savedTo: "shop SiteSettings", updated: data } });
      } catch (e) {
        // Surface the shop's refusal (role/licence/validation). Do NOT save locally.
        res.status(502).json({ success: false, message: `Could not save to the shop: ${(e as Error).message}. Nothing was saved locally.` });
      }
      return;
    }
    if (!isDeveloperRequest(req) && (!config.adminKey ? !(process.env.CHATBOT_ALLOW_INSECURE_ADMIN === "true" && process.env.NODE_ENV !== "production") : req.header("x-chatbot-admin-key") !== config.adminKey)) { res.status(401).json({ success: false, message: "Provide a shop admin login (x-shop-jwt) or a valid server service key." }); return; }
    if (!connection.editable) {
      void audit({ clientKey: connection.clientKey, actorType: "admin", action: "settings.save.refused.site-master", metadata: { keys: Object.keys(values), masterReason: connection.masterReason }, ip: ipOf(req) });
      res.status(403).json({ success: false, message: `${connection.line} ${connection.howToEnable || ""}`.trim(), connection });
      return;
    }
    try {
      // V6 T-01: standalone saves land in THIS client's rows, never another's.
      await SettingsService.saveDbOverrides(values, targetClient || undefined);
      res.json({ success: true, data: { mode: "standalone", savedTo: "chatbot DB overrides", clientKey: targetClient || config.clientKey || "default" } });
    } catch (e) {
      console.error("[settings] save error:", (e as Error)?.stack || e); res.status(500).json({ success: false, message: "Could not save settings. Please try again; the error has been logged." });
    }
  },
};
