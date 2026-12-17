import { prisma } from "../../../shared/prisma";
import { ShopConnectorService } from "../ShopConnector/shopconnector.service";
import { notifyStockAlert } from "./notifier";
import { isValidContact, shouldNotify } from "./stockalerts";

export interface StockSubscription { id: string; clientKey: string; sessionId?: string; productRef: string; productName?: string; contact: string; notified: boolean; readyToNotify: boolean; createdAt: Date }
/** In-memory fallback, mirroring the chatbot's best-effort persistence pattern. */
export const stockAlertsMemory: StockSubscription[] = [];
let seq = 0;

export const StockAlertsService = {
  shouldNotify,
  async subscribe(clientKey: string, input: { productRef: string; productName?: string; contact: string; sessionId?: string }): Promise<StockSubscription | null> {
    if (!input.productRef || !isValidContact(input.contact || "")) return null;
    const sub: StockSubscription = { id: `mem-${++seq}`, clientKey, sessionId: input.sessionId, productRef: input.productRef,
      productName: input.productName, contact: input.contact.trim(), notified: false, readyToNotify: false, createdAt: new Date() };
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
        productName: r.productName || undefined, contact: r.contact, notified: r.notified, readyToNotify: r.readyToNotify, createdAt: r.createdAt }));
    } catch { /* fall through to memory */ }
    return stockAlertsMemory.filter(s => s.clientKey === clientKey);
  },
  /**
   * Poll the shop for every open subscription (admin-triggered in V3;
   * documented for a future cron — call this from a scheduler later).
   * Products now in stock are marked readyToNotify; the notifier stub runs
   * only when STOCK_ALERT_NOTIFY_ENABLED=true, which also marks notified.
   */
  async check(clientKey: string): Promise<{ checked: number; ready: string[]; notified: string[] }> {
    const subs = (await this.list(clientKey)).filter(s => !s.notified && !s.readyToNotify);
    const ready: string[] = []; const notified: string[] = [];
    for (const sub of subs) {
      let product = await ShopConnectorService.productById(sub.productRef).catch(() => null);
      if (!product) product = await ShopConnectorService.productBySlug(sub.productRef).catch(() => null);
      if (!product) { const found = await ShopConnectorService.searchProducts(sub.productName || sub.productRef).catch(() => []); product = found[0] || null; }
      if (!shouldNotify(sub, product)) continue;
      ready.push(sub.id);
      const mem = stockAlertsMemory.find(s => s.id === sub.id); if (mem) mem.readyToNotify = true;
      try { await prisma.stockAlertSubscription.update({ where: { id: sub.id }, data: { readyToNotify: true } }); } catch { /* best-effort */ }
      const res = await notifyStockAlert({ contact: sub.contact, productName: sub.productName || product?.name, productRef: sub.productRef });
      if (res.sent) {
        notified.push(sub.id);
        const m2 = stockAlertsMemory.find(s => s.id === sub.id); if (m2) m2.notified = true;
        try { await prisma.stockAlertSubscription.update({ where: { id: sub.id }, data: { notified: true } }); } catch { /* best-effort */ }
      }
    }
    return { checked: subs.length, ready, notified };
  },
};
