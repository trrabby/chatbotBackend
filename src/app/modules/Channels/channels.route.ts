/**
 * V6 channels routes (C-01/C-02/C-03). Coordinator mounts:
 *   router.use("/channels", ChannelsRoutes)   // under /api
 * giving:
 *   POST /api/channels/config                  save channel config (auth)
 *   GET  /api/channels/config?clientKey=&channel=   list (auth, no tokens)
 *   GET  /api/channels/health?clientKey=&channel=&probe=1   (auth)
 *   GET  /api/channels/activity                recent activity (auth)
 *   GET  /api/channels/facebook/connect-url?clientKey=      (auth)
 *   POST /api/channels/facebook/oauth          {code, clientKey, state?, pageId?} (auth)
 *   POST /api/channels/facebook/manual-token   {clientKey, pageId, token} (OPERATOR only)
 *   GET|POST /api/channels/facebook/webhook    Meta webhook (per-client by entry.id)
 *   GET|POST /api/channels/whatsapp/webhook    Meta webhook (per-client by phone_number_id)
 *   POST /api/channels/whatsapp/send           {clientKey,to,type,text|template} (auth, 24h guard)
 *
 * Auth = x-admin-key == server service key CHATBOT_ADMIN_KEY (server-to-server) or Bearer portal
 * session (bound to its client). Webhooks are public but HMAC-verified;
 * they always answer 200 fast and process afterwards (Meta retry rules).
 */
import { Router, type Request, type Response } from "express";
import { AppError } from "../../../shared/AppError";
import { channelActivityLog, logChannelActivity } from "./activity";
import { boundChannelClientKey, requireChannelAuth } from "./auth";
import { ChannelsService } from "./channels.service";
import { claimWebhookEvent, markWebhookEvent, webhookEventIdFor } from "../Platform/platform.v7";
import { normaliseChannel } from "./store";

const router = Router();

const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response) => {
  void fn(req, res).catch((e: any) => {
    const status = e instanceof AppError ? e.statusCode : 500;
    if (status >= 500 && !(e instanceof AppError)) console.error("[channels] error:", e?.stack || e);
    res.status(status).json({ success: false, message: e?.message || "Something went wrong.", ...((e as any)?.code ? { code: (e as any).code } : {}) });
  });
};

router.post("/config", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res);
  if (!auth) return;
  const clientKey = boundChannelClientKey(req, res, req.body?.clientKey);
  if (!clientKey) return;
  const channel = normaliseChannel(req.body?.channel);
  if (!channel) { res.status(400).json({ success: false, message: 'channel must be "facebook" or "whatsapp".' }); return; }
  // Manual Facebook token entry is the operator-only fallback (C-02);
  // portal users connect Facebook via OAuth. WhatsApp tokens may be saved
  // by the bound portal user (Meta has no equivalent self-serve OAuth here).
  if (channel === "facebook" && req.body?.token && auth.via !== "operator") {
    res.status(403).json({ success: false, message: "Manual Facebook token entry is operator-only. Use the Facebook connect (OAuth) flow instead." });
    return;
  }
  const data = await ChannelsService.saveConfig({
    clientKey, channel, externalId: String(req.body?.externalId || ""),
    token: req.body?.token ? String(req.body.token) : undefined,
    config: req.body?.config && typeof req.body.config === "object" ? req.body.config : undefined,
    status: req.body?.status ? String(req.body.status) : undefined,
  });
  res.json({ success: true, data });
}));

router.get("/config", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res);
  if (!auth) return;
  const clientKey = boundChannelClientKey(req, res, req.query.clientKey);
  if (!clientKey) return;
  const channel = req.query.channel ? normaliseChannel(req.query.channel) || undefined : undefined;
  res.json({ success: true, data: await ChannelsService.listConfig(clientKey, channel) });
}));

router.get("/health", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res);
  if (!auth) return;
  const clientKey = boundChannelClientKey(req, res, req.query.clientKey);
  if (!clientKey) return;
  const channel = req.query.channel ? normaliseChannel(req.query.channel) || undefined : undefined;
  res.json({ success: true, data: await ChannelsService.health(clientKey, channel, req.query.probe === "1" || req.query.probe === "true") });
}));

router.get("/activity", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res);
  if (!auth) return;
  const clientKey = auth.via === "portal" ? auth.clientKey : String(req.query.clientKey || "");
  const all = [...channelActivityLog].reverse();
  res.json({ success: true, data: (clientKey ? all.filter(a => !a.clientKey || a.clientKey === clientKey) : all).slice(0, 200) });
}));

router.get("/facebook/connect-url", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res);
  if (!auth) return;
  const clientKey = boundChannelClientKey(req, res, req.query.clientKey);
  if (!clientKey) return;
  res.json({ success: true, data: ChannelsService.connectUrl(clientKey, req.query.redirectUri ? String(req.query.redirectUri) : undefined) });
}));

router.post("/facebook/oauth", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res);
  if (!auth) return;
  const clientKey = boundChannelClientKey(req, res, req.body?.clientKey);
  if (!clientKey) return;
  const data = await ChannelsService.facebookOAuth({
    clientKey, code: String(req.body?.code || ""),
    redirectUri: req.body?.redirectUri ? String(req.body.redirectUri) : undefined,
    state: req.body?.state ? String(req.body.state) : undefined,
    pageId: req.body?.pageId ? String(req.body.pageId) : undefined,
  });
  res.json({ success: true, data });
}));

router.post("/facebook/manual-token", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res);
  if (!auth) return;
  if (auth.via !== "operator") {
    res.status(403).json({ success: false, message: "Manual Facebook token entry is operator-only. Use the Facebook connect (OAuth) flow instead." });
    return;
  }
  const clientKey = boundChannelClientKey(req, res, req.body?.clientKey);
  if (!clientKey) return;
  const data = await ChannelsService.facebookManualToken({
    clientKey, pageId: String(req.body?.pageId || ""), token: String(req.body?.token || ""),
    pageName: req.body?.pageName ? String(req.body.pageName) : undefined,
  });
  res.json({ success: true, data });
}));

const webhookVerify = (kind: "facebook" | "whatsapp") => (req: Request, res: Response) => {
  const r = kind === "facebook"
    ? ChannelsService.verifyFacebookWebhook(req.query as Record<string, unknown>)
    : ChannelsService.verifyWhatsAppWebhook(req.query as Record<string, unknown>);
  if (!r.configured) { res.status(404).json({ success: false, message: `${kind} webhook verify token is not configured` }); return; }
  if (r.ok) { res.status(200).type("text/plain").send(r.challenge || ""); return; }
  logChannelActivity(kind, "webhook-verify-failed", `mode=${String(req.query["hub.mode"] || "(none)")}`);
  res.status(403).json({ success: false, message: "Webhook verification failed" });
};

router.get("/facebook/webhook", webhookVerify("facebook"));
router.post("/facebook/webhook", (req, res) => {
  res.status(200).json({ success: true, received: true });
  // V7 durable idempotency (webhook_events): exact Meta retries are
  // claimed once; duplicates skip processing. Fail-open if DB is down.
  const eventId = webhookEventIdFor((req as any).rawBody ?? req.body, req.header("x-hub-signature-256"));
  void (async () => {
    const claim = await claimWebhookEvent("facebook", eventId, { channel: "facebook", payload: req.body });
    if (!claim.claimed) { logChannelActivity("facebook", "webhook-duplicate", "duplicate delivery skipped (V7 idempotency)"); return; }
    try {
      await ChannelsService.handleFacebookWebhook(req.body, (req as any).rawBody, req.header("x-hub-signature-256"));
      await markWebhookEvent("facebook", eventId, "processed");
    } catch (e: any) {
      await markWebhookEvent("facebook", eventId, "failed", String(e?.message || e));
      logChannelActivity("facebook", "webhook-error", String(e?.message || e).slice(0, 200));
    }
  })();
});

router.get("/whatsapp/webhook", webhookVerify("whatsapp"));
router.post("/whatsapp/webhook", (req, res) => {
  res.status(200).json({ success: true, received: true });
  const eventId = webhookEventIdFor((req as any).rawBody ?? req.body, req.header("x-hub-signature-256"));
  void (async () => {
    const claim = await claimWebhookEvent("whatsapp", eventId, { channel: "whatsapp", payload: req.body });
    if (!claim.claimed) { logChannelActivity("whatsapp", "webhook-duplicate", "duplicate delivery skipped (V7 idempotency)"); return; }
    try {
      await ChannelsService.handleWhatsAppWebhook(req.body, (req as any).rawBody, req.header("x-hub-signature-256"));
      await markWebhookEvent("whatsapp", eventId, "processed");
    } catch (e: any) {
      await markWebhookEvent("whatsapp", eventId, "failed", String(e?.message || e));
      logChannelActivity("whatsapp", "webhook-error", String(e?.message || e).slice(0, 200));
    }
  })();
});

router.post("/whatsapp/send", wrap(async (req, res) => {
  const auth = await requireChannelAuth(req, res);
  if (!auth) return;
  const clientKey = boundChannelClientKey(req, res, req.body?.clientKey);
  if (!clientKey) return;
  const data = await ChannelsService.whatsappSend({
    clientKey, to: String(req.body?.to || ""), type: req.body?.type,
    text: req.body?.text ? String(req.body.text) : undefined,
    template: req.body?.template, phoneNumberId: req.body?.phoneNumberId,
  });
  res.json({ success: true, data });
}));

export const ChannelsRoutes = router;
