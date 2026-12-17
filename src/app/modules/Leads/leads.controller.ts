import { Request, Response } from "express";
import { config } from "../../../config";
import { boundClientKey, requireAdmin } from "../Admin/admin.auth";
import { LeadsService } from "./leads.service";
/** V4 admin leads: list/search/filter per shop + status updates.
 *  Auth: shop JWT (ADMIN/SUPER_ADMIN) or the server service key —
 *  see Admin/admin.auth.ts. */
export const LeadsController = {
  list: async (req: Request, res: Response) => {
    if (!(await requireAdmin(req, res))) return;
    const clientKey = boundClientKey(req, res, String(req.query.clientKey || "")); if (!clientKey) return;
    const data = await LeadsService.listLeads(clientKey, {
      channel: req.query.channel ? String(req.query.channel) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
    });
    res.json({ success: true, data });
  },
  updateStatus: async (req: Request, res: Response) => {
    if (!(await requireAdmin(req, res))) return;
    const status = String((req.body as any)?.status || "").toUpperCase();
    if (!["NEW", "CONTACTED", "CONVERTED", "CLOSED"].includes(status)) { res.status(400).json({ success: false, message: "status must be NEW, CONTACTED, CONVERTED or CLOSED" }); return; }
    const ok = await LeadsService.setLeadStatus(String(req.params.id), status);
    if (!ok) { res.status(404).json({ success: false, message: "Lead not found" }); return; }
    res.json({ success: true, data: { id: String(req.params.id), status } });
  },
};
