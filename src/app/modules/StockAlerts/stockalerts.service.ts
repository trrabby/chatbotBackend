import { prisma } from "../../../shared/prisma";
import { ShopConnectorService } from "../ShopConnector/shopconnector.service";
import { notifyStockAlert } from "./notifier";
import { isValidContact, shouldNotify } from "./stockalerts";

export type StockAlertStatus = "waiting-stock" | "ready-pending-send" | "notified";
export interface StockSubscription { id: string; clientKey: string; sessionId?: string; productRef: string; productName?: string; contact: string; notified: boolean; readyToNotify: boolean; status: StockAlertStatus; createdAt: Date }
export const stockAlertStatus = (s: { notified: boolean; readyToNotify: boolean }): StockAlertStatus =>
  s.notified ? "notified" : s.readyToNotify ? "ready-pending-send" : "waiting-stock";
/** In-memory fallback, mirroring the chatbot's best-effort persistence pattern. */
export const stockAlertsMemory: StockSubscription[] = [];
let seq = 0;

export const StockAlertsService = {
  shouldNotify,
  async subscribe(clientKey: string, input: { productRef: string; productName?: string; contact: string; sessionId?: string }): Promise<StockSubscription | null> {
    if (!input.productRef || !isValidContact(input.contact || "")) return null;
    const sub: StockSubscription = { id: `mem-${++seq}`, clientKey, sessionId: input.sessionId, productRef: input.productRef,
      productName: input.productName, contact: input.contact.trim(), notified: false, readyToNotify: false, status: "waiting-stock", createdAt: new Date() };
    stockAlertsMemory.push(sub);
    try {
      const row = await prisma.stockAlertSubscription.create({ data: { clientKey, sessionId: input.sessionId, productRef: input.productRef, productName: input.productName, contact: sub.contact } });
      sub.id = row.id;
    } catch { /* DB not migrated yet — memory record stands */ }
    return sub;
  },
  async list(clientKey: string): Promise<StockSubscription[]> {
    try {
      const rows = await prisma.stockAlertSubscription.findMany({ where: { clientKey }, orderBy: { createdAt: "desc" }, take: 200 });
      if (rows.length) return rows.map(r => ({ id: r.id, clientKey: r.clientKey, sessionId: r.sessionId || undefined, productRef: r.productRef,
        productName: r.productName || undefined, contact: r.contact, notified: !!r.notified, readyToNotify: !!r.readyToNotify,
        status: stockAlertStatus(r), createdAt: r.createdAt }));
    } catch { /* fall through to memory */ }
    return stockAlertsMemory.filter(s => s.clientKey === clientKey)
      .map(s => ({ ...s, status: stockAlertStatus(s) }));
  },
  /**
   * Poll the shop for every open subscription (admin-triggered;
   * documented for a future cron). Phase 0 truth fix: `notified` is set
   * ONLY when the notifier reports a real send (res.sent). Until a real
   * provider exists every in-stock subscription stays
   * ready-pending-send and is retried on the next check — never
   * false-notified, never dropped from the retry set.
   */
  async check(clientKey: string): Promise<{ checked: number; ready: string[]; notified: string[];
    pending: { id: string; status: string; reason: string }[] }> {
    const subs = (await this.list(clientKey)).filter(s => !s.notified);
    const ready: string[] = []; const notified: string[] = [];
    const pending: { id: string; status: string; reason: string }[] = [];
    for (const sub of subs) {
      let product = await ShopConnectorService.productById(sub.productRef).catch(() => null);
      if (!product) product = await ShopConnectorService.productBySlug(sub.productRef).catch(() => null);
      if (!product) { const found = await ShopConnectorService.searchProducts(sub.productName || sub.productRef).catch(() => []); product = found[0] || null; }
      // readyToNotify subs are retried too (still must be in stock now).
      if (!shouldNotify({ ...sub, readyToNotify: false }, product)) continue;
      ready.push(sub.id);
      const mem = stockAlertsMemory.find(s => s.id === sub.id);
      if (mem) { mem.readyToNotify = true; mem.status = stockAlertStatus(mem); }
      try { await prisma.stockAlertSubscription.update({ where: { id: sub.id }, data: { readyToNotify: true } }); } catch { /* best-effort */ }
      const res = await notifyStockAlert({ contact: sub.contact, productName: sub.productName || product?.name, productRef: sub.productRef });
      if (res.sent) {
        notified.push(sub.id);
        const m2 = stockAlertsMemory.find(s => s.id === sub.id);
        if (m2) { m2.notified = true; m2.status = stockAlertStatus(m2); }
        try { await prisma.stockAlertSubscription.update({ where: { id: sub.id }, data: { notified: true } }); } catch { /* best-effort */ }
      } else {
        pending.push({ id: sub.id, status: res.status, reason: res.reason });
      }
    }
    return { checked: subs.length, ready, notified, pending };
  },
};
