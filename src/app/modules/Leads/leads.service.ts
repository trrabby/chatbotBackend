import { prisma } from "../../../shared/prisma";
import { mergeLeadFields, normalisePhone } from "./leads";
import { notifyLeadEmail } from "../Email/email.service";
import { notifyLeadPush } from "../Push/push.sender";
/**
 * V4 leads — permanent, per-shop (clientKey) records of customers who
 * chose to share their details after a value-first offer.
 *
 * Dedupe rule: one lead per person per shop — matched by normalised phone
 * first, then by lowercase email. Merging keeps the richest record.
 * Persistence follows the house pattern: Prisma first, in-memory fallback
 * so the feature degrades gracefully before migrations run.
 */
export interface Lead {
  id: string; clientKey: string; name: string; phone: string; email: string;
  address?: string; channel: "web" | "messenger" | "whatsapp"; source?: string; productInterest?: string;
  optIn: boolean; status: string; linkedOrderRef?: string; createdAt: Date; updatedAt: Date;
}
export interface LeadInput {
  name?: string; phone?: string; email?: string; address?: string;
  channel: "web" | "messenger" | "whatsapp"; source?: string; productInterest?: string;
  optIn?: boolean; status?: string; linkedOrderRef?: string;
}
export const leadsMemory: Lead[] = [];
let seq = 0;
const samePerson = (a: { phone?: string; email?: string }, b: { phone?: string; email?: string }): boolean => {
  const pa = normalisePhone(a.phone); const pb = normalisePhone(b.phone);
  if (pa && pb) return pa === pb;
  const ea = String(a.email || "").toLowerCase(); const eb = String(b.email || "").toLowerCase();
  if (ea && eb) return ea === eb;
  return false;
};
const toLead = (r: any): Lead => ({
  id: String(r.id), clientKey: String(r.clientKey), name: String(r.name || ""), phone: String(r.phone || ""), email: String(r.email || ""),
  address: r.address || undefined, channel: r.channel === "messenger" ? "messenger" : r.channel === "whatsapp" ? "whatsapp" : "web", source: r.source || undefined,
  productInterest: r.productInterest || undefined, optIn: r.optIn !== false, status: String(r.status || "NEW"),
  linkedOrderRef: r.linkedOrderRef || undefined, createdAt: new Date(r.createdAt), updatedAt: new Date(r.updatedAt || r.createdAt),
});
/* ── pending value-first asks (per chat session) ─────────────────────── */
export interface PendingLeadAsk { productInterest?: string; channel: "web" | "messenger"; source?: string }
const leadAsks = new Map<string, PendingLeadAsk>();

export const LeadsService = {
  setPendingLeadAsk(key: string, ask: PendingLeadAsk): void { leadAsks.set(key, ask); },
  getPendingLeadAsk(key: string): PendingLeadAsk | undefined { return leadAsks.get(key); },
  clearPendingLeadAsk(key: string): void { leadAsks.delete(key); },

  async upsertLead(clientKey: string, input: LeadInput): Promise<Lead | null> {
    if (!input.phone && !input.email) return null;
    const base: Omit<Lead, "id" | "createdAt" | "updatedAt"> = {
      clientKey, name: input.name || "", phone: input.phone || "", email: (input.email || "").toLowerCase(),
      address: input.address, channel: input.channel, source: input.source, productInterest: input.productInterest,
      optIn: input.optIn !== false, status: input.status || "NEW", linkedOrderRef: input.linkedOrderRef,
    };
    // Memory first (the fallback record + the dedupe source when DB is down).
    const memIdx = leadsMemory.findIndex(l => l.clientKey === clientKey && samePerson(l, base));
    let mem: Lead;
    if (memIdx >= 0) { mem = mergeLeadFields(leadsMemory[memIdx], { ...base, updatedAt: new Date() }); leadsMemory[memIdx] = mem; }
    else { mem = { ...base, id: `mem-lead-${++seq}`, createdAt: new Date(), updatedAt: new Date() }; leadsMemory.push(mem); }
    try {
      const phone = normalisePhone(base.phone);
      const existing = await (prisma as any).lead.findFirst({ where: { clientKey, OR: [
        ...(phone ? [{ phone: base.phone }, { phone }] : []),
        ...(base.email ? [{ email: base.email }] : []),
      ] } });
      if (existing && samePerson(existing, base)) {
        const merged = mergeLeadFields(toLead(existing), base);
        const row = await (prisma as any).lead.update({ where: { id: existing.id }, data: {
          name: merged.name, phone: merged.phone, email: merged.email, address: merged.address, channel: merged.channel,
          source: merged.source, productInterest: merged.productInterest, optIn: merged.optIn, status: merged.status, linkedOrderRef: merged.linkedOrderRef } });
        return toLead(row);
      }
      const row = await (prisma as any).lead.create({ data: { clientKey, name: base.name, phone: base.phone, email: base.email, address: base.address,
        channel: base.channel, source: base.source, productInterest: base.productInterest, optIn: base.optIn, status: base.status, linkedOrderRef: base.linkedOrderRef } });
      void notifyLeadEmail({ clientKey, lead: { ...base } }).catch(() => null); // new lead only
      void notifyLeadPush({ clientKey, leadId: String(row.id), name: base.name, phone: base.phone, productInterest: base.productInterest }).catch(() => null);
      return toLead(row);
    } catch {
      if (memIdx < 0) {
        void notifyLeadEmail({ clientKey, lead: { ...base } }).catch(() => null);
        void notifyLeadPush({ clientKey, leadId: mem.id, name: base.name, phone: base.phone, productInterest: base.productInterest }).catch(() => null);
      }
      return mem; /* DB not migrated yet — memory record stands */
    }
  },

  async listLeads(clientKey: string, filters: { channel?: string; status?: string; search?: string } = {}): Promise<Lead[]> {
    try {
      const rows = await (prisma as any).lead.findMany({ where: { clientKey,
        ...(filters.channel ? { channel: filters.channel } : {}), ...(filters.status ? { status: filters.status } : {}) },
        orderBy: { createdAt: "desc" }, take: 200 });
      if (rows.length) {
        let out: Lead[] = rows.map(toLead);
        if (filters.search) { const q = filters.search.toLowerCase(); out = out.filter(l => [l.name, l.phone, l.email, l.productInterest].some(v => String(v || "").toLowerCase().includes(q))); }
        return out;
      }
    } catch { /* fall through to memory */ }
    const q = String(filters.search || "").toLowerCase();
    return leadsMemory.filter(l => l.clientKey === clientKey
      && (!filters.channel || l.channel === filters.channel)
      && (!filters.status || l.status === filters.status)
      && (!q || [l.name, l.phone, l.email, l.productInterest].some(v => String(v || "").toLowerCase().includes(q))))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  },

  async setLeadStatus(id: string, status: string): Promise<boolean> {
    const mem = leadsMemory.find(l => l.id === id);
    if (mem) { mem.status = status; mem.updatedAt = new Date(); }
    try { await (prisma as any).lead.update({ where: { id }, data: { status } }); return true; }
    catch { return !!mem; }
  },
};
