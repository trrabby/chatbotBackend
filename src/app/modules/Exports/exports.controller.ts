import { Request, Response } from "express";
import { config } from "../../../config";
import { boundClientKey, requireAdmin } from "../Admin/admin.auth";
import { LicenseService } from "../License/license.service";
import { EXPORT_DATASETS, isExportDataset, toCsv } from "./exports";
import { ExportsService } from "./exports.service";

const parseDate = (v: unknown): Date | undefined => {
  if (!v) return undefined;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? undefined : d;
};
/** V5.5: locked licence blocks exports unless allowDataExportWhenLocked. */
const exportAllowed = async (clientKey: string): Promise<boolean> => {
  const eff = await LicenseService.getEffective(clientKey).catch(() => null);
  if (!eff || eff.mode !== "LOCKED") return true;
  return eff.policy.allowDataExportWhenLocked;
};
const filtersOf = (req: Request) => ({
  from: parseDate(req.query.from), to: parseDate(req.query.to),
  channel: req.query.channel ? String(req.query.channel) : undefined,
  status: req.query.status ? String(req.query.status) : undefined,
});

export const ExportsController = {
  // GET /api/admin/exports/backup?clientKey — full JSON backup, every dataset.
  backup: async (req: Request, res: Response) => {
    if (!(await requireAdmin(req, res))) return;
    const clientKey = boundClientKey(req, res, String(req.query.clientKey || "")); if (!clientKey) return;
    if (!(await exportAllowed(clientKey))) { res.status(403).json({ success: false, message: "Exports are not available while the licence is locked. Please contact website service provider WebCraft (webcraft.com.bd)." }); return; }
    const datasets: Record<string, Record<string, unknown>[]> = {};
    for (const dataset of EXPORT_DATASETS) {
      const { rows } = await ExportsService.getDataset(clientKey, dataset, {});
      datasets[dataset] = rows;
    }
    res.json({ success: true, data: { clientKey, generatedAt: new Date().toISOString(), datasets } });
  },
  // GET /api/admin/exports/:dataset?clientKey&format=csv|json&from&to&channel&status
  dataset: async (req: Request, res: Response) => {
    if (!(await requireAdmin(req, res))) return;
    const dataset = String(req.params.dataset || "");
    if (!isExportDataset(dataset)) { res.status(400).json({ success: false, message: `Unknown dataset. Use one of: ${EXPORT_DATASETS.join(", ")}` }); return; }
    const clientKey = boundClientKey(req, res, String(req.query.clientKey || "")); if (!clientKey) return;
    if (!(await exportAllowed(clientKey))) { res.status(403).json({ success: false, message: "Exports are not available while the licence is locked. Please contact website service provider WebCraft (webcraft.com.bd)." }); return; }
    const { columns, rows } = await ExportsService.getDataset(clientKey, dataset, filtersOf(req));
    if (String(req.query.format || "csv").toLowerCase() === "json") {
      res.json({ success: true, data: { dataset, count: rows.length, rows } });
      return;
    }
    res.type("text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="${dataset}-${clientKey}.csv"`);
    res.send(rows.length ? toCsv(rows) : (columns.length ? columns.join(",") : ""));
  },
};
