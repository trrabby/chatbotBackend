/**
 * V6 connector routes (A-01). Coordinator mounts:
 *   router.use("/connector", ConnectorRoutes)   // under /api
 * giving:
 *   POST /api/connector/test    {clientKey, connector?, query?}  (auth)
 *   GET  /api/connector/config?clientKey=                        (auth)
 *   POST /api/connector/config  {clientKey, connector}           (auth)
 * Auth is shared with Channels: operator x-admin-key, or Bearer portal
 * session bound to its own client. See docs/CONNECTOR-CONTRACT.md.
 */
import { Router, type Request, type Response } from "express";
import { AppError } from "../../../shared/AppError";
import { boundChannelClientKey, requireChannelAuth } from "../Channels/auth";
import { ConnectorService } from "./connector.service";

const router = Router();
const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response) => {
  void fn(req, res).catch((e: any) => {
    const status = e instanceof AppError ? e.statusCode : 500;
    if (status >= 500 && !(e instanceof AppError)) console.error("[connector] error:", e?.stack || e);
    res.status(status).json({ success: false, message: e?.message || "Something went wrong." });
  });
};

router.post("/test", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res);
  if (!auth) return;
  const clientKey = boundChannelClientKey(req, res, req.body?.clientKey);
  if (!clientKey) return;
  const data = await ConnectorService.testConnection(clientKey, req.body?.connector, String(req.body?.query || ""));
  res.json({ success: true, data });
}));

router.get("/config", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res);
  if (!auth) return;
  const clientKey = boundChannelClientKey(req, res, req.query.clientKey);
  if (!clientKey) return;
  const cfg = await ConnectorService.getConfig(clientKey);
  // Never echo a secret value — config holds only the env var NAME by design.
  res.json({ success: true, data: cfg ? { configured: true, connector: cfg } : { configured: false, connector: null } });
}));

router.post("/config", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res);
  if (!auth) return;
  const clientKey = boundChannelClientKey(req, res, req.body?.clientKey);
  if (!clientKey) return;
  const cfg = await ConnectorService.saveConfig(clientKey, req.body?.connector ?? req.body);
  res.json({ success: true, data: { configured: true, connector: cfg } });
}));

export const ConnectorRoutes = router;
