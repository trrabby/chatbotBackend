import { prisma } from "../../../shared/prisma";
import { AdminService } from "../Admin/admin.service";
import { LeadsService } from "../Leads/leads.service";
import { pendingReturnsMemory } from "../Returns/returns.service";
import { StockAlertsService } from "../StockAlerts/stockalerts.service";
import { ExportDataset } from "./exports";

export interface ExportFilters { from?: Date; to?: Date; channel?: string; status?: string }
export interface ExportResult { columns: string[]; rows: Record<string, unknown>[] }

const MAX_ROWS = 5000;
const toTime = (v: unknown): number | null => {
  if (v instanceof Date) return v.getTime();
  if (typeof v === "string" || typeof v === "number") { const t = new Date(v).getTime(); return Number.isNaN(t) ? null : t; }
  return null;
};
const inRange = (v: unknown, filters: ExportFilters): boolean => {
  if (!filters.from && !filters.to) return true;
  const t = toTime(v);
  if (t === null) return true;
  if (filters.from && t < filters.from.getTime()) return false;
  if (filters.to && t > filters.to.getTime()) return false;
  return true;
};
const finish = (rows: Record<string, unknown>[]): ExportResult => {
  const capped = rows.slice(0, MAX_ROWS);
  const columns: string[] = [];
  for (const row of capped) for (const key of Object.keys(row)) if (!columns.includes(key)) columns.push(key);
  return { columns, rows: capped };
};
const asRecord = (v: unknown): Record<string, unknown> => ({ ...(v as Record<string, unknown>) });

async function returnsRows(clientKey: string, filters: ExportFilters): Promise<Record<string, unknown>[]> {
  try {
    const where: Record<string, unknown> = { clientKey };
    if (filters.status) where.status = filters.status;
    const rows = await (prisma as any).pendingReturnRequest.findMany({ where, orderBy: { createdAt: "desc" }, take: MAX_ROWS });
    if (rows.length) {
      return rows.map((r: any) => {
        const rec = asRecord(r);
        // V4 exchange fields (kind / replacement) may not be in the generated
        // client yet — surface them when the row carries them.
        const anyRow = r as any;
        if (anyRow.kind !== undefined) rec.kind = anyRow.kind;
        if (anyRow.replacementItem !== undefined) rec.replacementItem = anyRow.replacementItem;
        if (anyRow.replacementVariant !== undefined) rec.replacementVariant = anyRow.replacementVariant;
        if (anyRow.replacement !== undefined) rec.replacement = anyRow.replacement;
        return rec;
      }).filter((r: Record<string, unknown>) => inRange(r.createdAt, filters));
    }
  } catch { /* fall through to memory */ }
  return pendingReturnsMemory
    .filter(r => r.clientKey === clientKey)
    .map(r => asRecord(r))
    .filter(r => inRange(r.createdAt, filters));
}

export const ExportsService = {
  async getDataset(clientKey: string, dataset: ExportDataset, filters: ExportFilters = {}): Promise<ExportResult> {
    switch (dataset) {
      case "leads": {
        const leads = await LeadsService.listLeads(clientKey, { channel: filters.channel, status: filters.status });
        // listLeads caps at 200 per its admin contract; exports re-read the
        // full filtered set date-wise from what the service returns.
        return finish(leads.map(l => asRecord(l)).filter(r => inRange(r.createdAt, filters)));
      }
      case "conversations": {
        try {
          const sessions = await prisma.chatSession.findMany({
            where: { clientKey }, include: { messages: true }, orderBy: { createdAt: "desc" }, take: 1000,
          });
          const rows: Record<string, unknown>[] = [];
          for (const s of sessions as any[]) {
            const channel = s.channel ?? "web";
            if (filters.channel && channel !== filters.channel) continue;
            for (const m of (s.messages || []) as any[]) {
              const row: Record<string, unknown> = {
                sessionId: s.id, channel, role: m.role, content: m.content,
                intent: m.intent ?? null, createdAt: m.createdAt,
              };
              if (inRange(row.createdAt, filters)) rows.push(row);
            }
          }
          rows.sort((a, b) => (toTime(a.createdAt) || 0) - (toTime(b.createdAt) || 0));
          return finish(rows);
        } catch { return finish([]); /* no memory source exists for conversations */ }
      }
      case "unanswered": {
        try {
          const where: Record<string, unknown> = { clientKey };
          if (filters.status === "resolved") where.resolved = true;
          else if (filters.status === "open") where.resolved = false;
          const rows = await prisma.unansweredQuestion.findMany({ where: where as any, orderBy: { createdAt: "desc" }, take: MAX_ROWS });
          return finish(rows.map(r => asRecord(r)).filter(r => inRange(r.createdAt, filters)));
        } catch { return finish([]); }
      }
      case "stock-alerts": {
        const subs = await StockAlertsService.list(clientKey);
        return finish(subs.map(s => asRecord(s)).filter(r => inRange(r.createdAt, filters)));
      }
      case "returns": {
        return finish(await returnsRows(clientKey, filters));
      }
      case "analytics": {
        const analytics = await AdminService.getAnalytics(clientKey);
        const [leads, stockAlerts, pendingReturns] = await Promise.all([
          LeadsService.listLeads(clientKey, {}),
          StockAlertsService.list(clientKey),
          returnsRows(clientKey, {}),
        ]);
        const row: Record<string, unknown> = {
          ...asRecord(analytics),
          leads: leads.length, stockAlerts: stockAlerts.length, pendingReturns: pendingReturns.length,
        };
        return finish([row]);
      }
      default:
        return finish([]);
    }
  },
};
