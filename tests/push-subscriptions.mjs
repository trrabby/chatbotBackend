// Dashboard bell push storage (registered users only): validation + VAPID config gate. Run after tsc.
import assert from "node:assert";
let checks = 0; const ok = (c, m) => { checks++; assert.ok(c, m); };
process.env.VAPID_PUBLIC_KEY = "B".repeat(87);
process.env.VAPID_PRIVATE_KEY = "x".repeat(43);
const P = await import("../dist/app/modules/Push/push.route.js");
ok(P.pushConfigured() === true, "configured with both keys");
delete process.env.VAPID_PRIVATE_KEY;
ok(P.pushConfigured() === false, "not configured without private key");
const good = { audience: "portal", subscription: { endpoint: "https://push.example.com/abc",
  keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) } } };
ok(P.validateSubscription(good).value.audience === "portal", "valid subscription");
ok(!!P.validateSubscription({ subscription: { endpoint: "http://x.example/a", keys: good.subscription.keys } }).error, "http endpoint refused");
ok(!!P.validateSubscription({ subscription: { endpoint: "https://x.example/a", keys: { p256dh: "short", auth: "B".repeat(22) } } }).error, "bad p256dh refused");
ok(!!P.validateSubscription({ ...good, audience: "hacker" }).error, "unknown/public audience refused");
ok(!!P.validateSubscription({ subscription: good.subscription }).error, "missing audience refused");
console.log(`push-subscriptions: ${checks} checks passed`);
