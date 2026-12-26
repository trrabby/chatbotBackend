import { prisma } from "../../../shared/prisma";
import { ShopConnectorService } from "../ShopConnector/shopconnector.service";
import { notifyStockAlert } from "./notifier";
import { isValidContact, shouldNotify } from "./stockalerts";

export type StockAlertStatus = "waiting-stock" | "ready-pending-send" | "notified";
export interface StockSubscription { id: string; clientKey: string; sessionId?: string; productRef: string; productName?: string; contact: string; notified: boolean; readyToNotify: boolean; status: StockAlertStatus; createdAt: Date;
  attemptCount?: number; lastAttemptAt?: Date | null; lastChannel?: string | null; lastError?: string | null; notifiedChannel?: string | null; notifiedAt?: Date | null }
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
        status: stockAlertStatus(r), createdAt: r.createdAt,
        attemptCount: r.attemptCount ?? 0, lastAttemptAt: r.lastAttemptAt || null,
        lastChannel: r.lastChannel || null, lastError: r.lastError || null,
        notifiedChannel: r.notifiedChannel || null, notifiedAt: r.notifiedAt || null }));
    } catch { /* fall through to memory */ }
    return stockAlertsMemory.filter(s => s.clientKey === clientKey)
      .map(s => ({ ...s, status: stockAlertStatus(s) }));
  },
  /**
   * Poll the shop for every open subscription (admin-triggered;
   * documented for a future cron). Phase 5: the notifier really sends
   * (email/WhatsApp/Messenger); `notified` is set ONLY when a provider
   * accepts (res.sent). Failures stamp attemptCount/lastError and stay
   * ready-pending-send for the next check — never false-notified.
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
      try { await prisma.stockAlertSubscription.update({ where: { id: sub.id }, data: { readyToNotify: true, status: "READY" } }); } catch { /* best-effort */ }
      const res = await notifyStockAlert({ clientKey, contact: sub.contact, productName: sub.productName || product?.name, productRef: sub.productRef, sessionId: sub.sessionId });
      const stamp = { lastAttemptAt: new Date(), lastChannel: res.channel,
        attemptCount: { increment: 1 } as any };
      if (res.sent) {
        notified.push(sub.id);
        const m2 = stockAlertsMemory.find(s => s.id === sub.id);
        if (m2) { m2.notified = true; m2.status = stockAlertStatus(m2); m2.notifiedChannel = res.channel; m2.lastError = null; }
        try { await prisma.stockAlertSubscription.update({ where: { id: sub.id },
          data: { notified: true, status: "NOTIFIED", notifiedAt: new Date(), notifiedChannel: res.channel, lastError: null, ...stamp } }); } catch { /* best-effort */ }
      } else {
        pending.push({ id: sub.id, status: res.status, reason: res.reason });
        const m2 = stockAlertsMemory.find(s => s.id === sub.id);
        if (m2) { m2.lastError = res.reason; m2.lastChannel = res.channel; }
        try { await prisma.stockAlertSubscription.update({ where: { id: sub.id },
          data: { lastError: res.reason.slice(0, 500), ...stamp } }); } catch { /* best-effort */ }
      }
    }
    return { checked: subs.length, ready, notified, pending };
  },
};
