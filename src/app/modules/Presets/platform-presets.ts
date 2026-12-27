/**
 * Platform preset defaults per business type — DB side.
 * Rows live in chatbot_settings: scope "platform", key
 * chatbot_preset_lines__<type> (no migration). The legacy single global
 * row (scope "platform", or the pre-V6 "default" scope) is read here too
 * so resolvePresetLinesForType can classify it to its own type instead
 * of leaking one type's recommended set onto every widget.
 */
import { prisma } from "../../../shared/prisma";
import {
  PRESET_LINES_KEY, platformPresetKey, resolvePresetLinesForType,
  type PresetBusinessType, type ResolvedPresetLines,
} from "./preset-lines";

const db = prisma as any;

export interface PresetRows {
  /** This client's own chatbot_preset_lines row value, if saved. */
  clientRow?: string;
  /** Platform row saved for the given business type, if any. */
  platformTypeRow?: string;
  /** Legacy global row (platform scope, else "default" scope). */
  legacyRow?: string;
  /** Every per-type platform row, keyed by business type. */
  platformByType: Partial<Record<PresetBusinessType, string>>;
}

export async function loadPresetRows(
  clientKey?: string, businessType?: PresetBusinessType,
): Promise<PresetRows> {
  const scopes = [...new Set(["platform", "default", ...(clientKey ? [clientKey] : [])])];
  const rows: any[] = await db.chatbotSetting.findMany({
    where: { clientKey: { in: scopes } },
  }).catch(() => []);
  const get = (scope: string, key: string) =>
    rows.find((r) => r.clientKey === scope && r.key === key)?.value as string | undefined;
  const platformByType: PresetRows["platformByType"] = {};
  for (const r of rows) {
    if (r.clientKey !== "platform") continue;
    const m = String(r.key).match(/^chatbot_preset_lines__(.+)$/);
    if (m) platformByType[m[1] as PresetBusinessType] = r.value;
  }
  return {
    clientRow: clientKey ? get(clientKey, PRESET_LINES_KEY) : undefined,
    platformTypeRow: businessType ? platformByType[businessType] : undefined,
    legacyRow: get("platform", PRESET_LINES_KEY) ?? get("default", PRESET_LINES_KEY),
    platformByType,
  };
}

/** The client's OWN saved preset value — config overlay first (it is laid
 *  over everything in getResolved), then a site-master shop value, then
 *  the client row, then .env. Platform/default rows are NOT own values:
 *  they enter resolution only through resolvePresetLinesForType. */
export function clientOwnPresetStored(opts: {
  configSettings?: Record<string, unknown> | null;
  resolvedPresetLines?: unknown;
  resolvedSource?: string;
  clientRow?: string;
}): { value: unknown; explicit: boolean } {
  const overlay = opts.configSettings?.[PRESET_LINES_KEY];
  if (overlay !== undefined && overlay !== null && String(overlay).trim() !== "")
    return { value: overlay, explicit: true };
  if ((opts.resolvedSource === "shop" || opts.resolvedSource === "env")
    && opts.resolvedPresetLines !== undefined
    && String(opts.resolvedPresetLines).trim() !== "")
    return { value: opts.resolvedPresetLines, explicit: false };
  return { value: opts.clientRow, explicit: opts.clientRow !== undefined };
}

/** Effective preset lines for one client + business type, all layers. */
export async function resolveClientPresetLines(opts: {
  clientKey?: string;
  businessType: PresetBusinessType;
  configSettings?: Record<string, unknown> | null;
  resolvedPresetLines?: unknown;
  resolvedSource?: string;
}): Promise<ResolvedPresetLines & { rows: PresetRows }> {
  const rows = await loadPresetRows(opts.clientKey, opts.businessType);
  const own = clientOwnPresetStored({ ...opts, clientRow: rows.clientRow });
  const resolved = resolvePresetLinesForType({
    clientStored: own.value, clientStoredExplicit: own.explicit,
    platformTypeStored: rows.platformTypeRow,
    legacyPlatformStored: rows.legacyRow,
    businessType: opts.businessType,
  });
  return { ...resolved, rows };
}
