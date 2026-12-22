/* Web-push subscription storage (footer bell, click-only enable).
   No auto prompt anywhere: the browser permission request happens only
   when the user taps the bell in the footer. This module stores the
   subscription; VAPID keys come from env (generate once:
   `npm run generate-vapid`, keep the private key secret/stable).
   Audience binding: owner subscriptions need a developer session,
   portal subscriptions a portal session (bound to its clientKey),
   public (home footer) needs none. Endpoint possession authorises
   unsubscribe. Licence keys: none. */
import { Router, Request, Response } from "express";
import { prisma } from "../../../shared/prisma";
import { isDeveloperRequest, verifyDeveloperToken, developerTokenOf } from "../Developer/dev.auth";
import { requirePortal, principalOf } from "../Portal/portal.auth";

const db = prisma as any;
const router = Router();

export const vapidPublicKey = (): string => String(process.env.VAPID_PUBLIC_KEY || "").trim();
export const pushConfigured = (): boolean =>
  !!vapidPublicKey() && !!String(process.env.VAPID_PRIVATE_KEY || "").trim();

const b64urlOk = (v: unknown, min: number, max: number): v is string =>
  typeof v === "string" && v.length >= min && v.length <= max && /^[A-Za-z0-9_-]+$/.test(v);

export function validateSubscription(body: any): { error?: string; value?: any } {
  const sub = body?.subscription ?? body;
  const endpoint = String(sub?.endpoint || "");
  let u: URL;
  try { u = new URL(endpoint); } catch { return { error: "Subscription endpoint is not a valid URL." }; }
  if (u.protocol !== "https:" || endpoint.length > 2048)
    return { error: "Subscription endpoint must be an https URL." };
  const p256dh = sub?.keys?.p256dh, auth = sub?.keys?.auth;
  if (!b64urlOk(p256dh, 80, 120)) return { error: "Subscription key (p256dh) is missing or malformed." };
  if (!b64urlOk(auth, 16, 64)) return { error: "Subscription auth secret is missing or malformed." };
  const audience = ["public", "owner", "portal"].includes(body?.audience) ? body.audience : "public";
  return { value: { endpoint, p256dh, auth, audience } };
}

router.get("/config", (_req: Request, res: Response) => {
  res.json({ success: true, data: { enabled: pushConfigured(), publicKey: pushConfigured() ? vapidPublicKey() : null } });
});

const bindAudience = async (req: Request, res: Response, audience: string):
  Promise<{ clientKey: string | null; actorId: string | null } | null> => {
  if (audience === "owner") {
    if (!isDeveloperRequest(req)) {
      res.status(401).json({ success: false, code: "UNAUTHORIZED", message: "Owner sign-in required for owner notifications." });
      return null;
    }
    return { clientKey: null, actorId: verifyDeveloperToken(developerTokenOf(req))?.sub || "owner" };
  }
  if (audience === "portal") {
    const ok = await new Promise<boolean>((resolve) => {
      void requirePortal(req, res, () => resolve(true)).then(() => { if (res.headersSent) resolve(false); });
    });
    if (!ok) return null;
    const p = principalOf(req);
    return { clientKey: p.clientKey, actorId: p.userId };
  }
  return { clientKey: null, actorId: null };
};

router.post("/subscribe", async (req: Request, res: Response) => {
  if (!pushConfigured()) {
    res.status(503).json({ success: false, code: "PUSH_NOT_CONFIGURED",
      message: "Push notifications are not set up yet — set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY on the backend (npm run generate-vapid)." });
    return;
  }
  const { error, value } = validateSubscription(req.body);
  if (error) { res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: error }); return; }
  const bound = await bindAudience(req, res, value.audience);
  if (!bound) return;
  const data = { ...value, ...bound, userAgent: String(req.header("user-agent") || "").slice(0, 300) || null, lastSeenAt: new Date() };
  const row = await db.pushSubscription.upsert({
    where: { endpoint: value.endpoint }, create: data,
    update: { p256dh: value.p256dh, auth: value.auth, audience: value.audience,
      clientKey: bound.clientKey, actorId: bound.actorId, userAgent: data.userAgent, lastSeenAt: data.lastSeenAt },
  });
  res.json({ success: true, data: { subscribed: true, audience: row.audience, clientKey: row.clientKey } });
});

router.delete("/subscribe", async (req: Request, res: Response) => {
  const endpoint = String(req.body?.endpoint || "");
  if (!endpoint) { res.status(400).json({ success: false, code: "VALIDATION_ERROR", message: "Endpoint is required to unsubscribe." }); return; }
  const r = await db.pushSubscription.deleteMany({ where: { endpoint } });
  res.json({ success: true, data: { unsubscribed: r.count > 0 } });
});

export const PushRoutes = router;
