/**
 * V5.4 — per-client setting overrides.
 *
 * Settings resolve in one global chain (shop dashboard > DB overrides > .env). A developer who hosts several shops on
 * one chatbot needs the WIDGET-FACING and behaviour parameters (title, greeting, colour, language, support contacts,
 * menu, lead capture, gift fees, extra AI instructions…) to differ per client without touching the others. They are
 * stored in `client_configs.config.settings` (a JSON column that already exists — NO migration) and laid over the
 * resolved settings for that client only. Secrets (AI keys, web-search key…) and `chatbot_backend_url` are never
 * overridable per client: they stay global.
 */
import { prisma } from "../../../shared/prisma";
import { SETTING_KEYS, SettingKeyDef } from "./settings.keys";

export const CLIENT_SCOPED_KEYS: SettingKeyDef[] = SETTING_KEYS.filter((k) => !k.secret && k.key !== "chatbot_backend_url");
const byKey = new Map(SETTING_KEYS.map((d) => [d.key, d]));
const TTL_MS = 30_000;
const cache = new Map<string, { at: number; v: Record<string, unknown> }>();
export const invalidateClientOverrides = (clientKey?: string) => { if (clientKey) cache.delete(clientKey); else cache.clear(); };

export const coerceSetting = (kind: SettingKeyDef["kind"], v: unknown, key?: string): string | boolean => {
  if (kind === "boolean") return v === true || String(v).toLowerCase() === "true";
  // Preset-lines JSON (12 lines x BN/EN label+query) needs more room.
  const cap = key === "chatbot_preset_lines" ? 20000 : 4000;
  return String(typeof v === "object" && v !== null ? JSON.stringify(v) : v ?? "").slice(0, cap);
};
/** Keep only keys a client may override, with values coerced to their declared kind. */
export const sanitiseClientOverrides = (raw: unknown): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const def = byKey.get(k);
    if (!def || def.secret || k === "chatbot_backend_url" || v === null || v === undefined || v === "") continue;
    out[k] = coerceSetting(def.kind, v, k);
  }
  return out;
};
export async function getClientOverrides(clientKey?: string): Promise<Record<string, unknown>> {
  if (!clientKey) return {};
  const hit = cache.get(clientKey);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.v;
  let v: Record<string, unknown> = {};
  try {
    const row = await prisma.clientConfig.findUnique({ where: { clientKey }, select: { config: true } });
    v = sanitiseClientOverrides(((row?.config ?? {}) as Record<string, unknown>).settings);
  } catch { /* DB not migrated / unreachable: no overrides */ }
  cache.set(clientKey, { at: Date.now(), v });
  return v;
}
/** Lay the overrides over a resolved-settings object (by each key's `field` name). */
export function overlayResolved<T extends Record<string, any>>(resolved: T, overrides: Record<string, unknown>): T {
  const out: Record<string, any> = { ...resolved };
  for (const [k, v] of Object.entries(overrides)) { const def = byKey.get(k); if (def && !def.secret) out[def.field] = v; }
  return out as T;
}
