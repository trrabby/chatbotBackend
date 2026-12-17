/**
 * Preset-lines service: load/save per client through the settings
 * registry, so the settings-master rule, audit, cache invalidation and
 * the per-client overlay all behave exactly like every other setting.
 */
import { prisma } from "../../../shared/prisma";
import { ClassifiedError } from "../../../shared/errors";
import { audit } from "../Platform/platform.audit";
import {
  getSettingsRegistry, updateSettingsRegistry, type RegistryActor,
} from "../Settings/settings.registry";
import { SettingsService } from "../Settings/settings.service";
import {
  PRESET_ACTIONS, PRESET_ICONS, PRESET_LINES_KEY, PRESET_LINES_MAX,
  defaultPresetLines, normaliseBusinessType, resolvePresetLines,
  validatePresetLines, type PresetLine,
} from "./preset-lines";

const db = prisma as any;

export interface PresetLinesView {
  clientKey: string;
  businessType: string;
  /** client = saved for this client, platform = platform default row,
   *  default = seeded businessType defaults (nothing saved yet). */
  source: "client" | "platform" | "default";
  isSet: boolean;
  presetLines: PresetLine[];
  defaults: PresetLine[];
  max: number;
  icons: readonly string[];
  actions: string[];
  editable: boolean;
  lockedReason?: string;
}

async function clientBusinessType(clientKey: string): Promise<string | null> {
  const row: any = await db.clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  if (!row) throw new ClassifiedError(404, "Client not found.", "CLIENT_NOT_FOUND");
  return row.businessType || row.config?.businessType || null;
}

export async function getPresetLines(clientKey: string, actor: RegistryActor): Promise<PresetLinesView> {
  const businessType = await clientBusinessType(clientKey);
  const reg: any = await getSettingsRegistry("client", clientKey, actor);
  const entry = reg.entries.find((e: any) => e.key === PRESET_LINES_KEY);
  const resolved = await SettingsService.getResolved(clientKey).catch(() => null);
  const r = resolvePresetLines({
    stored: resolved?.presetLines, storedSource: entry?.source, businessType,
  });
  return {
    clientKey, businessType: r.businessType,
    source: entry?.isSet ? (entry.source === "platform" ? "platform" : "client") : "default",
    isSet: !!entry?.isSet,
    presetLines: (entry?.value as PresetLine[]) || r.presetLines,
    defaults: defaultPresetLines(businessType),
    max: PRESET_LINES_MAX, icons: PRESET_ICONS, actions: PRESET_ACTIONS,
    editable: entry?.editable !== false,
    ...(entry?.lockedReason ? { lockedReason: entry.lockedReason } : {}),
  };
}

async function savePresetLines(
  clientKey: string, lines: PresetLine[], actor: RegistryActor, action: string,
): Promise<PresetLinesView> {
  const clean = validatePresetLines(lines);
  await updateSettingsRegistry("client", clientKey, { [PRESET_LINES_KEY]: clean }, actor);
  void audit({
    clientKey, actorType: actor.actorType as any, actorId: actor.actorId || null,
    action, metadata: { count: clean.length, ids: clean.map((l) => l.id) }, ip: actor.ip || null,
  });
  return getPresetLines(clientKey, actor);
}

export async function replacePresetLines(clientKey: string, input: unknown, actor: RegistryActor) {
  await clientBusinessType(clientKey);
  return savePresetLines(clientKey, validatePresetLines(input), actor, "preset-lines.replace");
}
export async function addPresetLine(clientKey: string, input: unknown, actor: RegistryActor) {
  const view = await getPresetLines(clientKey, actor);
  const [added] = validatePresetLines([input]);
  if (view.presetLines.some((l) => l.id === added.id))
    throw new ClassifiedError(400, `A preset line with id "${added.id}" already exists — edit it or choose another id.`, "PRESET_LINE_DUPLICATE_ID");
  const hasOrder = !!(input && typeof input === "object" && (input as any).order !== undefined);
  const next = [...view.presetLines, { ...added, order: hasOrder ? added.order : (view.presetLines.length + 1) * 10 }];
  return savePresetLines(clientKey, next, actor, "preset-lines.add");
}
export async function updatePresetLine(clientKey: string, presetId: string, patch: any, actor: RegistryActor) {
  const view = await getPresetLines(clientKey, actor);
  const idx = view.presetLines.findIndex((l) => l.id === presetId);
  if (idx < 0) throw new ClassifiedError(404, `Preset line "${presetId}" not found for this client.`, "PRESET_LINE_NOT_FOUND");
  const merged = { ...view.presetLines[idx], ...(patch && typeof patch === "object" ? patch : {}), id: presetId };
  const next = [...view.presetLines]; next[idx] = merged as PresetLine;
  return savePresetLines(clientKey, next, actor, "preset-lines.update");
}
export async function deletePresetLine(clientKey: string, presetId: string, actor: RegistryActor) {
  const view = await getPresetLines(clientKey, actor);
  if (!view.presetLines.some((l) => l.id === presetId))
    throw new ClassifiedError(404, `Preset line "${presetId}" not found for this client.`, "PRESET_LINE_NOT_FOUND");
  return savePresetLines(clientKey, view.presetLines.filter((l) => l.id !== presetId), actor, "preset-lines.delete");
}
/** Reorder by full id list (missing ids keep their relative order after). */
export async function reorderPresetLines(clientKey: string, ids: unknown, actor: RegistryActor) {
  if (!Array.isArray(ids) || !ids.every((x) => typeof x === "string"))
    throw new ClassifiedError(400, "ids must be an array of preset line ids in the new order.", "PRESET_LINES_INVALID");
  const view = await getPresetLines(clientKey, actor);
  const byId = new Map(view.presetLines.map((l) => [l.id, l]));
  const unknown = ids.filter((id) => !byId.has(id));
  if (unknown.length)
    throw new ClassifiedError(404, `Preset line(s) not found for this client: ${unknown.join(", ")}.`, "PRESET_LINE_NOT_FOUND");
  const ordered = [...ids.map((id) => byId.get(id)!),
    ...view.presetLines.filter((l) => !ids.includes(l.id))];
  return savePresetLines(clientKey,
    ordered.map((l, i) => ({ ...l, order: (i + 1) * 10 })), actor, "preset-lines.reorder");
}
/** Reset to the seeded defaults for a business type (default: the client's). */
export async function resetPresetLines(clientKey: string, businessType: unknown, actor: RegistryActor) {
  const bt = businessType ? normaliseBusinessType(businessType) : await clientBusinessType(clientKey);
  return savePresetLines(clientKey, defaultPresetLines(bt), actor, "preset-lines.reset");
}
