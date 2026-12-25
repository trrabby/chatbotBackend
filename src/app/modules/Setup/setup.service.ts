import { config } from "../../../config";
import { prisma } from "../../../shared/prisma";
import { developerCredentialInfo, developerEnabled } from "../Developer/dev.auth";
import { testAiConnection, AiTestResult } from "../Ai/ai.client";

/**
 * Platform startup diagnostics (optional-WebCraft model).
 *
 * One platform, many clients. WebCraft is OPTIONAL: a client is commanded
 * by exactly one of embedded (chatbot feature inside a product project
 * such as Elite Store / SchoolOS / ApartmentOS), webcraft-standalone
 * (chatbot sold as its own WebCraft project), or admin-only (managed only
 * in the Owner Console). Per-client things (shop connector, AI key,
 * Facebook/WhatsApp) are configured per client in Settings/portal, so
 * their absence is information here — never a startup error.
 *
 * Overall is ACTION NEEDED only for true blockers: database unreachable,
 * missing encryption key in production, Owner Console login not configured.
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
const shortErr = (e: unknown): string => {
  const lines = errMsg(e).split("\n").map((s) => s.trim()).filter(Boolean);
  const line = lines.find((s) => /can't reach|timed out|authentication failed|does not exist|ECONNREFUSED/i.test(s)) || lines[0] || "unknown error";
  return line.length > 180 ? `${line.slice(0, 180)}…` : line;
};
const withTimeout = async <T>(p: Promise<T>, ms: number): Promise<T | null> => {
  let t: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => { t = setTimeout(() => resolve(null), ms); });
  try { return await Promise.race([p, timeout]); } finally { if (t) clearTimeout(t); }
};

const COMMANDERS = ["embedded", "webcraft-standalone", "admin-only"] as const;

async function buildChecks(): Promise<SetupCheck[]> {
  const checks: SetupCheck[] = [];
  const push = (c: SetupCheck) => { checks.push(c); };
  const production = config.nodeEnv === "production";

  push({ id: "server", label: "Server", status: "ok", detail: `Chatbot backend server is running at port ${config.port} (${config.nodeEnv}). Frontend (home / Owner Console / Client Portal) is the separate chatbotFrontend service.` });

  /* ── Database (blocker) ───────────────────────────────────────────── */
  const databaseUrlSet = Boolean(process.env.DATABASE_URL);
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
    ? { id: "database", label: "Database", status: "error", detail: "DATABASE_URL is not set — clients, memory, leads and settings have nowhere to live.", fix: "Set DATABASE_URL in .env (serial 5 database port 5401), then run npm run deploy." }
    : dbOk
      ? { id: "database", label: "Database", status: "ok", detail: "PostgreSQL answered SELECT 1." }
      : { id: "database", label: "Database", status: "error", detail: `Could not reach PostgreSQL (${dbErr}).`, fix: "Check PostgreSQL is running and DATABASE_URL is correct, then run npm run deploy." });

  /* ── Migrations / platform tables (blocker when DB answers) ───────── */
  if (dbOk) {
    try {
      const wanted = ["client_configs", "portal_users", "channel_configs", "knowledge_entries", "chatbot_settings", "leads"];
      const tables = await prisma.$queryRaw<{ table_name: string }[]>`
        SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name IN ('client_configs','portal_users','channel_configs','knowledge_entries','chatbot_settings','leads')`;
      const have = new Set(tables.map((r) => r.table_name));
      const missing = wanted.filter((t) => !have.has(t));
      push(missing.length === 0
        ? { id: "migrations", label: "Migrations", status: "ok", detail: "Platform tables are present (clients, portal users, channels, knowledge, settings, leads)." }
        : { id: "migrations", label: "Migrations", status: "error", detail: `Migrations are not fully applied — missing ${missing.join(", ")}.`, fix: "Run npm run deploy (production) or npm run migrate (development)." });
    } catch (e) {
      push({ id: "migrations", label: "Migrations", status: "error", detail: `Could not inspect the database schema (${shortErr(e)}).`, fix: "Run npm run deploy." });
    }
  }

  /* ── Clients by licence commander (information) ───────────────────── */
  if (dbOk) {
    try {
      const rows = await prisma.$queryRaw<{ commander: string; n: bigint }[]>`
        SELECT COALESCE("licenceCommander", 'webcraft-standalone') AS commander, COUNT(*)::bigint AS n
        FROM client_configs WHERE "deletedAt" IS NULL GROUP BY 1`;
      const counts = new Map(rows.map((r) => [r.commander, Number(r.n)]));
      const total = [...counts.values()].reduce((a, b) => a + b, 0);
      const parts = COMMANDERS.map((c) => `${c} ${counts.get(c) ?? 0}`).join(" · ");
      push({ id: "clients", label: "Clients", status: "ok", detail: total === 0
        ? "No clients yet — create one in the Owner Console (admin-only), provision from WebCraft (standalone), or bind from a product project (embedded)."
        : `${total} client(s) by licence commander: ${parts}.` });
    } catch {
      // Pre-migration database: commander column not there yet.
      try {
        const rows = await prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*)::bigint AS n FROM client_configs WHERE "deletedAt" IS NULL`;
        push({ id: "clients", label: "Clients", status: "warn", detail: `${Number(rows[0]?.n ?? 0)} client(s). Licence-commander column not migrated yet — existing clients count as webcraft-standalone.`, fix: "Run npm run deploy to apply the licence-commander migration." });
      } catch (e) {
        push({ id: "clients", label: "Clients", status: "warn", detail: `Could not count clients (${shortErr(e)}).` });
      }
    }
  }

  /* ── Licence enforcement (platform-wide) ──────────────────────────── */
  const licenseMode = (process.env.LICENSE_MODE || "open").toLowerCase();
  push(licenseMode === "enforce"
    ? { id: "license_mode", label: "Licence enforcement", status: "ok", detail: "LICENSE_MODE=enforce — each client's features/cap/status are enforced from its own licence record, whichever commander issued it." }
    : { id: "license_mode", label: "Licence enforcement", status: production ? "warn" : "ok", detail: `LICENSE_MODE=${licenseMode} — features are not licence-gated (local/test behaviour).`, fix: production ? "Set LICENSE_MODE=enforce in production .env." : undefined });

  /* ── WebCraft connection — OPTIONAL ───────────────────────────────── */
  push(process.env.WEBCRAFT_LICENSE_KEY
    ? { id: "webcraft", label: "WebCraft connection (optional)", status: "ok", detail: "Legacy shared WEBCRAFT_LICENSE_KEY is set (deprecated fallback only). Primary auth is per-client: embedded = parent product project licence key, standalone = own chatbot project licence key, admin-only = no key." }
    : { id: "webcraft", label: "WebCraft connection (optional)", status: "ok", detail: "No shared key — correct. Embedded clients authenticate with the parent project licence key, standalone with their own project key (both bound hashed per client), admin-only needs no key. WEBCRAFT_LICENSE_KEY env is only a deprecated legacy fallback." });

  /* ── Owner Console login (blocker) ────────────────────────────────── */
  const cred = developerCredentialInfo();
  push(!developerEnabled() || !cred.usable
    ? { id: "owner_login", label: "Owner Console login", status: "error",
        detail: cred.hashFormat === "invalid"
          ? `DEV_USERNAME="${cred.username}" is set, but DEV_PASSWORD_HASH format is INVALID (mangled — Dokploy/compose $ interpolation eats $salt/$hash, so no password can ever match).`
          : "Not configured — nobody can sign in to the Owner Console to manage clients.",
        fix: "Regenerate with `npm run hash-password` and paste the colon form scrypt:<salt>:<hash> (no $), or escape every $ as $$ in Dokploy/compose, or set DEV_PASSWORD (plain) temporarily. Set DEV_USERNAME + DEV_TOKEN_SECRET too, then redeploy." }
    : { id: "owner_login", label: "Owner Console login", status: cred.type === "plain" || cred.hashFormat === "invalid" ? "warn" : "ok",
        detail: `Username "${cred.username}" configured · credential: ${cred.type === "plain" ? "plain DEV_PASSWORD (temporary — prefer a hash)" : cred.type === "hash+plain" ? "DEV_PASSWORD_HASH + plain fallback" : "DEV_PASSWORD_HASH"}${cred.hashFormat ? ` · hash format ${cred.hashFormat}` : ""}. Sign in with exactly this username.`,
        fix: cred.hashFormat === "invalid" ? "DEV_PASSWORD_HASH is mangled ($ interpolation) — plain DEV_PASSWORD is carrying login. Replace the hash with the colon form from `npm run hash-password`, then redeploy."
          : cred.type === "plain" ? "Prefer DEV_PASSWORD_HASH (npm run hash-password, colon form) over plain DEV_PASSWORD." : undefined });

  /* ── Encryption key (blocker in production) ───────────────────────── */
  const encryptionSet = Boolean(process.env.SETTINGS_ENCRYPTION_KEY || process.env.CHANNEL_ENCRYPTION_KEY);
  push(encryptionSet
    ? { id: "encryption", label: "Encryption key", status: "ok", detail: "SETTINGS_ENCRYPTION_KEY is set — channel/settings secrets are encrypted at rest. Never change it after secrets are stored." }
    : { id: "encryption", label: "Encryption key", status: production ? "error" : "warn", detail: "SETTINGS_ENCRYPTION_KEY is not set — channel/settings secrets cannot be stored.", fix: "Set SETTINGS_ENCRYPTION_KEY in .env (long random value, backed up separately) and keep it stable for the life of stored secrets." });

  /* ── Public URLs pair: backend API vs frontend interface ──────────── */
  // Owner trap: PUBLIC_BASE_URL=https://chatbot.webcraft.com.bd is the
  // FRONTEND. Primary names: BACKEND_PUBLIC_URL (this API) + FRONTEND_URL
  // (interface); PUBLIC_BASE_URL / CHATBOT_FRONTEND_URL are legacy aliases.
  if (config.legacyPublicBaseLooksFrontend) {
    push({ id: "frontend", label: "Frontend / backend URLs", status: "warn",
      detail: `PUBLIC_BASE_URL=${config.legacyPublicBaseUrl} looks like the FRONTEND (chatbot.*), not this backend API${config.frontendFromLegacyPublicBase ? " — treating it as FRONTEND_URL so /admin /portal redirects work, and NOT using it for embed snippets" : ""}.`,
      fix: "Set the clear pair in backend .env: BACKEND_PUBLIC_URL=https://chatbotapi.webcraft.com.bd and FRONTEND_URL=https://chatbot.webcraft.com.bd (then PUBLIC_BASE_URL / CHATBOT_FRONTEND_URL can be removed)." });
  } else {
    push(config.frontendUrl
      ? { id: "frontend", label: "Frontend / backend URLs", status: "ok", detail: `FRONTEND_URL=${config.frontendUrl} (home/Owner Console/Client Portal; /admin /portal redirect there) · BACKEND_PUBLIC_URL=${config.backendPublicUrl || "(from request host)"} (this API, embed snippets).` }
      : { id: "frontend", label: "Frontend / backend URLs", status: "warn", detail: `FRONTEND_URL is not set — the separate frontend still works, but old /admin /portal links on this backend cannot redirect to it. BACKEND_PUBLIC_URL=${config.backendPublicUrl || "(from request host)"} is this API.`, fix: "Set FRONTEND_URL=https://chatbot.webcraft.com.bd and BACKEND_PUBLIC_URL=https://chatbotapi.webcraft.com.bd in backend .env." });
  }

  /* ── Channels summary, per client from DB (information) ───────────── */
  if (dbOk) {
    try {
      const rows = await prisma.$queryRaw<{ channel: string; n: bigint }[]>`
        SELECT channel, COUNT(*)::bigint AS n FROM channel_configs
        WHERE status = 'connected' AND "deletedAt" IS NULL GROUP BY channel`;
      const byChannel = new Map(rows.map((r) => [r.channel, Number(r.n)]));
      const fb = byChannel.get("facebook") ?? 0;
      const wa = byChannel.get("whatsapp") ?? 0;
      push({ id: "channels", label: "Channels (per client)", status: "ok", detail: `Connected in portal/Owner Console: Facebook ${fb} client(s) · WhatsApp ${wa} client(s). Channels are per-client; none connected yet is normal for a fresh platform.` });
    } catch (e) {
      push({ id: "channels", label: "Channels (per client)", status: "warn", detail: `Could not summarise channels (${shortErr(e)}).` });
    }
  }

  /* ── AI summary, per client/settings (information, no secrets) ────── */
  if (dbOk) {
    try {
      const rows = await prisma.$queryRaw<{ n: bigint }[]>`
        SELECT COUNT(DISTINCT "clientKey")::bigint AS n FROM chatbot_settings
        WHERE key IN ('chatbot_ai_api_key','ai_api_key') AND value <> ''`;
      const clientsWithAi = Number(rows[0]?.n ?? 0);
      const envAi = Boolean(process.env.AI_API_KEY);
      push({ id: "ai", label: "AI (per client)", status: "ok", detail: `AI key configured for ${clientsWithAi} client(s) in settings${envAi ? ", plus a platform .env fallback key" : ""}. Clients without an AI key still get built-in replies; keys are managed per client in Settings/portal, never shown here.` });
    } catch (e) {
      push({ id: "ai", label: "AI (per client)", status: "warn", detail: `Could not summarise AI configuration (${shortErr(e)}).` });
    }
  }

  /* ── Server service key (optional) ────────────────────────────────── */
  push(config.adminKey
    ? { id: "service_key", label: "Server service key (optional)", status: "ok", detail: "CHATBOT_ADMIN_KEY is set — server-to-server admin calls are available (no human key login)." }
    : { id: "service_key", label: "Server service key (optional)", status: "ok", detail: "CHATBOT_ADMIN_KEY is not set — service-key admin calls stay refused (fail closed); Owner Console and portal logins are unaffected." });

  return checks;
}

export const SetupService = {
  /** Real AI round-trip for the configured default client (diagnostic only). Never throws. */
  async testAi(): Promise<AiTestResult & { success: boolean }> {
    try { return { success: true, ...(await testAiConnection()) }; }
    catch (e) { return { success: true, ok: false, provider: "", model: "", latencyMs: 0, error: errMsg(e) }; }
  },
  /** Live platform diagnostics. Never throws. */
  async getStatus(): Promise<SetupStatus> {
    let checks: SetupCheck[];
    try { checks = await buildChecks(); }
    catch (e) {
      checks = [{ id: "setup", label: "Diagnostics", status: "error", detail: `The diagnostics check itself failed (${errMsg(e)}).`, fix: "Check the server console for details." }];
    }
    return {
      success: true,
      overall: checks.some((c) => c.status === "error") ? "action_needed" : "ready",
      checks,
      links: { admin: config.frontendUrl ? `${config.frontendUrl}/owner` : "/health", health: "/health" },
    };
  },
};

const SYMBOL: Record<SetupCheckStatus, string> = { ok: "✓", warn: "!", error: "✗" };

/** Startup console block — same checks, plain text. */
export const formatSetupReport = (status: SetupStatus, port: number): string => {
  const lines = ["── Chatbot platform ───────────────────────────"];
  for (const c of status.checks) {
    lines.push(`  ${SYMBOL[c.status]} ${c.label}: ${c.detail}`);
    if (c.fix && c.status !== "ok") lines.push(`      → Fix: ${c.fix}`);
  }
  lines.push(status.overall === "ready"
    ? "  Overall: READY — platform can serve clients (warnings, if any, are optional)."
    : "  Overall: ACTION NEEDED — fix the ✗ blocker(s) above.");
  lines.push(config.frontendUrl
    ? `  Frontend: ${config.frontendUrl}   Owner Console: ${config.frontendUrl}/owner   Health: /health (port ${port})`
    : `  Health: /health (port ${port})   Frontend: separate chatbotFrontend service (set FRONTEND_URL=https://chatbot.webcraft.com.bd to link it here)`);
  lines.push("───────────────────────────────────────────────");
  return lines.join("\n");
};
