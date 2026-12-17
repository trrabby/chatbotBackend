/** V6 W-01/W-03 — /api/platform/* (WebCraft-facing, licence-key auth). */
import { Request, Response } from "express";
import { LicenseSyncError } from "../License/license.effective";
import { PlatformError, provision, report } from "./platform.service";

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try { await fn(req, res); }
  catch (e) {
    const s = e instanceof PlatformError || e instanceof LicenseSyncError ? e.status : typeof (e as any)?.status === "number" ? (e as any).status : 500;
    if (s >= 500) console.error("[platform] error:", (e as Error)?.stack || e); res.status(s).json({ success: false, code: (e as any)?.code || (s >= 500 ? "INTERNAL_ERROR" : "VALIDATION_ERROR"), message: s >= 500 ? "Something went wrong on the server. Please try again; the error has been logged." : (e as Error).message });
  }
};

export const PlatformController = {
  provision: wrap(async (req, res) => {
    const out = await provision((req.body || {}) as any, req);
    res.status(out.created ? 201 : 200).json({ success: true, data: out });
  }),
  report: wrap(async (req, res) => {
    res.json({ success: true, data: await report(String(req.params.clientKey || "")) });
  }),
};
