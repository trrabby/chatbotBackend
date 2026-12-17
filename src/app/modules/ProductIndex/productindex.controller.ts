import { Request, Response } from "express";
import { config } from "../../../config";
import { requireAdmin } from "../Admin/admin.auth";
import { ProductIndexService } from "./productindex.service";

/**
 * V5.0 admin surface for the product knowledge index — same protection
 * as every other admin endpoint (requireAdmin: shop ADMIN/SUPER_ADMIN
 * JWT via x-shop-jwt, or the standalone x-chatbot-admin-key).
 *   GET  /api/admin/product-index/status   — state, count, mode, last sync
 *   POST /api/admin/product-index/rebuild  — start a rebuild now (async:
 *        a full-catalogue sync can take a while; poll the status endpoint)
 * `clientKey` may be passed as a query/body value for multi-store
 * installs; it defaults to this install's CHATBOT_CLIENT_KEY.
 */
const clientKeyOf = (req: Request): string =>
  String(req.query?.clientKey || (req.body as any)?.clientKey || config.clientKey || "");

export const ProductIndexController = {
  status: async (req: Request, res: Response) => {
    if (!(await requireAdmin(req, res))) return;
    const status = await ProductIndexService.getStatus(clientKeyOf(req));
    res.json({ success: true, ...status });
  },
  rebuild: async (req: Request, res: Response) => {
    if (!(await requireAdmin(req, res))) return;
    const clientKey = clientKeyOf(req);
    const before = await ProductIndexService.getStatus(clientKey);
    if (before.building) {
      res.json({ success: true, started: false, message: "A product-index sync is already running for this shop.", ...before });
      return;
    }
    // Fire-and-forget: the sync pages the whole catalogue and embeds the
    // changed products; the report lands on the status endpoint.
    ProductIndexService.syncIndex(clientKey, true).catch(() => { /* the report carries the error */ });
    res.json({ success: true, started: true, message: "Product-index rebuild started. Poll GET /api/admin/product-index/status for progress and the sync report.", ...before, state: "building", building: true });
  },
};
