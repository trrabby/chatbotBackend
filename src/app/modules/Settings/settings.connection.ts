/**
 * Settings connection status — who is the settings MASTER for a client?
 *
 * Owner rule (16 Dec 2026): a client who took a WebCraft site has their
 * chatbot settings stored in that site's SiteSettings (Settings → Chatbot).
 * Editing chatbot-side overrides for such a client while NOT logged in to
 * the site is silently ineffective (site value wins), so those fields stay
 * DISABLED until a verified site ADMIN/SUPER_ADMIN login is present; saves
 * then write through to the site. A standalone client (no WebCraft site)
 * has the chatbot portal/admin as master and settings work normally.
 *
 * Classification rule (first match wins):
 *   1. Operator override: ClientConfig.config.settingsMaster =
 *      "site" | "standalone" (set at provisioning / by the operator).
 *   2. Connector type "webcraft-app" (ClientConfig.connector or
 *      config.connector) → site client.
 *   3. shopApiBaseUrl set on the client → site client (a site API with the
 *      SiteSettings contract is configured for this client).
 *   4. Legacy env shop: no client row, this deployment's own client, and
 *      SHOP_API_BASE_URL explicitly set in .env → site client.
 *   5. Otherwise standalone. NOTE: webcraftProjectId / licence managed by
 *      WebCraft alone does NOT make a site client — a standalone chatbot
 *      sale provisioned by WebCraft has no site, and its portal settings
 *      are the master.
 */
import { config } from "../../../config";
import { settingsServiceConfig } from "../../../config/settings.config";
import { prisma } from "../../../shared/prisma";
import { settingsClientKey, DEFAULT_SETTINGS_CLIENT, verifyShopUser, isShopAdmin, type ShopUser } from "./settings.service";

export type SettingsMaster = "site" | "standalone";
export interface SettingsConnection {
  clientKey: string;
  master: SettingsMaster;
  /** Why classified this way (operator-readable). */
  masterReason: string;
  /** Site API base when master=site (null for standalone). */
  siteBaseUrl: string | null;
  /** Probe result; null = not probed / standalone. */
  siteReachable: boolean | null;
  /** Verified site login state for THIS request. */
  siteLogin: { loggedIn: boolean; isAdmin: boolean; user: { name: string; email: string; role: string } | null };
  /** May settings be edited in this request? */
  editable: boolean;
  /** Where a save lands: site SiteSettings, chatbot overrides, or nowhere. */
  saveTarget: "site" | "chatbot" | "disabled";
  /** One-line status for the UI connection line. */
  line: string;
  /** How to enable editing when disabled. */
  howToEnable: string | null;
}

const cfgOf = (row: any): Record<string, any> =>
  row?.config && typeof row.config === "object" && !Array.isArray(row.config) ? row.config : {};
const connectorOf = (row: any): Record<string, any> | null => {
  const c = row?.connector ?? cfgOf(row).connector;
  return c && typeof c === "object" && !Array.isArray(c) ? c : null;
};
const cleanBase = (v: unknown): string => String(v || "").trim().replace(/\/+$/, "");

/** Pure classification (unit-testable). */
export function classifySettingsClient(
  row: any | null,
  clientKey: string,
  env: { shopApiBaseUrl?: string; deploymentClientKey?: string } = {
    shopApiBaseUrl: process.env.SHOP_API_BASE_URL,
    deploymentClientKey: config.clientKey,
  },
): { master: SettingsMaster; reason: string; siteBaseUrl: string | null } {
  const cfg = cfgOf(row);
  const override = String(cfg.settingsMaster || "").toLowerCase();
  const connector = connectorOf(row);
  const siteBase =
    cleanBase(row?.shopApiBaseUrl) ||
    (connector?.type === "webcraft-app" ? cleanBase(connector.baseUrl) : "") ||
    cleanBase(env.shopApiBaseUrl) ||
    null;
  if (override === "site")
    return { master: "site", reason: "Operator set settingsMaster=site for this client.", siteBaseUrl: siteBase };
  if (override === "standalone")
    return { master: "standalone", reason: "Operator set settingsMaster=standalone for this client.", siteBaseUrl: null };
  if (connector?.type === "webcraft-app")
    return { master: "site", reason: "Connector type is webcraft-app — settings live in the site's Settings → Chatbot.", siteBaseUrl: siteBase };
  if (cleanBase(row?.shopApiBaseUrl))
    return { master: "site", reason: "A site API (shopApiBaseUrl) is configured — settings live in the site's Settings → Chatbot.", siteBaseUrl: siteBase };
  const scope = settingsClientKey(clientKey);
  const isDeploymentClient = scope === DEFAULT_SETTINGS_CLIENT || (!!env.deploymentClientKey && scope === env.deploymentClientKey);
  if (!row && isDeploymentClient && cleanBase(env.shopApiBaseUrl))
    return { master: "site", reason: "Legacy env shop (SHOP_API_BASE_URL set) — settings live in the site's Settings → Chatbot.", siteBaseUrl: siteBase };
  return { master: "standalone", reason: "No WebCraft site connected — chatbot portal/admin settings are the master.", siteBaseUrl: null };
}

async function probeSite(baseUrl: string): Promise<boolean> {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 2500);
    const r = await fetch(`${baseUrl}${settingsServiceConfig.paths.publicSettings}`, { signal: ctl.signal });
    clearTimeout(t);
    return r.ok;
  } catch { return false; }
}

export async function loadClientRow(clientKey: string): Promise<any | null> {
  try { return await (prisma as any).clientConfig.findUnique({ where: { clientKey } }); }
  catch { return null; }
}

/**
 * Full connection status for one client + this request's site login.
 * `shopJwt` (x-shop-jwt) is verified against the site's /auth/me; only
 * ADMIN/SUPER_ADMIN counts as logged-in for settings.
 */
export async function getSettingsConnection(
  clientKeyInput?: string,
  opts: { shopJwt?: string; probe?: boolean } = {},
): Promise<SettingsConnection> {
  const clientKey = settingsClientKey(clientKeyInput);
  const row = clientKey === DEFAULT_SETTINGS_CLIENT ? null : await loadClientRow(clientKey);
  const { master, reason, siteBaseUrl } = classifySettingsClient(row, clientKey);

  let user: ShopUser | null = null;
  if (opts.shopJwt) user = await verifyShopUser(opts.shopJwt, siteBaseUrl || undefined).catch(() => null);
  const isAdmin = isShopAdmin(user);
  const siteLogin = {
    loggedIn: !!user,
    isAdmin,
    user: user ? { name: user.name, email: user.email, role: user.role } : null,
  };

  if (master === "standalone") {
    return {
      clientKey, master, masterReason: reason, siteBaseUrl: null, siteReachable: null, siteLogin,
      editable: true, saveTarget: "chatbot",
      line: "Standalone — settings here are the master.",
      howToEnable: null,
    };
  }

  const siteReachable = opts.probe === false || !siteBaseUrl ? null : await probeSite(siteBaseUrl);
  const reach = siteReachable === null ? "" : siteReachable ? " Site reachable." : " Site NOT reachable right now.";
  if (isAdmin) {
    return {
      clientKey, master, masterReason: reason, siteBaseUrl, siteReachable, siteLogin,
      editable: true, saveTarget: "site",
      line: `Logged in to site as ${user!.role} (${user!.email}) — saves go to site Settings → Chatbot.${reach}`,
      howToEnable: null,
    };
  }
  return {
    clientKey, master, masterReason: reason, siteBaseUrl, siteReachable, siteLogin,
    editable: false, saveTarget: "disabled",
    line: `Not logged in to site${user ? ` as admin (role: ${user.role})` : ""} — read-only here; site Settings → Chatbot is the master.${reach}`,
    howToEnable:
      "Log in to the site as ADMIN/SUPER_ADMIN and edit Settings → Chatbot there. Changes reach the chatbot within about a minute.",
  };
}

/** Source label for one resolved setting (UI badge). */
export const sourceLabelOf = (source: string): string =>
  source === "shop" ? "From site settings" : source === "db" ? "Chatbot override" : "Default";
