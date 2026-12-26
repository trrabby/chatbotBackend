/* Web-push subscriptions + Phase 5 sender (dashboard bell, click-only enable).
   No auto prompt anywhere: the browser permission request happens only
   when the user taps the bell in the footer. This module stores the
   subscription and push.sender.ts delivers lead/unanswered events;
   VAPID keys come from env (generate once:
   `npm run generate-vapid`, keep the private key secret/stable).
   Audience binding: owner subscriptions need a developer session,
   portal subscriptions a portal session (bound to its clientKey),
   public audience is REFUSED — notifications are for registered users only. Endpoint possession authorises
   unsubscribe. Licence keys: none. */
import { Router, Request, Response } from "express";
import { prisma } from "../../../shared/prisma";
import { isDeveloperRequest, verifyDeveloperToken, developerTokenOf } from "../Developer/dev.auth";
import { requirePortal, principalOf } from "../Portal/portal.auth";
import { pushSenderReady, sendPushToDashboards } from "./push.sender";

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
  const audience = ["owner", "portal"].includes(body?.audience) ? body.audience : null;
  if (!audience) return { error: "Notifications are for registered users only — sign in to a dashboard first." };
  return { value: { endpoint, p256dh, auth, audience } };
}

router.get("/config", (_req: Request, res: Response) => {
  res.json({ success: true, data: { enabled: pushConfigured(), senderReady: pushSenderReady(),
    publicKey: pushConfigured() ? vapidPublicKey() : null } });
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
  res.status(401).json({ success: false, code: "UNAUTHORIZED", message: "Notifications are for registered users only — sign in to a dashboard first." });
  return null;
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

/* Dashboard notifications: derived live from new leads + open unanswered
   questions (portal scoped to its client, owner across clients), unread
   tracked per logged-in user in notification_reads. */
async function notificationItems(bound: { clientKey: string | null }, audience: string) {
  const scope = audience === "portal" ? { clientKey: bound.clientKey as string } : {};
  const [leads, unanswered] = await Promise.all([
    db.lead.findMany({ where: { ...scope, status: "NEW", deletedAt: null }, orderBy: { createdAt: "desc" }, take: 30 }).catch(() => []),
    db.unansweredQuestion.findMany({ where: { ...scope, resolved: false, deletedAt: null }, orderBy: { createdAt: "desc" }, take: 30 }).catch(() => []),
  ]);
  const items = [
    ...leads.map((l: any) => ({ key: `lead:${l.id}`, type: "lead", title: "New lead",
      body: [l.name, l.phone, l.productInterest].filter(Boolean).join(" · ") || "A visitor left their details.",
      clientKey: l.clientKey, at: l.createdAt })),
    ...unanswered.map((q: any) => ({ key: `unanswered:${q.id}`, type: "unanswered", title: "Unanswered question",
      body: String(q.question || "").slice(0, 160), clientKey: q.clientKey, at: q.createdAt })),
  ].sort((a, b) => +new Date(b.at) - +new Date(a.at)).slice(0, 50);
  return items;
}
router.get("/notifications", async (req: Request, res: Response) => {
  const audience = String(req.query.audience || "");
  if (!["owner", "portal"].includes(audience)) {
    res.status(401).json({ success: false, code: "UNAUTHORIZED", message: "Notifications are for registered users only — sign in to a dashboard first." }); return;
  }
  const bound = await bindAudience(req, res, audience); if (!bound) return;
  const items = await notificationItems(bound, audience);
  const reads = await db.notificationRead.findMany({ where: { audience, actorId: bound.actorId || "" }, select: { notifKey: true } }).catch(() => []);
  const readSet = new Set(reads.map((r: any) => r.notifKey));
  const out = items.map(i => ({ ...i, read: readSet.has(i.key) }));
  res.json({ success: true, data: { items: out, unread: out.filter(i => !i.read).length } });
});
router.post("/notifications/read", async (req: Request, res: Response) => {
  const audience = String(req.body?.audience || "");
  if (!["owner", "portal"].includes(audience)) {
    res.status(401).json({ success: false, code: "UNAUTHORIZED", message: "Notifications are for registered users only — sign in to a dashboard first." }); return;
  }
  const bound = await bindAudience(req, res, audience); if (!bound) return;
  const keys = (Array.isArray(req.body?.keys) ? req.body.keys : []).map(String).slice(0, 100);
  for (const notifKey of keys)
    await db.notificationRead.upsert({ where: { audience_actorId_notifKey: { audience, actorId: bound.actorId || "", notifKey } },
      create: { audience, actorId: bound.actorId || "", clientKey: bound.clientKey, notifKey }, update: {} }).catch(() => null);
  res.json({ success: true, data: { read: keys.length } });
});

/* Phase 5 status/test scope: portal = its bound client's portal devices;
   owner = owner devices, plus that client's portal devices when clientId
   (ClientConfig id or clientKey) is given. */
async function resolvePushClientId(raw: unknown): Promise<string | null | "not-found"> {
  const id = String(raw || "").trim();
  if (!id) return null;
  const row = await db.clientConfig.findUnique({ where: { id } }).catch(() => null)
    || await db.clientConfig.findUnique({ where: { clientKey: id } }).catch(() => null);
  return row ? String(row.clientKey) : "not-found";
}
const pushScopeWhere = (audience: string, boundClientKey: string | null, clientKey: string | null) =>
  audience === "portal" ? { audience: "portal", clientKey: boundClientKey }
  : clientKey ? { OR: [{ audience: "owner" }, { audience: "portal", clientKey }] }
  : { audience: "owner" };
const lastTestKey = "push_last_test_at";
async function readLastTestAt(clientKey: string | null): Promise<string | null> {
  const row = await db.chatbotSetting.findFirst({
    where: { clientKey: clientKey || "platform", key: lastTestKey } }).catch(() => null);
  return row?.value || null;
}

/* GET /api/push/status?audience=portal|owner[&clientId=] — Phase 5
   dashboard status: configured (strict VAPID), subscribed devices in
   scope, last sent/test/error, lead+unanswered events wired. */
router.get("/status", async (req: Request, res: Response) => {
  const audience = String(req.query.audience || "");
  if (!["owner", "portal"].includes(audience)) {
    res.status(401).json({ success: false, code: "UNAUTHORIZED", message: "Notifications are for registered users only — sign in to a dashboard first." }); return;
  }
  const bound = await bindAudience(req, res, audience); if (!bound) return;
  const clientKey = audience === "owner" ? await resolvePushClientId(req.query.clientId) : bound.clientKey;
  if (clientKey === "not-found") {
    res.status(404).json({ success: false, code: "CLIENT_NOT_FOUND", message: "Client not found." }); return;
  }
  const subs = await db.pushSubscription.findMany({
    where: pushScopeWhere(audience, bound.clientKey, clientKey), take: 500 }).catch(() => []);
  const delivered = subs.map((x: any) => x.lastDeliveredAt).filter(Boolean)
    .sort((a: any, b: any) => +new Date(b) - +new Date(a));
  const errored = subs.filter((x: any) => x.lastError)
    .sort((a: any, b: any) => +new Date(b.updatedAt || 0) - +new Date(a.updatedAt || 0));
  const ready = pushSenderReady();
  res.json({ success: true, data: {
    configured: ready, senderReady: ready, audience,
    clientKey: clientKey || null,
    subscriptions: subs.length,
    lastSentAt: delivered[0] ? new Date(delivered[0]).toISOString() : null,
    lastTestAt: await readLastTestAt(clientKey),
    lastError: errored[0]?.lastError || "",
    events: { lead: ready, unanswered: ready },
    checkedAt: new Date().toISOString(),
  } });
});

/* POST /api/push/test {audience, clientId?} — send a real test push to
   the caller's dashboard subscriptions in scope (see above). Proves
   VAPID + encryption + browser delivery end to end. Result is honest:
   ok only when a push service accepted at least one delivery. */
router.post("/test", async (req: Request, res: Response) => {
  const audience = String(req.body?.audience || "");
  if (!["owner", "portal"].includes(audience)) {
    res.status(401).json({ success: false, code: "UNAUTHORIZED", message: "Notifications are for registered users only — sign in to a dashboard first." }); return;
  }
  const bound = await bindAudience(req, res, audience); if (!bound) return;
  if (!pushSenderReady()) {
    res.status(503).json({ success: false, code: "PUSH_NOT_CONFIGURED",
      message: "Push sending is not set up yet — set valid VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT on the backend (npm run generate-vapid)." }); return;
  }
  const clientKey = audience === "owner" ? await resolvePushClientId(req.body?.clientId) : bound.clientKey;
  if (clientKey === "not-found") {
    res.status(404).json({ success: false, code: "CLIENT_NOT_FOUND", message: "Client not found." }); return;
  }
  const result = await sendPushToDashboards({
    clientKey,
    audiences: audience === "portal" ? ["portal"] : clientKey ? ["owner", "portal"] : ["owner"],
    urlFor: (a) => (a === "portal" ? "/portal" : "/owner"),
    payload: { title: "WebCraft Chatbot", body: "Test notification — push is working.",
      tag: "push-test", data: { type: "test" } },
  });
  const testedAt = new Date().toISOString();
  await db.chatbotSetting.upsert({
    where: { clientKey_key: { clientKey: clientKey || "platform", key: lastTestKey } },
    create: { clientKey: clientKey || "platform", key: lastTestKey, value: testedAt,
      source: "push", updatedBy: bound.actorId || audience },
    update: { value: testedAt, source: "push", updatedBy: bound.actorId || audience },
  }).catch(() => null);
  res.json({ success: true, data: {
    ...result, ok: result.sent > 0, sentCount: result.sent, lastTestAt: testedAt,
    message: result.sent > 0 ? "Test push sent."
      : result.attempted === 0
        ? "No device is subscribed in this scope — open the dashboard bell and enable push first."
        : "Test push could not be delivered — check the last error in push status.",
  } });
});

export const PushRoutes = router;
