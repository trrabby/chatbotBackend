import cors from "cors";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { ApiRoutes } from "./app/routes";
import { InternalLicenseRoutes } from "./app/modules/License/license.sync";
import { publicStatsHandler } from "./app/modules/Public/public.stats";
import { onlineOnlyGuard } from "./app/modules/OfflineSync/online-only";
import { config } from "./config";
import { corsOptionsFromEnv, errorEnvelopeMiddleware, globalErrorHandler, notFoundHandler } from "./shared/http";
import { trustProxySetting } from "./shared/durable-state";
import { mediaStorageDir } from "./app/modules/Media/media.service";
const app = express();
// Phase 8 XFF-spoof fix: trust exactly ONE proxy hop by default
// (Dokploy/Traefik). req.ip is then the XFF entry that proxy appended —
// the real client — and attacker-supplied earlier XFF entries are ignored.
// TRUST_PROXY=false when directly exposed; =true only behind a proxy that
// strips inbound XFF. Rate limits/lockouts/audit read req.ip via
// clientIp(), never the raw x-forwarded-for header.
app.set("trust proxy", trustProxySetting());
// CORS (17 Dec 2026 owner-login fix): reflect the request Origin (never
// "*") with credentials allowed, so the separate frontend's
// credentials:"include" fetches are not blocked by the browser, and
// answer OPTIONS preflight for every route. CORS_ORIGINS optionally
// restricts reflection to an allowlist (see src/shared/http.ts).
app.use(cors(corsOptionsFromEnv()));
app.options(/.*/, cors(corsOptionsFromEnv()));
// Every JSON error leaves as { success:false, message, code }.
app.use(errorEnvelopeMiddleware);
// V4: keep the raw body so the Facebook webhook can verify Meta's
// X-Hub-Signature-256 HMAC over the exact bytes received.
app.use(express.json({ limit: "1mb", verify: (req: any, _res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ extended: true }));
// §18.10: offline-queued writes may only replay through offline-sync /
// registry-draft; licence/billing/channel/client/test (and every other
// mutating) endpoint explicitly rejects the offline-queued flag.
app.use(onlineOnlyGuard);
// V5.4: the embeddable widget bundle (built by `npm run build:widget`). Stores load it cross-origin with a plain <script>,
// so it is served with CORS open and a short cache + ETag: a widget fix reaches every shop within minutes of a deploy.
// (Plain script load, no credentials — "*" is correct here and only here.)
app.use("/embed", express.static(path.join(__dirname, "..", "public", "embed"), { maxAge: "5m", setHeaders: (res) => { res.setHeader("Access-Control-Allow-Origin", "*"); } }));
// Media library files (2 Jan 2027): permanent per-client uploads on the
// MEDIA_STORAGE_DIR volume, public by unguessable uuid URL, CORS open like
// /embed (plain <img>/link loads cross-origin, no credentials). express.static
// is path-traversal safe; dotfiles/index are off. Immutable names => long cache.
try { fs.mkdirSync(mediaStorageDir(), { recursive: true }); } catch (e: any) { console.error("[media] storage dir not writable:", mediaStorageDir(), e?.message || e); }
app.use("/media-files", express.static(mediaStorageDir(), {
  index: false, dotfiles: "ignore", maxAge: "365d", immutable: true,
  setHeaders: (res) => { res.setHeader("Access-Control-Allow-Origin", "*"); res.setHeader("X-Content-Type-Options", "nosniff"); },
}));
const healthHandler = async (_req: express.Request, res: express.Response) => {
  let db = "ok";
  try { const { prisma } = await import("./shared/prisma"); await prisma.$queryRaw`SELECT 1`; }
  catch (e: any) { db = "down"; console.error("[health] database check failed:", e?.message || e); }
  const ok = db === "ok";
  res.status(ok ? 200 : 503).json({
    success: ok, service: "chatbot-api", status: ok ? "ok" : "degraded", database: db, version: "7.0.0",
    ...(ok ? {} : { message: "Database is unavailable right now. Please try again shortly.", code: "SERVICE_UNAVAILABLE" }),
  });
};
app.get("/health", healthHandler);
app.get("/api/health", healthHandler);
// Generic backend root (owner, 17 Dec 2026): like his other backends, the
// API root answers plain text only. Everything visible — public home,
// Owner Console, Client Portal — lives in the separate frontend
// (trrabby/chatbotFrontend, port 3400). No HTML is served from here.
const runningHandler = (_req: express.Request, res: express.Response) => {
  res.type("text/plain").send(`Chatbot backend server is running at port ${config.port}`);
};
app.get("/", runningHandler);
app.get("/api", runningHandler);
// Old static-page paths now point at the frontend: redirect when
// FRONTEND_URL (alias CHATBOT_FRONTEND_URL) is configured, else plain pointer.
const frontendRedirect = (frontendPath: string) => (_req: express.Request, res: express.Response) => {
  if (config.frontendUrl) { res.redirect(302, `${config.frontendUrl}${frontendPath}`); return; }
  res.type("text/plain").send(`Chatbot backend server is running at port ${config.port}. The interface is in the separate chatbot frontend (chatbotFrontend, port 3400) at ${frontendPath} — set FRONTEND_URL=https://chatbot.webcraft.com.bd on this backend to redirect here automatically.`);
};
app.get("/admin", frontendRedirect("/owner"));
app.get("/portal", frontendRedirect("/portal"));
app.get("/setup", frontendRedirect("/owner"));
// Live aggregate stats for the frontend public home (real DB counts only).
app.get("/api/public/stats", publicStatsHandler);
app.use("/internal", InternalLicenseRoutes);   // same path the store exposes, so WebCraft can use one URL shape for both
app.use("/api", ApiRoutes);
app.use(notFoundHandler);
app.use(globalErrorHandler);
export default app;
