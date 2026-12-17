import { Request, Response } from "express";
import { requireAdmin } from "../Admin/admin.auth";
import { SetupService } from "./setup.service";

/** V4.2: GET /api/setup/status — the live setup checklist as JSON. */
export const SetupController = {
  status: async (_req: Request, res: Response) => {
    const status = await SetupService.getStatus();
    res.json(status);
  },
  /**
   * V4.6: POST /api/setup/test-ai — a REAL AI round-trip (actual prompt,
   * actual reply or the provider's real error). Protected like the other
   * admin endpoints (requireAdmin: shop ADMIN/SUPER_ADMIN JWT via
   * x-shop-jwt, or the standalone x-chatbot-admin-key) because it spends
   * AI quota — the public status checklist stays public, this does not.
   */
  testAi: async (req: Request, res: Response) => {
    if (!(await requireAdmin(req, res))) return;
    const result = await SetupService.testAi();
    res.json(result);
  },
};
