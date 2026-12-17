import dotenv from "dotenv";
dotenv.config();
const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isFinite(n) && v !== undefined && v !== "" ? n : d; };
export const config = {
  port: num(process.env.PORT, 5500),
  // Separate frontend (chatbotFrontend, port 3500) shows everything:
  // public home, Owner Console, Client Portal. Backend root stays plain.
  frontendUrl: (process.env.CHATBOT_FRONTEND_URL || "").replace(/\/+$/, ""),
  nodeEnv: process.env.NODE_ENV || "development",
  clientKey: process.env.CHATBOT_CLIENT_KEY || "",
  adminKey: process.env.CHATBOT_ADMIN_KEY || "",
  supportText: process.env.SUPPORT_CONTACT_TEXT || "Please contact our support team for help with this.",
  supportUrl: process.env.SUPPORT_CONTACT_URL || "",
  currency: process.env.SHOP_CURRENCY || "BDT",
  usefulnessTtlDays: num(process.env.USEFULNESS_CACHE_TTL_DAYS, 30),
};
