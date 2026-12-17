/**
 * V6 (C-01/C-03) — ChannelConfig persistence (Worker A's Prisma model):
 *   ChannelConfig { id, clientKey, channel, externalId, tokenEncrypted,
 *                   config Json, status, createdAt, updatedAt,
 *                   @@unique([channel, externalId]) }
 * channel = "facebook" (externalId = Page id) | "whatsapp"
 * (externalId = phone_number_id). One external id maps to exactly one
 * client — that unique key IS the webhook routing table.
 *
 * Accessed via (prisma as any) so this module compiles before Worker A's
 * schema lands. Tokens are encrypted on write (crypto.ts) and only ever
 * leave this module decrypted inside server-side Graph calls; publicView()
 * never includes the token, only whether one is set.
 */
import { prisma } from "../../../shared/prisma";
import { AppError } from "../../../shared/AppError";
import { encryptSecret, tryDecryptSecret } from "./crypto";

export type ChannelKind = "facebook" | "whatsapp";
export interface ChannelRow {
  id: string; clientKey: string; channel: string; externalId: string;
  tokenEncrypted: string | null; config: any; status: string;
  createdAt: Date; updatedAt: Date;
}

const table = (): any => {
  const t = (prisma as any).channelConfig;
  if (!t) throw new AppError(503, "Channel storage is not available yet (ChannelConfig table missing). Run the latest migration.");
  return t;
};

export const normaliseChannel = (v: unknown): ChannelKind | null => {
  const s = String(v || "").trim().toLowerCase();
  if (s === "facebook" || s === "messenger" || s === "fb") return "facebook";
  if (s === "whatsapp" || s === "wa") return "whatsapp";
  return null;
};

export async function upsertChannel(input: {
  clientKey: string; channel: ChannelKind; externalId: string;
  token?: string; config?: Record<string, unknown>; status?: string;
}): Promise<ChannelRow> {
  const existing: ChannelRow | null = await table()
    .findUnique({ where: { channel_externalId: { channel: input.channel, externalId: input.externalId } } })
    .catch(() => null);
  if (existing && existing.clientKey !== input.clientKey) {
    throw new AppError(409, `This ${input.channel} id is already connected to another client. Disconnect it there first.`);
  }
  const data: Record<string, unknown> = {
    clientKey: input.clientKey,
    status: input.status || existing?.status || "CONNECTED",
    config: { ...((existing?.config as object) || {}), ...(input.config || {}) },
  };
  if (input.token) data.tokenEncrypted = encryptSecret(input.token);
  return table().upsert({
    where: { channel_externalId: { channel: input.channel, externalId: input.externalId } },
    create: { channel: input.channel, externalId: input.externalId, tokenEncrypted: null, ...data },
    update: data,
  });
}

export async function findChannelByExternal(channel: ChannelKind, externalId: string): Promise<ChannelRow | null> {
  return table().findUnique({ where: { channel_externalId: { channel, externalId: String(externalId) } } }).catch(() => null);
}

export async function listChannelsForClient(clientKey: string, channel?: ChannelKind): Promise<ChannelRow[]> {
  return table().findMany({ where: { clientKey, ...(channel ? { channel } : {}) }, orderBy: { createdAt: "asc" } });
}

export async function updateChannelConfig(row: ChannelRow, patch: Record<string, unknown>): Promise<void> {
  await table().update({
    where: { id: row.id },
    data: { config: { ...((row.config as object) || {}), ...patch } },
  }).catch(() => undefined);
}

export const channelToken = (row: ChannelRow | null | undefined): string | null =>
  tryDecryptSecret(row?.tokenEncrypted);

/** API-safe view: never the token (encrypted or plain), only hasToken. */
export function publicChannelView(row: ChannelRow): Record<string, unknown> {
  const cfg = (row.config && typeof row.config === "object" ? row.config : {}) as Record<string, unknown>;
  const { windows: _windows, ...safeConfig } = cfg as any;
  return {
    id: row.id, clientKey: row.clientKey, channel: row.channel, externalId: row.externalId,
    status: row.status, hasToken: !!row.tokenEncrypted,
    tokenDecryptable: row.tokenEncrypted ? !!tryDecryptSecret(row.tokenEncrypted) : false,
    config: safeConfig, createdAt: row.createdAt, updatedAt: row.updatedAt,
  };
}
