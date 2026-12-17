import { ShopProduct } from "../ShopConnector/shopconnector.types";

/**
 * V5.2 — PAGED PRODUCT LISTINGS ("See more").
 *
 * Before V5.2 a search/browse/solution reply attached EVERYTHING it
 * found (up to the shop's list limit) plus a "You may also like"
 * recommendations block — customers found the double list noisy and
 * pushy ("dont show related product frequently it feels disturbing").
 * Now a listing shows at most PAGE_SIZE products (best matches first)
 * and remembers the REST under the session key; the widget's "See more"
 * button (structured action) or a typed "see more" / "আরো দেখান" serves
 * the NEXT batch of the SAME list — more search results, more of the
 * category, more solution candidates — until the list is exhausted and
 * the button disappears.
 *
 * State is an in-process map keyed like every other session structure
 * (`${clientKey}:${sessionId}`), consistent with sessionProducts /
 * pendingBuy: a server restart simply forgets the tail of a list, and
 * the customer can re-run the search. A NEW listing (any fresh search,
 * browse, solution or picture result) always replaces the old one.
 */
export const LISTING_PAGE_SIZE = 5;
/** How many results a listing keeps/fetchable at most — the underlying
 *  fetches pass this as their limit so "See more" has something to serve
 *  (the shop's default list limit of 12 starved the third page). */
export const LISTING_FETCH_LIMIT = 30;

export interface ListingState {
  kind: "search" | "browse" | "solution" | "recommend" | "image";
  /** What the list is (query / category / problem) — for reply wording. */
  label?: string;
  items: ShopProduct[];
  shown: number;
}

const listings = new Map<string, ListingState>();
export const __listings = listings;

/**
 * Start a listing for a session and return its FIRST page. When the
 * whole result fits on one page there is nothing to page through, so
 * any previous listing is cleared and hasMore is false.
 */
export function startListing(key: string, kind: ListingState["kind"], items: ShopProduct[], label?: string): { batch: ShopProduct[]; hasMore: boolean; total: number } {
  const all = (items || []).slice(0, LISTING_FETCH_LIMIT);
  const batch = all.slice(0, LISTING_PAGE_SIZE);
  if (all.length > batch.length) listings.set(key, { kind, label, items: all, shown: batch.length });
  else listings.delete(key);
  return { batch, hasMore: all.length > batch.length, total: all.length };
}

/** The NEXT page of the session's current listing, or null when there
 *  is no listing (or it is exhausted — the state is then dropped). */
export function nextListingBatch(key: string): { batch: ShopProduct[]; hasMore: boolean; kind: ListingState["kind"]; label?: string; total: number } | null {
  const st = listings.get(key);
  if (!st) return null;
  const batch = st.items.slice(st.shown, st.shown + LISTING_PAGE_SIZE);
  if (!batch.length) { listings.delete(key); return null; }
  st.shown += batch.length;
  const hasMore = st.shown < st.items.length;
  if (!hasMore) listings.delete(key);
  return { batch, hasMore, kind: st.kind, label: st.label, total: st.items.length };
}

/** Does this session have more of its current listing to show? */
export const listingHasMore = (key: string): boolean => {
  const st = listings.get(key);
  return !!st && st.shown < st.items.length;
};

export function clearListing(key: string): void { listings.delete(key); }
