import { Request, Response } from "express";
import { config } from "../../../config";
import { fbConfig, isFbConfigured } from "./facebook.config";
import { verifySignature } from "./facebook";
import { FacebookService, logFbActivity } from "./facebook.service";
import { parseWebhookEvents } from "./facebook";

/**
 * Meta webhook endpoints (mounted at /api/facebook by the parent routes —
 * mounting is intentionally NOT done here).
 *
 * GET  /webhook — Meta's one-time verification handshake.
 * POST /webhook — event delivery. Meta requires a fast 200 for EVERY
 * delivery (non-200s cause retries and can get the app's webhook
 * disabled), so this handler always answers 200 first and processes
 * events fire-and-forget afterwards. A bad signature never changes the
 * response — it only stops processing, and is logged.
 */
export const FacebookController = {
  verifyWebhook: (req: Request, res: Response) => {
    if (!fbConfig.webhookVerifyToken) {
      res.status(404).json({ success: false, message: "Facebook channel not configured" });
      return;
    }
    const mode = String(req.query["hub.mode"] || "");
    const token = String(req.query["hub.verify_token"] || "");
    const challenge = String(req.query["hub.challenge"] || "");
    if (mode === "subscribe" && token === fbConfig.webhookVerifyToken) {
      res.status(200).type("text/plain").send(challenge);
      return;
    }
    logFbActivity("webhook-verify-failed", `mode=${mode || "(none)"}`);
    res.status(403).json({ success: false, message: "Webhook verification failed" });
  },

  receiveWebhook: (req: Request, res: Response) => {
    const configured = isFbConfigured();
    res.status(200).json(configured ? { success: true, received: true } : { success: true, received: true, inert: true });
    if (!configured) {
      logFbActivity("webhook-inert", "event received but Facebook channel is not configured; skipped");
      return;
    }
    const ok = verifySignature((req as any).rawBody, req.header("x-hub-signature-256"), fbConfig.appSecret);
    if (!ok) { logFbActivity("webhook-bad-signature", "signature verification failed; events skipped"); return; }
    const clientKey = config.clientKey;
    const { comments, messages } = parseWebhookEvents(req.body);
    for (const evt of comments) {
      void (async () => {
        try { await FacebookService.handleComment(evt, clientKey); }
        catch (e: any) { logFbActivity("comment-error", String(e?.message || e).slice(0, 200)); }
      })();
    }
    for (const evt of messages) {
      void (async () => {
        try { await FacebookService.handleMessage(evt, clientKey); }
        catch (e: any) { logFbActivity("message-error", String(e?.message || e).slice(0, 200)); }
      })();
    }
  },
};
