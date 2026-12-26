import app from "./app";
import { config } from "./config";
import { ProductIndexService } from "./app/modules/ProductIndex/productindex.service";
import { SetupService, formatSetupReport } from "./app/modules/Setup/setup.service";
import { startMemoryScheduler } from "./app/modules/KnowledgeBase/website.crawl";
import { ensureOwnClient } from "./app/modules/Platform/own-client";
import { startMirrorScheduler } from "./app/modules/Mirror/mirror.service";
import { startWebcraftLeadForwardScheduler } from "./app/modules/Leads/webcraft-lead-forward";
import { startupSecurityWarnings } from "./shared/durable-state";
import { refreshRevokedTokens } from "./app/modules/Developer/dev.auth";

// Phase 8: load durable owner-token revocations before accepting traffic
// (a logged-out token must stay revoked across restarts), then keep the
// cache fresh so revocations from another instance apply within ~30 s.
void refreshRevokedTokens().catch(() => undefined);
const revocationTimer = setInterval(() => { void refreshRevokedTokens().catch(() => undefined); },
  Math.max(5_000, Number(process.env.REVOCATION_CACHE_TTL_MS || 30_000) || 30_000));
revocationTimer.unref?.();
for (const warning of startupSecurityWarnings()) console.warn(`[security] ${warning}`);

app.listen(config.port, () => {
  // V5.0: keep the product knowledge index fresh in the background
  // (initial warm-up + periodic refresh). Guarded inside the service —
  // a failed sync is a report line, never a crashed server.
  try { ProductIndexService.startBackgroundSync(); } catch { /* index sync is best-effort */ }
  // Memory module: scheduled website-memory refresh for due sources
  // (MEMORY_WEBSITE_SCHEDULER_INTERVAL_MIN, 0 = off; single-instance timer).
  try { startMemoryScheduler(); } catch { /* scheduler is best-effort */ }
  // Phase 2 mirror poll: sync due mirror-enabled clients (per-client
  // interval; MIRROR_SCHEDULER_INTERVAL_MIN, 0 = off). Best-effort.
  try { startMirrorScheduler(); } catch { /* scheduler is best-effort */ }
  // Own-client lead forwarding retry processor (durable BackgroundJob
  // queue -> WebCraft contact endpoint; WEBCRAFT_LEAD_FORWARD_INTERVAL_SEC,
  // 0 = off). Best-effort; jobs stay queued if a tick fails.
  try { startWebcraftLeadForwardScheduler(); } catch { /* scheduler is best-effort */ }
  // Platform's own chatbot client (admin-only, no licence key): idempotent
  // seed so chatbot.webcraft.com.bd answers like any client. Best-effort —
  // a DB blip must never stop the server; POST /api/dev/own-client/seed retries.
  if (process.env.CHATBOT_OWN_CLIENT_SEED !== "false") {
    ensureOwnClient()
      .then((r) => console.log(`  Own chatbot client ready: ${r.clientKey} (${r.domains.join(", ")})${r.created ? " [created]" : ""}`))
      .catch((e) => console.log(`  Own chatbot client seed skipped: ${String(e?.message || e).slice(0, 200)}`));
  }
  console.log(`chatbot-api listening on :${config.port} (${config.nodeEnv})`);
  // Print platform diagnostics at startup, so a true blocker (database,
  // database or key is visible in the console immediately — with the fix.
  // Guarded: a failed check must NEVER stop the server from running.
  SetupService.getStatus()
    .then((status) => console.log(formatSetupReport(status, config.port)))
    .catch(() => console.log("  Platform diagnostics could not run — see /health."));
});
