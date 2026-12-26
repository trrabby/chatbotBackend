/**
 * V6 connector routes (A-01). Coordinator mounts:
 *   router.use("/connector", ConnectorRoutes)   // under /api
 * giving:
 *   POST /api/connector/test    {clientKey, connector?, query?}  (auth)
 *   POST /api/connector/routes/generate-template {url, name?, clientKey?} (auth)
 *        → custom-route template generated from one example URL (pure,
 *          nothing fetched/saved; portal callers stay bound to their client)
 *   GET  /api/connector/config?clientKey=                        (auth)
 *   POST /api/connector/config  {clientKey, connector}           (auth)
 * Auth is shared with Channels: operator x-admin-key, or Bearer portal
 * session bound to its own client. See docs/CONNECTOR-CONTRACT.md.
 */
import { Router, type Request, type Response } from "express";
import { AppError } from "../../../shared/AppError";
import { boundChannelClientKey, channelAuthOf, requireChannelAuth } from "../Channels/auth";
import { ConnectorService } from "./connector.service";
import {
  applyConnectorPreset, connectorRecommendation, connectorRoutesView, generateRouteTemplate,
  loadConnectorRoutes, saveConnectorRoutes, testConnectorRoute,
} from "./connector.routes-config";
import { errorBody } from "../../../shared/errors";

const router = Router();
const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response) => {
  void fn(req, res).catch((e: any) => {
    // ClassifiedError carries .status (e.g. 409 confirm guards) — honour
    // it via errorBody instead of flattening everything else to 500.
    const { status, body } = errorBody(e, e instanceof AppError ? e.statusCode : 500);
    if (status >= 500) console.error("[connector] error:", e?.stack || e);
    res.status(status).json(body);
  });
};

/* Frontend exact contract: POST /api/connector/test-route
   {clientKey, route, connector, query, sampleId} */
router.post("/test-route", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res);
  if (!auth) return;
  const clientKey = boundChannelClientKey(req, res, req.body?.clientKey);
  if (!clientKey) return;
  const sampleId = req.body?.sampleId ? String(req.body.sampleId) : null;
  const out = await testConnectorRoute(clientKey, {
    routeKey: String(req.body?.route || req.body?.routeKey || "productList"),
    config: req.body?.connector,
    // Unsupplied vars fall back to catalog placeholders in testConnectorRoute.
    vars: { ...(req.body?.vars || {}),
      ...(req.body?.query ? { query: String(req.body.query) } : {}),
      ...(sampleId ? { id: sampleId, slug: sampleId, orderId: sampleId } : {}) },
  });
  res.json({ success: true, data: { ...out, message: out.ok ? "Route works." : out.error?.message } });
}));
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
  // Unconfigured still carries businessType+recommendedPreset so the
  // dashboard can preselect a preset before the first save.
  res.json({ success: true, data: cfg
    ? { configured: true, connector: cfg, businessType: cfg.businessType ?? null,
        recommendedPreset: cfg.recommendedPreset ?? null }
    : { configured: false, connector: null, ...(await connectorRecommendation(clientKey)) } });
}));

router.post("/config", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res);
  if (!auth) return;
  const clientKey = boundChannelClientKey(req, res, req.body?.clientKey);
  if (!clientKey) return;
  const cfg = await ConnectorService.saveConfig(clientKey, req.body?.connector ?? req.body);
  res.json({ success: true, data: { configured: true, connector: cfg } });
}));

/* Owner update: per-client route definitions on the connector surface. */
router.get("/routes", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res); if (!auth) return;
  const clientKey = boundChannelClientKey(req, res, req.query.clientKey); if (!clientKey) return;
  const cfg = await loadConnectorRoutes(clientKey);
  const rec = await connectorRecommendation(clientKey);
  res.json({ success: true, data: { clientKey, configured: !!cfg,
    businessType: rec?.businessType ?? cfg?.businessType ?? null,
    recommendedPreset: rec?.recommendedPreset ?? null,
    presets: rec?.presets, presetAliases: rec?.presetAliases,
    connectorRoutes: connectorRoutesView(cfg, rec?.businessType) } });
}));
router.put("/routes", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res); if (!auth) return;
  const clientKey = boundChannelClientKey(req, res, req.body?.clientKey); if (!clientKey) return;
  const cfg = await saveConnectorRoutes(clientKey, req.body?.connectorRoutes ?? req.body);
  res.json({ success: true, data: { clientKey, configured: true, connectorRoutes: connectorRoutesView(cfg) } });
}));
router.post("/routes/preset", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res); if (!auth) return;
  const clientKey = boundChannelClientKey(req, res, req.body?.clientKey); if (!clientKey) return;
  const cfg = await applyConnectorPreset(clientKey, String(req.body?.preset || ""), {
    backendBaseUrl: req.body?.backendBaseUrl, websiteUrl: req.body?.websiteUrl,
    confirmReplace: req.body?.confirmReplace === true });
  res.json({ success: true, data: { clientKey, configured: true, connectorRoutes: connectorRoutesView(cfg) } });
}));
router.post("/routes/generate-template", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res); if (!auth) return;
  // Pure generator: no client needed for the operator, but a portal
  // session (or an explicit clientKey) stays bound to its own client.
  if (req.body?.clientKey || channelAuthOf(req)?.via === "portal") {
    const clientKey = boundChannelClientKey(req, res, req.body?.clientKey); if (!clientKey) return;
  }
  const template = generateRouteTemplate(
    String(req.body?.url || req.body?.exampleUrl || ""),
    req.body?.name ? String(req.body.name) : undefined);
  res.json({ success: true, data: { template, customRoute: template } });
}));
router.post("/routes/test", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res); if (!auth) return;
  const clientKey = boundChannelClientKey(req, res, req.body?.clientKey); if (!clientKey) return;
  const out = await testConnectorRoute(clientKey, { routeKey: req.body?.routeKey, config: req.body?.connectorRoutes ?? req.body?.config, vars: req.body?.vars });
  res.json({ success: true, data: out });
}));
export const ConnectorRoutes = router;
