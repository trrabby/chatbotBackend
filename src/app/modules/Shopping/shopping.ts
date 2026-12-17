/**
 * V4 shopping helpers — pure, testable.
 * Coupon shapes vary a lot between shops (and even between endpoints of the
 * same shop), so estimateDiscount reads the raw payload defensively instead
 * of trusting any one field name.
 */

/** Sources to look for coupon fields: the object itself, then a nested raw. */
const sourcesOf = (couponRaw: any): Record<string, any>[] => {
  const out: Record<string, any>[] = [];
  if (couponRaw && typeof couponRaw === "object") {
    out.push(couponRaw as Record<string, any>);
    const raw = (couponRaw as any).raw;
    if (raw && typeof raw === "object") out.push(raw as Record<string, any>);
  }
  return out;
};

const firstField = (sources: Record<string, any>[], keys: string[]): any => {
  for (const s of sources) for (const k of keys) {
    if (s[k] !== undefined && s[k] !== null && s[k] !== "") return s[k];
  }
  return undefined;
};

/** Parse a discount value that may be a number or a string like "10%" / "100". */
const parseValue = (v: any): { value: number; percentString: boolean } => {
  if (typeof v === "number") return { value: v, percentString: false };
  if (typeof v === "string") {
    const percentString = v.includes("%");
    const n = Number(v.replace(/,/g, "").replace(/%/g, "").replace(/[^\d.\-]/g, ""));
    return { value: Number.isFinite(n) ? n : NaN, percentString };
  }
  return { value: NaN, percentString: false };
};

export function estimateDiscount(couponRaw: any, subtotal: number): { discount: number; description: string } {
  const sources = sourcesOf(couponRaw);
  if (!sources.length || !Number.isFinite(subtotal) || subtotal <= 0) return { discount: 0, description: "" };

  const typeRaw = String(firstField(sources, ["discountType", "type"]) ?? "").toUpperCase();
  const rawValue = firstField(sources, ["discountValue", "value", "discount"]);
  const { value, percentString } = parseValue(rawValue);
  if (!Number.isFinite(value) || value <= 0) return { discount: 0, description: "" };

  const isPercentage = typeRaw === "PERCENTAGE" || typeRaw === "PERCENT" || typeRaw === "%" || (percentString && (typeRaw === "" || typeRaw === "PERCENTAGE" || typeRaw === "PERCENT"));
  const isFixed = typeRaw === "FIXED" || typeRaw === "FLAT" || typeRaw === "AMOUNT";

  if (isPercentage) {
    const discount = Math.min(subtotal * (value / 100), subtotal);
    return { discount, description: `${value}% off` };
  }
  if (isFixed) {
    const discount = Math.min(value, subtotal);
    return { discount, description: `${value} off` };
  }
  return { discount: 0, description: "" };
}

/** Total for a set of cart lines: sum of price * quantity (missing price = 0). */
export function cartLineTotal(items: { price?: number; quantity: number }[]): number {
  if (!Array.isArray(items)) return 0;
  return items.reduce((sum, it) => {
    const price = Number((it as any)?.price);
    const qty = Number((it as any)?.quantity ?? 1);
    if (!Number.isFinite(price) || !Number.isFinite(qty)) return sum;
    return sum + price * qty;
  }, 0);
}
