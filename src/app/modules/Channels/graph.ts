/**
 * V6 (C-01..C-03) — minimal Meta Graph client for per-client channels.
 * Base URL is read from FB_GRAPH_BASE_URL on EVERY call (default the real
 * Graph v21.0) so tests can point it at a local mock server — no real Meta
 * calls in tests. Unlike the V5.5 Facebook module (one env Page token),
 * every call here carries the specific client's decrypted token.
 */
import { logChannelActivity } from "./activity";

export const graphBaseUrl = (): string =>
  (process.env.FB_GRAPH_BASE_URL || "https://graph.facebook.com/v21.0").replace(/\/+$/, "");

const timeoutMs = (): number => Math.max(1000, Number(process.env.CHANNEL_GRAPH_TIMEOUT_MS || 10000) || 10000);

export interface GraphResult { ok: boolean; status: number; json: any }

export async function graphRequest(
  method: "GET" | "POST" | "DELETE",
  path: string,
  opts: { token?: string; body?: Record<string, unknown>; query?: Record<string, string> } = {},
): Promise<GraphResult> {
  const qs = new URLSearchParams(opts.query || {});
  if (method === "GET" && opts.token) qs.set("access_token", opts.token);
  const url = `${graphBaseUrl()}${path.startsWith("/") ? path : `/${path}`}${qs.toString() ? `?${qs}` : ""}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs());
  try {
    const r = await fetch(url, {
      method,
      signal: ctrl.signal,
      headers: {
        accept: "application/json",
        ...(method !== "GET" ? { "content-type": "application/json" } : {}),
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
      },
      ...(method !== "GET" ? { body: JSON.stringify(opts.body || {}) } : {}),
    });
    const json: any = await r.json().catch(() => null);
    if (!r.ok) {
      logChannelActivity("graph", "graph-error", `${method} ${path} -> ${r.status}: ${JSON.stringify(json?.error || json || {}).slice(0, 300)}`);
    }
    return { ok: r.ok, status: r.status, json };
  } catch (e: any) {
    logChannelActivity("graph", "graph-error", `${method} ${path} failed: ${String(e?.message || e).slice(0, 200)}`);
    return { ok: false, status: 0, json: null };
  } finally {
    clearTimeout(timer);
  }
}
