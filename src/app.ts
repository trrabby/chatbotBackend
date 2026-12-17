import cors from "cors";
import express from "express";
import path from "node:path";
import { ApiRoutes } from "./app/routes";
import { InternalLicenseRoutes } from "./app/modules/License/license.sync";
import { publicStatsHandler, webcraftContactUrl } from "./app/modules/Public/public.stats";
import fs from "node:fs";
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
// Technical console: one static, dependency-free HTML page (fallback until separate frontend parity; V7).
// Works from both src/ (tsx dev) and dist/ (built) — public/ sits at the project root in both cases.
app.get("/admin", (_req, res) => res.sendFile(path.join(__dirname, "..", "public", "admin.html")));
// V4.2 setup page: the first thing a new install should see. Served at
// /setup AND at the root (which previously answered "Cannot GET /").
app.get("/portal", (_req, res) => res.sendFile(path.join(__dirname, "..", "public", "portal.html")));
app.get("/setup", (_req, res) => res.sendFile(path.join(__dirname, "..", "public", "setup.html")));
// Public marketing home (owner 16 Dec 2026): GET / is the public site,
// health stays /health + /api/health, setup stays /setup. CTA target is
// env-driven (WEBCRAFT_CONTACT_URL) so the contact path can change
// without a code edit; the page fetches live aggregate stats itself.
app.get("/api/public/stats", publicStatsHandler);
app.get("/", (_req, res) => {
  try {
    const html = fs.readFileSync(path.join(__dirname, "..", "public", "home.html"), "utf8")
      .split("__WEBCRAFT_CONTACT_URL__").join(webcraftContactUrl());
    res.setHeader("Cache-Control", "public, max-age=300");
    res.type("html").send(html);
  } catch (e: any) {
    console.error("[home] failed to serve public home:", e?.message || e);
    res.sendFile(path.join(__dirname, "..", "public", "setup.html"));
  }
});
app.use("/internal", InternalLicenseRoutes);   // same path the store exposes, so WebCraft can use one URL shape for both
app.use("/api", ApiRoutes);
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("[server] error:", err?.stack || err?.message || err); res.status(err?.statusCode || 500).json({ success: false, message: err?.statusCode ? err.message : "Something went wrong on the server. Please try again; the error has been logged." });
});
export default app;
