import app from "./app";
import { config } from "./config";
import { ProductIndexService } from "./app/modules/ProductIndex/productindex.service";
import { SetupService, formatSetupReport } from "./app/modules/Setup/setup.service";
import { startMemoryScheduler } from "./app/modules/KnowledgeBase/website.crawl";

app.listen(config.port, () => {
  // V5.0: keep the product knowledge index fresh in the background
  // (initial warm-up + periodic refresh). Guarded inside the service —
  // a failed sync is a report line, never a crashed server.
  try { ProductIndexService.startBackgroundSync(); } catch { /* index sync is best-effort */ }
  // Memory module: scheduled website-memory refresh for due sources
  // (MEMORY_WEBSITE_SCHEDULER_INTERVAL_MIN, 0 = off; single-instance timer).
  try { startMemoryScheduler(); } catch { /* scheduler is best-effort */ }
  console.log(`chatbot-api listening on :${config.port} (${config.nodeEnv})`);
  // V4.2: print the live setup checklist at startup, so a missing licence,
  // database or key is visible in the console immediately — with the fix.
  // Guarded: a failed check must NEVER stop the server from running.
  SetupService.getStatus()
    .then((status) => console.log(formatSetupReport(status, config.port)))
    .catch(() => console.log(`  Setup check could not run — open http://localhost:${config.port}/setup for details.`));
});
