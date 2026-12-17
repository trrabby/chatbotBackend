import cors from "cors";
import express from "express";
import path from "node:path";
import { ApiRoutes } from "./app/routes";
import { InternalLicenseRoutes } from "./app/modules/License/license.sync";
import { publicStatsHandler } from "./app/modules/Public/public.stats";
import { config } from "./config";
const app = express();
app.use(cors());
// V4: keep the raw body so the Facebook webhook can verify Meta's
// X-Hub-Signature-256 HMAC over the exact bytes received.
app.use(express.json({ limit: "1mb", verify: (req: any, _res, buf) => { req.rawBody = buf; } }));
// V5.4: the embeddable widget bundle (built by `npm run build:widget`). Stores load it cross-origin with a plain <script>,
// so it is served with CORS open and a short cache + ETag: a widget fix reaches every shop within minutes of a deploy.
app.use("/embed", express.static(path.join(__dirname, "..", "public", "embed"), { maxAge: "5m", setHeaders: (res) => { res.setHeader("Access-Control-Allow-Origin", "*"); } }));
const healthHandler = async (_req: express.Request, res: express.Response) => {
  let db = "ok";
  try { const { prisma } = await import("./shared/prisma"); await prisma.$queryRaw`SELECT 1`; }
  catch (e: any) { db = "down"; console.error("[health] database check failed:", e?.message || e); }
  res.status(db === "ok" ? 200 : 503).json({ success: db === "ok", service: "chatbot-api", status: db === "ok" ? "ok" : "degraded", database: db, version: "7.0.0" });
};
app.get("/health", healthHandler);
app.get("/api/health", healthHandler);
// Generic backend root (owner, 17 Dec 2026): like his other backends, the
// API root answers plain text only. Everything visible — public home,
// Owner Console, Client Portal — lives in the separate frontend
// (trrabby/chatbotFrontend, port 3500). No HTML is served from here.
const runningHandler = (_req: express.Request, res: express.Response) => {
  res.type("text/plain").send(`Chatbot backend server is running at port ${config.port}`);
};
app.get("/", runningHandler);
app.get("/api", runningHandler);
// Old static-page paths now point at the frontend: redirect when
// CHATBOT_FRONTEND_URL is configured, else a plain pointer message.
const frontendRedirect = (frontendPath: string) => (_req: express.Request, res: express.Response) => {
  if (config.frontendUrl) { res.redirect(302, `${config.frontendUrl}${frontendPath}`); return; }
  res.type("text/plain").send(`Chatbot backend server is running at port ${config.port}. The interface is in the separate chatbot frontend (chatbotFrontend, port 3500) at ${frontendPath} — set CHATBOT_FRONTEND_URL on this backend to redirect here automatically.`);
};
app.get("/admin", frontendRedirect("/owner"));
app.get("/portal", frontendRedirect("/portal"));
app.get("/setup", frontendRedirect("/owner"));
// Live aggregate stats for the frontend public home (real DB counts only).
app.get("/api/public/stats", publicStatsHandler);
app.use("/internal", InternalLicenseRoutes);   // same path the store exposes, so WebCraft can use one URL shape for both
app.use("/api", ApiRoutes);
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("[server] error:", err?.stack || err?.message || err); res.status(err?.statusCode || 500).json({ success: false, message: err?.statusCode ? err.message : "Something went wrong on the server. Please try again; the error has been logged." });
});
export default app;
