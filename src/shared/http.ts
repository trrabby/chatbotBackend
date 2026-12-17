/**
 * Cross-origin + error-envelope baseline (owner login "failed to fetch" fix,
 * 17 Dec 2026).
 *
 * CORS: the separate frontend (chatbotFrontend, port 3500) and client-site
 * widgets call this API cross-origin with `credentials: "include"`. Browsers
 * reject credentialed responses whose Access-Control-Allow-Origin is "*"
 * (the old `cors()` default) or that omit
 * Access-Control-Allow-Credentials — the fetch then fails outright with no
 * status for the frontend to classify. So the request Origin is REFLECTED
 * (never "*") with credentials allowed, and OPTIONS preflight is answered
 * for every route. When CORS_ORIGINS (comma-separated) and/or
 * FRONTEND_URL are configured, only those origins (plus loopback
 * for local development) are reflected; unset = reflect any origin, which
 * the embeddable widget needs on arbitrary client sites (public
 * clientKey surfaces stay protected by the domain-allowlist guard).
 *
 * Errors: every JSON error body is { success: false, message, code } so
 * the frontend can classify 401/403/404/500/503 without parsing prose.
 * One middleware normalises bodies produced anywhere in the app instead
 * of editing every controller; the licence-sync error shape keeps its
 * `synced: false` field and gains success/code alongside it.
 */
import type { CorsOptions } from "cors";
import type { NextFunction, Request, Response } from "express";

export const ERROR_CODES: Record<number, string> = {
  400: "BAD_REQUEST",
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  405: "METHOD_NOT_ALLOWED",
  409: "CONFLICT",
  413: "PAYLOAD_TOO_LARGE",
  429: "TOO_MANY_REQUESTS",
  500: "INTERNAL_ERROR",
  503: "SERVICE_UNAVAILABLE",
};

export const errorCodeForStatus = (status: number): string =>
  ERROR_CODES[status] || (status >= 500 ? "SERVER_ERROR" : "CLIENT_ERROR");

const DEFAULT_MESSAGES: Record<number, string> = {
  400: "The request could not be understood. Please check it and try again.",
  401: "Sign-in required. Please sign in again.",
  403: "You do not have permission to do this.",
  404: "Not found.",
  429: "Too many requests. Please try again later.",
  500: "Something went wrong on the server. Please try again; the error has been logged.",
  503: "The service is unavailable right now. Please try again shortly.",
};

export const defaultMessageForStatus = (status: number): string =>
  DEFAULT_MESSAGES[status] ||
  (status >= 500 ? DEFAULT_MESSAGES[500] : "The request could not be completed.");

/** Normalise any error JSON body to { success:false, message, code, … }. */
export function errorEnvelopeMiddleware(req: Request, res: Response, next: NextFunction): void {
  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    const status = res.statusCode;
    if (
      status >= 400 &&
      body !== null &&
      typeof body === "object" &&
      !Array.isArray(body) &&
      ((body as any).success === false || (body as any).synced === false)
    ) {
      const b = body as Record<string, unknown>;
      if (b.success === undefined) b.success = false;
      if (typeof b.message !== "string" || !b.message.trim()) b.message = defaultMessageForStatus(status);
      if (typeof b.code !== "string" || !b.code.trim()) b.code = errorCodeForStatus(status);
    }
    return originalJson(body);
  }) as Response["json"];
  next();
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({ success: false, message: "Route not found.", code: "NOT_FOUND" });
}

/** Global handler: known client errors keep their message; 5xx never leak
 *  internals to the browser, but the original error is always logged. */
export function globalErrorHandler(err: any, _req: Request, res: Response, _next: NextFunction): void {
  let status = typeof err?.statusCode === "number" ? err.statusCode
    : typeof err?.status === "number" ? err.status : 500;
  let message: string | undefined;
  if (err?.type === "entity.too.large") { status = 413; message = "Request body is too large."; }
  else if (err instanceof SyntaxError && "body" in err) { status = 400; message = "Invalid JSON in request body."; }
  else if (err?.name === "ZodError" && Array.isArray(err.issues)) {
    status = 400;
    message = err.issues.map((i: any) => `${(i.path || []).join(".")}: ${i.message}`.replace(/^: /, "")).join("; ") || "Validation error.";
  } else if (err?.code === "P2025") { status = 404; message = "Record not found."; }
  else if (err?.code === "P2002") { status = 409; message = "A record with this value already exists."; }
  else if (err?.code === "P2003") { status = 400; message = "Related record constraint failed."; }
  else if (status < 500 && typeof err?.message === "string" && err.message.trim()) message = err.message;
  if (status >= 500 || process.env.NODE_ENV !== "production") {
    console.error("[server] error:", err?.stack || err?.message || err);
  }
  if (res.headersSent) return;
  res.status(status).json({
    success: false,
    message: status >= 500 ? defaultMessageForStatus(status) : message || defaultMessageForStatus(status),
    code: errorCodeForStatus(status),
  });
}

const originOf = (value: string): string => {
  try { return new URL(value).origin; } catch { return value.replace(/\/+$/, ""); }
};

export function corsOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): CorsOptions {
  const allowlist = new Set<string>();
  for (const raw of String(env.CORS_ORIGINS || "").split(",")) {
    const v = raw.trim();
    if (v) allowlist.add(originOf(v));
  }
  // FRONTEND_URL (alias CHATBOT_FRONTEND_URL) alone must NOT restrict CORS
  // (it only drives /admin /portal redirects; widgets need arbitrary
  // client origins). It joins the allowlist only when CORS_ORIGINS restricts.
  const frontendUrl = (env.FRONTEND_URL || env.CHATBOT_FRONTEND_URL || "").trim();
  if (allowlist.size > 0 && frontendUrl) allowlist.add(originOf(frontendUrl));
  return {
    credentials: true,
    methods: ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Authorization", "Content-Type",
      "x-admin-key", "x-chatbot-admin-key", "x-chatbot-client-key",
      "x-dev-token", "x-portal-token", "x-shop-jwt", "x-chatbot-client-secret",
      "x-webcraft-licence-key", "x-webcraft-license-key",
    ],
    exposedHeaders: ["Content-Disposition"],
    maxAge: 86400,
    optionsSuccessStatus: 204,
    origin(origin, callback) {
      // Non-browser callers (WebCraft, Meta, curl) send no Origin.
      if (!origin) { callback(null, true); return; }
      if (allowlist.size === 0) { callback(null, true); return; } // reflect (widget on any client site)
      let host = "";
      try { host = new URL(origin).hostname; } catch { /* malformed Origin: not reflected */ }
      const loopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
      callback(null, loopback || allowlist.has(originOf(origin)));
    },
  };
}
