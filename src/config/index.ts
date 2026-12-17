import dotenv from "dotenv";
dotenv.config();
const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isFinite(n) && v !== undefined && v !== "" ? n : d; };
const cleanUrl = (v: string | undefined) => (v || "").trim().replace(/\/+$/, "");
const hostOf = (v: string) => { try { return new URL(v).hostname.toLowerCase(); } catch { return ""; } };
/** Host looks like the FRONTEND (chatbot.<domain> / *frontend*), not the
 *  backend API (chatbotapi.<domain> / *api*). Owner trap 17 Dec 2026:
 *  PUBLIC_BASE_URL=https://chatbot.webcraft.com.bd is the frontend. */
export const looksLikeFrontendUrl = (v: string): boolean => {
  const host = hostOf(v); if (!host) return false;
  const first = host.split(".")[0];
  return first === "chatbot" || first.includes("frontend");
};
export interface ResolvedUrls {
  backendPublicUrl: string; frontendUrl: string;
  legacyPublicBaseUrl: string; legacyPublicBaseLooksFrontend: boolean;
  frontendFromLegacyPublicBase: boolean;
}
/** URL naming (owner clarity fix): primary BACKEND_PUBLIC_URL (this API,
 *  e.g. https://chatbotapi.webcraft.com.bd) + FRONTEND_URL (interface,
 *  e.g. https://chatbot.webcraft.com.bd). Legacy aliases PUBLIC_BASE_URL
 *  (= backend) and CHATBOT_FRONTEND_URL (= frontend) still work. If the
 *  legacy PUBLIC_BASE_URL actually holds a frontend-looking host and no
 *  frontend URL is set, it is treated as the frontend (redirects work)
 *  and NOT used as the backend/embed origin. */
export function resolveUrls(env: NodeJS.ProcessEnv = process.env): ResolvedUrls {
  const legacyPublicBaseUrl = cleanUrl(env.PUBLIC_BASE_URL);
  const legacyPublicBaseLooksFrontend = Boolean(legacyPublicBaseUrl && looksLikeFrontendUrl(legacyPublicBaseUrl));
  const explicitFrontend = cleanUrl(env.FRONTEND_URL) || cleanUrl(env.CHATBOT_FRONTEND_URL);
  const frontendFromLegacyPublicBase = !explicitFrontend && legacyPublicBaseLooksFrontend;
  return {
    backendPublicUrl: cleanUrl(env.BACKEND_PUBLIC_URL) || (legacyPublicBaseLooksFrontend ? "" : legacyPublicBaseUrl),
    frontendUrl: explicitFrontend || (frontendFromLegacyPublicBase ? legacyPublicBaseUrl : ""),
    legacyPublicBaseUrl, legacyPublicBaseLooksFrontend, frontendFromLegacyPublicBase,
  };
}
const urls = resolveUrls();
export const config = {
  port: num(process.env.PORT, 5500),
  // Separate frontend (chatbotFrontend, port 3500) shows everything:
  // public home, Owner Console, Client Portal. Backend root stays plain.
  backendPublicUrl: urls.backendPublicUrl,
  frontendUrl: urls.frontendUrl,
  legacyPublicBaseUrl: urls.legacyPublicBaseUrl,
  legacyPublicBaseLooksFrontend: urls.legacyPublicBaseLooksFrontend,
  frontendFromLegacyPublicBase: urls.frontendFromLegacyPublicBase,
  nodeEnv: process.env.NODE_ENV || "development",
  clientKey: process.env.CHATBOT_CLIENT_KEY || "",
  adminKey: process.env.CHATBOT_ADMIN_KEY || "",
  supportText: process.env.SUPPORT_CONTACT_TEXT || "Please contact our support team for help with this.",
  supportUrl: process.env.SUPPORT_CONTACT_URL || "",
  currency: process.env.SHOP_CURRENCY || "BDT",
  usefulnessTtlDays: num(process.env.USEFULNESS_CACHE_TTL_DAYS, 30),
};
