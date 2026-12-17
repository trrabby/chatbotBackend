import { AsyncLocalStorage } from "node:async_hooks";
/**
 * V3 multi-store: request-scoped shop override. The license middleware
 * resolves the calling client's `client_configs` row (when the DB is present)
 * and runs the request inside this context with that store's shop API base
 * URL. With no DB / no row, the store is undefined and ShopConnector falls
 * back to the single-store .env config, exactly as in V1/V2.
 */
export interface ShopContext { baseUrl?: string; shopName?: string }
export const shopContext = new AsyncLocalStorage<ShopContext>();
