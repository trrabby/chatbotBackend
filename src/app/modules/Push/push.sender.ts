/**
 * Phase 5 web-push SENDER (row 68) — real RFC 8030/8291/8292 delivery
 * with node:crypto only (no web-push dependency, nothing faked):
 *  - VAPID: ES256 JWT (aud = push-service origin, exp +12h, sub =
 *    VAPID_SUBJECT) signed with VAPID_PRIVATE_KEY; header
 *    `Authorization: vapid t=<jwt>, k=<VAPID_PUBLIC_KEY>`.
 *  - Payload encryption aes128gcm (RFC 8291): ephemeral P-256 ECDH with
 *    the subscription's p256dh key + auth secret, HKDF-style HMAC chain,
 *    AES-128-GCM. Body = salt|rs|idlen|ephemeral-public|ciphertext.
 *  - 404/410 from the push service = subscription gone: the row is
 *    pruned. Other failures are recorded (lastError/failureCount when
 *    the columns exist) and reported, never claimed as delivered.
 * Audience: owner subscriptions get every client's lead/unanswered
 * events; portal subscriptions only their bound client's. Public
 * subscriptions are never stored (push.route refuses them) and never
 * sent to here.
 * Licence keys: none.
 */
import crypto from "node:crypto";
import { prisma } from "../../../shared/prisma";

const db = prisma as any;

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  data?: Record<string, unknown>;
}
export interface PushSubscriptionLike {
  id?: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  audience?: string;
  clientKey?: string | null;
  actorId?: string | null;
}
export interface PushSendResult {
  ok: boolean;
  status: number; // HTTP status from push service; 0 = not attempted/transport error
  pruned: boolean;
  code: string;
  error?: string;
}

const b64urlDecode = (v: string): Buffer => Buffer.from(String(v || ""), "base64url");
const b64urlEncode = (b: Buffer): string => b.toString("base64url");

export const vapidPublicKey = (): string => String(process.env.VAPID_PUBLIC_KEY || "").trim();
export const vapidPrivateKey = (): string => String(process.env.VAPID_PRIVATE_KEY || "").trim();
export const vapidSubject = (): string => {
  const s = String(process.env.VAPID_SUBJECT || "").trim();
  if (/^(mailto:|https:\/\/)/i.test(s)) return s;
  const base = String(process.env.BACKEND_PUBLIC_URL || process.env.PUBLIC_BASE_URL || "").trim();
  if (/^https:\/\//i.test(base)) return base.replace(/\/+$/, "");
  return "mailto:push@webcraft.com.bd";
};

/** Strict key-shape check (the route's pushConfigured stays lenient for
 *  the config endpoint; sending needs real P-256 keys). */
export function vapidKeysValid(): boolean {
  try {
    const pub = b64urlDecode(vapidPublicKey());
    const priv = b64urlDecode(vapidPrivateKey());
    return pub.length === 65 && pub[0] === 0x04 && priv.length === 32;
  } catch { return false; }
}
export const pushSenderReady = (): boolean => vapidKeysValid();

function vapidSigningKey(): crypto.KeyObject {
  const pub = b64urlDecode(vapidPublicKey());
  return crypto.createPrivateKey({
    key: {
      kty: "EC", crv: "P-256",
      x: b64urlEncode(pub.subarray(1, 33)),
      y: b64urlEncode(pub.subarray(33, 65)),
      d: vapidPrivateKey(),
    },
    format: "jwk",
  } as any);
}

/** RFC 8292 VAPID JWT for one push-service origin. Exported for tests. */
export function buildVapidJwt(endpoint: string, nowMs = Date.now()): string {
  const aud = new URL(endpoint).origin;
  const header = b64urlEncode(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" }), "utf8"));
  const claims = b64urlEncode(Buffer.from(JSON.stringify({
    aud, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: vapidSubject(),
  }), "utf8"));
  const signingInput = `${header}.${claims}`;
  const sig = crypto.sign("sha256", Buffer.from(signingInput, "utf8"), {
    key: vapidSigningKey(), dsaEncoding: "ieee-p1363",
  });
  return `${signingInput}.${b64urlEncode(sig)}`;
}

const hmac = (key: Buffer, data: Buffer): Buffer =>
  crypto.createHmac("sha256", key).update(data).digest();

/** RFC 8291 aes128gcm payload encryption. Exported for tests (the test
 *  decrypts as the receiving browser would). */
export function encryptPushPayload(
  subscription: { p256dh: string; auth: string },
  plaintext: Buffer,
): Buffer {
  const uaPublic = b64urlDecode(subscription.p256dh);
  const authSecret = b64urlDecode(subscription.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04)
    throw new Error("subscription p256dh is not an uncompressed P-256 point");
  if (authSecret.length < 16) throw new Error("subscription auth secret is too short");

  const ecdh = crypto.createECDH("prime256v1");
  const asPublic = ecdh.generateKeys(); // 65-byte uncompressed point
  const sharedSecret = ecdh.computeSecret(uaPublic);

  // IKM = HKDF(authSecret, sharedSecret, "WebPush: info\0" || uaPublic || asPublic)
  const prkKey = hmac(authSecret, sharedSecret);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0", "utf8"), uaPublic, asPublic]);
  const ikm = hmac(prkKey, Buffer.concat([keyInfo, Buffer.from([1])]));

  const salt = crypto.randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from("Content-Encoding: aes128gcm\0", "utf8"), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from("Content-Encoding: nonce\0", "utf8"), Buffer.from([1])])).subarray(0, 12);

  // Single record: plaintext || 0x02 padding delimiter (RFC 8188).
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.concat([plaintext, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096, 0);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, ciphertext]);
}

const isLoopback = (host: string): boolean =>
  host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";

/** Send one encrypted push to one subscription. Never throws. */
export async function sendWebPush(
  subscription: PushSubscriptionLike,
  payload: PushPayload,
  opts: { ttlSeconds?: number; urgency?: "very-low" | "low" | "normal" | "high" } = {},
): Promise<PushSendResult> {
  if (!vapidKeysValid())
    return { ok: false, status: 0, pruned: false, code: "PUSH_NOT_CONFIGURED",
      error: "VAPID keys are missing or malformed — run npm run generate-vapid and set VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY/VAPID_SUBJECT." };
  let url: URL;
  try { url = new URL(subscription.endpoint); } catch {
    return { ok: false, status: 0, pruned: false, code: "PUSH_ENDPOINT_INVALID", error: "Subscription endpoint is not a valid URL." };
  }
  // Real push services are https; plain http is accepted only on loopback
  // so local mock push servers can prove delivery in tests.
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url.hostname)))
    return { ok: false, status: 0, pruned: false, code: "PUSH_ENDPOINT_INVALID", error: "Subscription endpoint must be https." };

  let body: Buffer;
  try {
    body = encryptPushPayload(subscription, Buffer.from(JSON.stringify(payload), "utf8"));
  } catch (e: any) {
    return { ok: false, status: 0, pruned: false, code: "PUSH_ENCRYPT_FAILED", error: String(e?.message || e).slice(0, 200) };
  }
  const timeoutMs = Math.min(30_000, Math.max(1_000, Number(process.env.PUSH_TIMEOUT_MS || 10_000) || 10_000));
  try {
    const r = await fetch(url, {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        authorization: `vapid t=${buildVapidJwt(subscription.endpoint)}, k=${vapidPublicKey()}`,
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: String(opts.ttlSeconds ?? 24 * 3600),
        urgency: opts.urgency || "normal",
        ...(payload.tag ? { topic: payload.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) } : {}),
      },
      body: new Uint8Array(body),
    });
    await r.text().catch(() => "");
    if (r.status === 404 || r.status === 410)
      return { ok: false, status: r.status, pruned: true, code: "PUSH_SUBSCRIPTION_GONE",
        error: `Push service returned ${r.status}; subscription pruned.` };
    if (r.ok) return { ok: true, status: r.status, pruned: false, code: "PUSH_SENT" };
    return { ok: false, status: r.status, pruned: false, code: "PUSH_REJECTED",
      error: `Push service returned ${r.status}.` };
  } catch (e: any) {
    return { ok: false, status: 0, pruned: false, code: "PUSH_TRANSPORT_FAILED",
      error: String(e?.message || e).slice(0, 200) };
  }
}

export interface PushFanoutResult {
  attempted: number; sent: number; pruned: number; failed: number;
  code: string;
}

/**
 * Fan out to the right dashboards: every owner subscription + the bound
 * client's portal subscriptions (clientKey omitted = owner only).
 * Gone subscriptions (404/410) are deleted; failures are stamped.
 */
export async function sendPushToDashboards(
  input: { clientKey?: string | null; payload: PushPayload;
    urlFor?: (audience: string) => string;
    /** Restrict fan-out (Phase 5 test/status): portal test reaches only
        that client's portal devices, owner test owner (+ that client). */
    audiences?: ("owner" | "portal")[] },
): Promise<PushFanoutResult> {
  if (!pushSenderReady())
    return { attempted: 0, sent: 0, pruned: 0, failed: 0, code: "PUSH_NOT_CONFIGURED" };
  const audiences: ("owner" | "portal")[] = input.audiences?.length ? input.audiences
    : input.clientKey ? ["owner", "portal"] : ["owner"];
  const clauses: Record<string, unknown>[] = [];
  if (audiences.includes("owner")) clauses.push({ audience: "owner" });
  if (audiences.includes("portal") && input.clientKey)
    clauses.push({ audience: "portal", clientKey: input.clientKey });
  const where = clauses.length === 1 ? clauses[0] : { OR: clauses };
  const subs: PushSubscriptionLike[] = await db.pushSubscription.findMany({ where, take: 500 }).catch(() => []);
  let sent = 0, pruned = 0, failed = 0;
  await Promise.all(subs.map(async (sub) => {
    const payload: PushPayload = {
      ...input.payload,
      url: input.payload.url || input.urlFor?.(String(sub.audience || "owner")),
    };
    const r = await sendWebPush(sub, payload);
    if (r.ok) {
      sent++;
      if (sub.id) await db.pushSubscription.update({ where: { id: sub.id },
        data: { lastSeenAt: new Date(), lastDeliveredAt: new Date(), lastError: null, failureCount: 0 } }).catch(() => null);
    } else if (r.pruned) {
      pruned++;
      await db.pushSubscription.deleteMany({ where: { endpoint: sub.endpoint } }).catch(() => null);
    } else {
      failed++;
      if (sub.id) await db.pushSubscription.update({ where: { id: sub.id },
        data: { lastError: `${r.code}: ${r.error || ""}`.slice(0, 300),
          failureCount: { increment: 1 } } }).catch(() => null);
    }
  }));
  return { attempted: subs.length, sent, pruned, failed, code: sent ? "PUSH_SENT" : subs.length ? "PUSH_FAILED" : "PUSH_NO_SUBSCRIPTIONS" };
}

const dashboardUrl = (audience: string): string => (audience === "portal" ? "/portal" : "/owner");

/** New-lead push (fire-and-forget safe; never throws into lead capture). */
export async function notifyLeadPush(input: {
  clientKey: string; leadId?: string; name?: string; phone?: string; productInterest?: string;
}): Promise<PushFanoutResult> {
  try {
    return await sendPushToDashboards({
      clientKey: input.clientKey,
      urlFor: dashboardUrl,
      payload: {
        title: "New lead",
        body: [input.name, input.phone, input.productInterest].filter(Boolean).join(" · ")
          || "A visitor left their details.",
        tag: input.leadId ? `lead-${input.leadId}` : "lead",
        data: { type: "lead", id: input.leadId || null, clientKey: input.clientKey },
      },
    });
  } catch {
    return { attempted: 0, sent: 0, pruned: 0, failed: 0, code: "PUSH_FAILED" };
  }
}

/** Unanswered-question push (fire-and-forget safe). */
export async function notifyUnansweredPush(input: {
  clientKey: string; questionId?: string; question: string;
}): Promise<PushFanoutResult> {
  try {
    return await sendPushToDashboards({
      clientKey: input.clientKey,
      urlFor: dashboardUrl,
      payload: {
        title: "Unanswered question",
        body: String(input.question || "").slice(0, 160),
        tag: input.questionId ? `unanswered-${input.questionId}` : "unanswered",
        data: { type: "unanswered", id: input.questionId || null, clientKey: input.clientKey },
      },
    });
  } catch {
    return { attempted: 0, sent: 0, pruned: 0, failed: 0, code: "PUSH_FAILED" };
  }
}
