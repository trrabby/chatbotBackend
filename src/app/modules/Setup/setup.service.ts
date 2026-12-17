import { config } from "../../../config";
import { settingsServiceConfig } from "../../../config/settings.config";
import { shopConfig } from "../../../config/shop.config";
import { prisma } from "../../../shared/prisma";
import { fbConfig, fbMissingConfig, isFbConfigured } from "../Facebook/facebook.config";
import { resolveVisionModel, testAiConnection, AiTestResult } from "../Ai/ai.client";
import { LicenseService, licenseFixFor } from "../License/license.service";
import { ProductIndexService } from "../ProductIndex/productindex.service";
import { SettingsService } from "../Settings/settings.service";

/**
 * V4.2 — setup visibility & diagnostics.
 *
 * One live checklist answering "is this install set up correctly, and if
 * not, exactly what do I add?" — used by GET /api/setup/status, the /setup
 * page (and the site root) and the server startup console block, so all
 * three always agree. Every check is guarded: a failed check is DATA here,
 * never an exception, and this module must never stop the server starting.
 * No secret values are ever returned — only set / not set.
 */
export type SetupCheckStatus = "ok" | "warn" | "error";
export interface SetupCheck { id: string; label: string; status: SetupCheckStatus; detail: string; fix?: string }
export interface SetupStatus {
  success: true;
  overall: "ready" | "action_needed";
  checks: SetupCheck[];
  links: { admin: string; health: string };
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e ?? "unknown error"));

/** One-line version of a (possibly multi-line) error — Prisma errors in
 *  particular bury the useful line ("Can't reach database server at …")
 *  under invocation boilerplate. */
const shortErr = (e: unknown): string => {
  const lines = errMsg(e).split("\n").map((s) => s.trim()).filter(Boolean);
  const line = lines.find((s) => /can't reach|timed out|authentication failed|does not exist|ECONNREFUSED/i.test(s)) || lines[0] || "unknown error";
  return line.length > 180 ? `${line.slice(0, 180)}…` : line;
};

/** Race a promise against a timeout; the underlying promise keeps its own
 *  catch handlers, so a late rejection never becomes unhandled. */
const withTimeout = async <T>(p: Promise<T>, ms: number): Promise<T | null> => {
  let t: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => { t = setTimeout(() => resolve(null), ms); });
  try { return await Promise.race([p, timeout]); } finally { if (t) clearTimeout(t); }
};

const fetchWithTimeout = async (url: string, ms: number): Promise<Response | null> => {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { signal: ctl.signal }); } catch { return null; } finally { clearTimeout(t); }
};

async function buildChecks(): Promise<SetupCheck[]> {
  const checks: SetupCheck[] = [];
  const push = (c: SetupCheck) => { checks.push(c); };

  /* ── DATABASE_URL ─────────────────────────────────────────────────── */
  const databaseUrlSet = Boolean(process.env.DATABASE_URL);
  push(databaseUrlSet
    ? { id: "env_database_url", label: "DATABASE_URL", status: "ok", detail: "DATABASE_URL is set in .env." }
    : { id: "env_database_url", label: "DATABASE_URL", status: "error", detail: "DATABASE_URL is not set — the chatbot has nowhere to store chats, leads and settings.", fix: "Set DATABASE_URL in .env (see .env.example), then run npm run prisma:migrate." });

  /* ── Database reachable ───────────────────────────────────────────── */
  let dbOk = false;
  let dbErr = "";
  if (databaseUrlSet) {
    const attempt = (async (): Promise<boolean> => {
      try { await prisma.$queryRaw`SELECT 1`; return true; }
      catch (e) { dbErr = shortErr(e); return false; }
    })();
    dbOk = (await withTimeout(attempt, 3000)) === true;
    if (!dbOk && !dbErr) dbErr = "timed out after 3s";
  }
  push(!databaseUrlSet
    ? { id: "database", label: "Database connection", status: "error", detail: "Cannot connect — DATABASE_URL is not set.", fix: "Set DATABASE_URL in .env, make sure PostgreSQL is running, then run npm run prisma:migrate." }
    : dbOk
      ? { id: "database", label: "Database connection", status: "ok", detail: "PostgreSQL answered SELECT 1." }
      : { id: "database", label: "Database connection", status: "error", detail: `Could not reach PostgreSQL (${dbErr}).`, fix: "Check PostgreSQL is running and DATABASE_URL is correct, then run npm run prisma:migrate." });

  /* ── Migrations applied (only meaningful when the DB answers) ────── */
  if (!dbOk) {
    push({ id: "migrations", label: "Database migrations", status: "error", detail: "Could not check migrations — the database is unreachable.", fix: "Fix the database connection first, then run npm run prisma:migrate." });
  } else {
    try {
      const tables = await prisma.$queryRaw<{ table_name: string }[]>`
        SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name IN ('leads', 'chatbot_settings', 'pending_return_requests', 'product_index_entries')`;
      const cols = await prisma.$queryRaw<{ column_name: string }[]>`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'pending_return_requests' AND column_name = 'kind'`;
      const have = new Set(tables.map((r) => r.table_name));
      const missing: string[] = [];
      if (!have.has("pending_return_requests")) missing.push("the pending_return_requests table");
      if (!have.has("leads")) missing.push("the leads table (V4 lead capture)");
      if (!have.has("chatbot_settings")) missing.push("the chatbot_settings table (V3.2 settings overrides)");
      if (!have.has("product_index_entries")) missing.push("the product_index_entries table (V5.0 product knowledge index)");
      if (have.has("pending_return_requests") && cols.length === 0) missing.push("the pending_return_requests.kind column (V4 exchanges)");
      push(missing.length === 0
        ? { id: "migrations", label: "Database migrations", status: "ok", detail: "All key tables are present, including leads and the V4 exchange column." }
        : { id: "migrations", label: "Database migrations", status: "error", detail: `Migrations are not fully applied — missing ${missing.join(", ")}.`, fix: "Run npm run prisma:migrate (development) or npm run prisma:deploy (production) in the chatbot-api folder." });
    } catch (e) {
      push({ id: "migrations", label: "Database migrations", status: "error", detail: `Could not inspect the database schema (${shortErr(e)}).`, fix: "Run npm run prisma:migrate in the chatbot-api folder." });
    }
  }

  /* ── Client key ───────────────────────────────────────────────────── */
  push(config.clientKey
    ? { id: "client_key", label: "Client key", status: "ok", detail: "CHATBOT_CLIENT_KEY is set." }
    : { id: "client_key", label: "Client key", status: "error", detail: "CHATBOT_CLIENT_KEY is not set — the widget cannot identify this shop.", fix: "Set CHATBOT_CLIENT_KEY in .env and use the same value as NEXT_PUBLIC_CHATBOT_KEY in the shop frontend." });

  /* ── Licence ──────────────────────────────────────────────────────── */
  try {
    const decision = await LicenseService.isChatbotEnabled(config.clientKey);
    if (!decision.enabled) {
      push({ id: "license", label: "Licence", status: "error", detail: `Chat is blocked: ${decision.reason}.`, fix: licenseFixFor(decision.reason) });
    } else if (decision.reason.startsWith("licensed via client config")) {
      push({ id: "license", label: "Licence", status: "ok", detail: "Licensed via the client_configs row for this shop (feature \"chatbot\" granted)." });
    } else if (decision.reason === "licensed via env") {
      push({ id: "license", label: "Licence", status: "ok", detail: "Licensed via .env (LICENSE_MODE=enforce, feature \"chatbot\" granted)." });
    } else {
      push({ id: "license", label: "Licence", status: "warn", detail: "Chat works only because LICENSE_MODE=open (local/test mode) — no licence is actually configured for this shop.", fix: "Before production, set LICENSE_MODE=enforce, LICENSE_STATUS=ACTIVE and LICENSE_FEATURES including chatbot in .env, or sync a client_configs row granting the chatbot feature. See shop-patch/LICENSE-GATING.md." });
    }
  } catch (e) {
    push({ id: "license", label: "Licence", status: "error", detail: `Licence check failed (${errMsg(e)}).`, fix: "Check the licence configuration in .env (LICENSE_MODE, LICENSE_STATUS, LICENSE_FEATURES). See shop-patch/LICENSE-GATING.md." });
  }

  /* ── Shop URL + reachability ──────────────────────────────────────── */
  const shopUrlSet = Boolean(process.env.SHOP_API_BASE_URL);
  push(shopUrlSet
    ? { id: "shop_url", label: "Shop API URL", status: "ok", detail: `SHOP_API_BASE_URL is set (${shopConfig.baseUrl}).` }
    : { id: "shop_url", label: "Shop API URL", status: "error", detail: "SHOP_API_BASE_URL is not set — falling back to the local default http://localhost:5100/api, which is wrong for most installs.", fix: "Set SHOP_API_BASE_URL in .env to your shop backend's /api URL." });
  const shopSettingsUrl = `${shopConfig.baseUrl}${shopConfig.paths.settings}`;
  const shopRes = await fetchWithTimeout(shopSettingsUrl, 3000);
  push(shopRes && shopRes.ok
    ? { id: "shop_reachable", label: "Shop API reachable", status: "ok", detail: `Shop answered at ${shopSettingsUrl}.` }
    : { id: "shop_reachable", label: "Shop API reachable", status: "warn", detail: shopRes ? `Shop answered HTTP ${shopRes.status} at ${shopSettingsUrl}.` : `Could not reach the shop at ${shopSettingsUrl}.`, fix: "Check the shop backend is running and SHOP_API_BASE_URL is correct. Until then the chatbot uses .env fallback values and product/order lookups will fail." });

  /* ── Shop config secret (optional two-way settings) ───────────────── */
  push(settingsServiceConfig.shopConfigSecret
    ? { id: "shop_config_secret", label: "Shop config secret", status: "ok", detail: "SHOP_CONFIG_SECRET is set — shop-managed secret settings can load." }
    : { id: "shop_config_secret", label: "Shop config secret", status: "warn", detail: "SHOP_CONFIG_SECRET is not set — secret settings managed in the shop dashboard (AI key, search key) will not load; .env values are used instead.", fix: "Set SHOP_CONFIG_SECRET in .env to the same value as CHATBOT_CONFIG_SECRET in the shop's .env (requires the shop patch — see shop-patch/SHOP-PATCH.md)." });

  /* ── AI key (resolved: shop settings > DB overrides > .env) ───────── */
  const ai = await withTimeout(SettingsService.getAiConfig().catch(() => null), 6000);
  push(ai && ai.apiKey
    ? { id: "ai", label: "AI provider", status: "ok", detail: `AI is configured (provider: ${ai.provider}, model: ${ai.model}). The key itself is never shown.` }
    : { id: "ai", label: "AI provider", status: "warn", detail: "No AI API key found in shop settings, DB overrides or .env.", fix: "Set chatbot_ai_api_key in the shop's Chatbot settings (or AI_API_KEY in .env). Without it, AI-written replies are off — the bot still answers product, shipping, tracking and returns questions with built-in replies." });

  /* ── Vision / picture search (V4.4: reported SEPARATELY and truthfully)
   * Before V4.4 the AI check above said "AI OK" while picture search
   * silently demanded a separate AI_VISION_MODEL env and failed in chat.
   * Now the vision model is derived from the configured provider/model
   * when no explicit override is set — this check shows which model will
   * actually be used, or exactly what is missing. */
  const visionModel = ai ? resolveVisionModel(ai.provider, ai.model, ai.visionModel) : "";
  push(!ai || !ai.apiKey
    ? { id: "ai_vision", label: "Vision AI (picture search)", status: "warn", detail: "Picture search is OFF — no AI API key is configured, so uploaded photos cannot be read.", fix: "Configure an AI provider + key (chatbot_ai_api_key in the shop's Chatbot settings, or AI_API_KEY in .env). The vision model is then derived automatically; set chatbot_ai_vision_model / AI_VISION_MODEL only to override it." }
    : visionModel
      ? { id: "ai_vision", label: "Vision AI (picture search)", status: "ok", detail: `Picture search can read photos with model "${visionModel}" (${ai.visionModel ? "explicitly configured" : "derived from the configured AI provider/model"}).` }
      : { id: "ai_vision", label: "Vision AI (picture search)", status: "warn", detail: "Picture search is OFF — no vision model could be derived from the configured AI provider/model.", fix: "Set chatbot_ai_vision_model in the shop's Chatbot settings (or AI_VISION_MODEL in .env) to a vision-capable model for your provider." });

  /* ── Web search (product-usefulness live lookups) ─────────────────── */
  const ws = await withTimeout(SettingsService.getWebSearchConfig().catch(() => null), 6000);
  push(ws && ws.provider !== "none" && ws.apiKey
    ? { id: "web_search", label: "Web search", status: "ok", detail: `Web search is configured (provider: ${ws.provider}) for live product-usefulness lookups.` }
    : { id: "web_search", label: "Web search", status: "warn", detail: "Web search is not configured — \"what is it good for?\" answers can only come from the local cache, and anything not cached yet cannot be looked up live.", fix: "Set WEB_SEARCH_PROVIDER (tavily or brave) and WEB_SEARCH_API_KEY in .env, or the matching keys in the shop's Chatbot settings." });

  /* ── Product knowledge index (V5.0) ──────────────────────────────────
   * Problem→solution matching at any catalogue size reads this index.
   * States are reported honestly: which embedding mode is in use (the
   * owner's existing AI key, or the zero-cost built-in local matcher),
   * how many products are indexed, and when it last synced. An empty or
   * local-mode index is a warning, not an error — the V4.9 live snapshot
   * path still answers meanwhile. A missing TABLE is an error: the fix
   * is the V5.0 migration. */
  try {
    const idx = await ProductIndexService.getStatus(config.clientKey);
    const lastSync = idx.lastSyncedAt ? ` Last synced ${idx.lastSyncedAt}.` : "";
    if (idx.tableMissing) {
      push({ id: "product_index", label: "Product index", status: "error", detail: "The product_index_entries table does not exist — the V5.0 migration has not been applied, so the product index is running in temporary in-process memory only.", fix: "Run npm run prisma:deploy (production) or npm run prisma:migrate (development) in the chatbot-api folder, then restart. Until then, problem→solution matching still works via the live catalogue snapshot (first ~100 products)." });
    } else if (idx.building) {
      push({ id: "product_index", label: "Product index", status: "warn", detail: `The product index is building now (${idx.productCount} products so far, mode: ${idx.embeddingLabel}). Problem→solution questions use the best available state meanwhile.`, fix: "Wait for the sync to finish, then reload this page. You can watch progress via GET /api/admin/product-index/status." });
    } else if (idx.productCount === 0) {
      push({ id: "product_index", label: "Product index", status: "warn", detail: "The product index is empty — problem→solution matching currently falls back to the live catalogue snapshot (first ~100 products). The index builds automatically in the background and refreshes periodically.", fix: "To build it now, call POST /api/admin/product-index/rebuild with the server service key, or simply ask the chatbot a problem question (e.g. \"I have low energy — any solution?\") and wait a moment." });
    } else if (idx.embeddingId === "local:tfidf-v1") {
      push({ id: "product_index", label: "Product index", status: "warn", detail: `Ready: ${idx.productCount} products indexed, using the built-in local matcher (TF-IDF) — no embedding provider is available, so matching is keyword-semantic rather than neural. It still works at zero cost.${lastSync}${idx.storage === "memory" ? " Storage: in-process memory (database unavailable)." : ""}`, fix: "For the most precise problem→product matching, configure an AI provider whose embeddings the index can reuse at no extra cost — e.g. provider gemini (free tier) in the shop's Chatbot settings — then rebuild via POST /api/admin/product-index/rebuild. Nothing else changes; the same key is used." });
    } else {
      push({ id: "product_index", label: "Product index", status: "ok", detail: `Ready: ${idx.productCount} products indexed with ${idx.embeddingLabel}.${lastSync}${idx.storage === "memory" ? " Storage: in-process memory (database unavailable)." : ""}` });
    }
  } catch (e) {
    push({ id: "product_index", label: "Product index", status: "warn", detail: `Could not read the product index state (${shortErr(e)}). Problem→solution matching falls back to the live catalogue snapshot.`, fix: "Check the database connection, then reload this page." });
  }

  /* ── Server service key ─────────────────────────────────────────── */
  push(config.adminKey
    ? { id: "admin_key", label: "Server service key", status: "ok", detail: "CHATBOT_ADMIN_KEY is set — server-to-server admin calls are available (no human key login)." }
    : { id: "admin_key", label: "Server service key", status: "warn", detail: "CHATBOT_ADMIN_KEY is not set — server service-key admin calls are REFUSED (fail closed). Developer login and shop ADMIN / SUPER_ADMIN login still work.", fix: "Set CHATBOT_ADMIN_KEY in .env for server-to-server admin calls." });

  /* ── Facebook / Messenger (optional channel) ──────────────────────── */
  push(isFbConfigured()
    ? { id: "facebook", label: "Facebook / Messenger", status: "ok", detail: `Facebook channel is configured for Page ${fbConfig.pageId} (comment auto-reply ${fbConfig.autoReplyEnabled ? "on" : "OFF"}, Messenger ordering ${fbConfig.messengerOrdersEnabled ? "on" : "off — lead fallback"}). Still needs chatbot_fb_enabled=true in settings and the chatbotMessenger licence feature.` }
    : { id: "facebook", label: "Facebook / Messenger", status: "warn", detail: `Facebook channel is OFF (fail closed). Missing: ${fbMissingConfig().join(", ") || "none"}. Comment auto-reply and Messenger chat stay off until all FB_* values are set.`, fix: "Add the missing FB_* values in .env — see FB-SETUP.md. FB_APP_SECRET is required so forged webhooks are refused." });

  return checks;
}

export const SetupService = {
  /**
   * V4.6: REAL AI connection test — sends an actual prompt to the
   * configured provider/model and returns its reply or the real error.
   * (getStatus only checks that a key EXISTS; this proves it WORKS.)
   * Never throws.
   */
  async testAi(): Promise<AiTestResult & { success: boolean }> {
    try { return { success: true, ...(await testAiConnection()) }; }
    catch (e) { return { success: true, ok: false, provider: "", model: "", latencyMs: 0, error: errMsg(e) }; }
  },
  /** Live setup checklist. Never throws. */
  async getStatus(): Promise<SetupStatus> {
    let checks: SetupCheck[];
    try { checks = await buildChecks(); }
    catch (e) {
      checks = [{ id: "setup", label: "Setup check", status: "error", detail: `The setup check itself failed (${errMsg(e)}).`, fix: "Check the server console for details, then reload this page." }];
    }
    return {
      success: true,
      overall: checks.some((c) => c.status === "error") ? "action_needed" : "ready",
      checks,
      links: { admin: "/admin", health: "/health" },
    };
  },
};

const SYMBOL: Record<SetupCheckStatus, string> = { ok: "✓", warn: "!", error: "✗" };

/** The startup console block — same checks, plain text, no colours. */
export const formatSetupReport = (status: SetupStatus, port: number): string => {
  const lines = ["── Chatbot setup ──────────────────────────────"];
  for (const c of status.checks) {
    lines.push(`  ${SYMBOL[c.status]} ${c.label}: ${c.detail}`);
    if (c.fix && c.status !== "ok") lines.push(`      → Fix: ${c.fix}`);
  }
  lines.push(status.overall === "ready"
    ? "  Overall: READY — no blocking setup problems."
    : "  Overall: SETUP NEEDED — fix the ✗ items above (warnings are optional).");
  lines.push(`  Setup page: http://localhost:${port}/setup   Admin: http://localhost:${port}/admin`);
  lines.push("───────────────────────────────────────────────");
  return lines.join("\n");
};
