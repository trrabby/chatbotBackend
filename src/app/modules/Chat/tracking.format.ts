/**
 * V4.8 — readable, customer-safe tracking summaries.
 *
 * V4.7 passed `JSON.stringify(<whole shop response>)` to the AI as "facts" and,
 * when no AI answered, printed that JSON straight to the customer
 * ("Here is the latest status for ORD123: {"id":5,"carrier":…"). The order
 * payload also carries the shipping/billing ADDRESS, phone and payment
 * records — personal data that has no business reaching an AI provider or a
 * chat bubble. These pure functions pick ONLY the fields a customer needs
 * (status, dates, carrier, tracking number, items, recent updates) and
 * never read addresses, phones, e-mails or payment details.
 */
import { Lang, txt } from "../Language/language";
const TZ = () => process.env.CHATBOT_TIMEZONE || "Asia/Dhaka";
const fmtDate = (v: unknown, lang: Lang): string | undefined => {
  if (!v) return undefined; const d = new Date(String(v)); if (Number.isNaN(d.getTime())) return undefined;
  try { return new Intl.DateTimeFormat(lang === "bn" ? "bn-BD" : "en-GB", { timeZone: TZ(), day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(d); } catch { return d.toISOString(); }
};
/** "OUT_FOR_DELIVERY" → "Out for delivery". */
export const prettyStatus = (s: unknown): string | undefined => {
  const t = String(s ?? "").trim(); if (!t) return undefined;
  const w = t.replace(/[_-]+/g, " ").toLowerCase(); return w.charAt(0).toUpperCase() + w.slice(1);
};
const money = (n: unknown, cur: string) => { const v = Number(n); return Number.isFinite(v) && n !== null && n !== "" ? `${v} ${cur}` : undefined; };
type Row = [string, string | undefined];
const rows = (r: Row[]) => r.filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}: ${v}`);
const history = (list: any, lang: Lang, max = 4): string[] => (Array.isArray(list) ? list : []).slice(0, max).map((h: any) => {
  const when = fmtDate(h?.createdAt ?? h?.at ?? h?.date, lang); const st = prettyStatus(h?.status);
  return `- ${[st, h?.note ? String(h.note) : undefined, when ? `(${when})` : undefined].filter(Boolean).join(" ")}`;
}).filter(l => l.length > 2);

/** Public shipment lookup → fact lines. Accepts the store's `{carrier, trackingNumber, shippedAt, estimatedAt, deliveredAt, order:{status,statusHistory}}`. */
export function describeShipment(raw: unknown, lang: Lang, trackingNumber?: string): string {
  if (typeof raw === "string") return raw;
  const s: any = raw && typeof raw === "object" ? raw : {};
  const delivered = fmtDate(s.deliveredAt, lang);
  const lines = rows([
    ["Tracking number", String(s.trackingNumber || trackingNumber || "") || undefined],
    ["Courier", s.carrier ? String(s.carrier) : undefined],
    ["Current status", prettyStatus(s.status ?? s.order?.status)],
    ["Shipped", fmtDate(s.shippedAt, lang)],
    [delivered ? "Delivered" : "Estimated delivery", delivered ?? fmtDate(s.estimatedAt, lang)],
    ["Courier tracking page", s.trackingUrl ? String(s.trackingUrl) : undefined],
  ]);
  const h = history(s.order?.statusHistory ?? s.statusHistory ?? s.events, lang);
  if (h.length) lines.push("Recent updates (newest first):", ...h);
  return lines.join("\n");
}
/** Verified order lookup → fact lines. Items + status + shipment only — NEVER address / phone / email / payment records. */
export function describeOrder(raw: unknown, lang: Lang, orderNumber?: string, currency = "BDT"): string {
  if (typeof raw === "string") return raw;
  const o: any = raw && typeof raw === "object" ? raw : {};
  const items: string[] = (Array.isArray(o.items) ? o.items : Array.isArray(o.orderItems) ? o.orderItems : []).slice(0, 8).map((it: any) => {
    const name = it?.product?.name || it?.productName || it?.name; const q = Number(it?.quantity ?? it?.qty ?? 1) || 1;
    const variant = it?.variant?.name ? ` (${it.variant.name})` : "";
    return name ? `- ${name}${variant} × ${q}` : "";
  }).filter(Boolean);
  const ship: any = Array.isArray(o.shipments) ? o.shipments[0] : o.shipment;
  const delivered = fmtDate(ship?.deliveredAt ?? o.deliveredAt, lang);
  const lines = rows([
    ["Order number", String(o.orderNumber || orderNumber || "") || undefined],
    ["Status", prettyStatus(o.status)],
    ["Placed", fmtDate(o.createdAt ?? o.placedAt, lang)],
    ["Order total", money(o.total ?? o.grandTotal, currency)],
    ["Payment", [prettyStatus(o.paymentStatus), o.paymentMethod ? prettyStatus(o.paymentMethod) : undefined].filter(Boolean).join(" · ") || undefined],
    ["Courier", ship?.carrier ? String(ship.carrier) : undefined],
    ["Tracking number", ship?.trackingNumber ? String(ship.trackingNumber) : undefined],
    [delivered ? "Delivered" : "Estimated delivery", delivered ?? fmtDate(ship?.estimatedAt, lang)],
  ]);
  if (items.length) lines.push("Items:", ...items);
  const h = history(o.statusHistory, lang);
  if (h.length) lines.push("Recent updates (newest first):", ...h);
  return lines.join("\n");
}
/** Plain-text customer reply used when no AI is available (or it failed) — a clean list, never JSON. */
export function trackingFallback(kind: "shipment" | "order", ref: string, facts: string, lang: Lang): string {
  const head = kind === "order"
    ? txt(lang, `Here is the latest status for order ${ref}:`, `অর্ডার ${ref}-এর সর্বশেষ অবস্থা:`)
    : txt(lang, `Here is the latest status for ${ref}:`, `${ref}-এর সর্বশেষ অবস্থা:`);
  return `${head}\n${facts}`;
}
