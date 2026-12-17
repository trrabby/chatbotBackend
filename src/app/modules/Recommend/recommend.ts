import { ShopProduct } from "../ShopConnector/shopconnector.types";
/**
 * Pure, testable recommendation selection: products related to an anchor by
 * category or brand first, in-stock before out-of-stock, anchor excluded.
 * A product must share the category or the brand to be "related" at all -
 * being in stock alone does not make an unrelated product a recommendation.
 */
export function selectRelated(products: ShopProduct[], anchor: ShopProduct, limit = 4): ShopProduct[] {
  const seen = new Set<string>();
  return products
    .filter(p => {
      if (!p || p.id === anchor.id || (anchor.slug && p.slug === anchor.slug)) return false;
      const key = p.id || p.slug || p.name; if (seen.has(key)) return false; seen.add(key); return true;
    })
    .map(p => {
      let match = 0;
      if (anchor.category && p.category && p.category.toLowerCase() === anchor.category.toLowerCase()) match += 2;
      if (anchor.brand && p.brand && p.brand.toLowerCase() === anchor.brand.toLowerCase()) match += 2;
      const stockBonus = p.stock !== undefined && p.stock > 0 ? 1 : 0;
      return { p, match, stockBonus };
    })
    .filter(x => x.match > 0)
    .sort((a, b) => (b.match + b.stockBonus) - (a.match + a.stockBonus))
    .slice(0, limit)
    .map(x => x.p);
}
