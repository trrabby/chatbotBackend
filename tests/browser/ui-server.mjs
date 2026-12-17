// dev helper: the real app with an in-memory DB, for browser tests of the console
import http from "node:http";
const PORT = Number(process.argv[2] || 5410);
process.env.SHOP_API_BASE_URL = "http://127.0.0.1:1/api"; process.env.SETTINGS_CACHE_TTL_MS = "0"; delete process.env.DATABASE_URL;
process.env.CHATBOT_ADMIN_KEY = "adm-key"; process.env.CHATBOT_CLIENT_KEY = "env-client-key"; process.env.WEBCRAFT_LICENSE_KEY = "wc-secret-key";
const { hashPassword } = await import("../../dist/app/modules/Developer/dev.auth.js"); process.env.DEV_USERNAME = "developer"; process.env.DEV_PASSWORD_HASH = hashPassword("correct horse battery");
const { prisma } = await import("../../dist/shared/prisma.js");
const store = new Map(); let seq = 1; const find = (w) => (w.id ? [...store.values()].find((r) => r.id === w.id) ?? null : store.get(w.clientKey) ?? null);
prisma.clientConfig = { findMany: async () => [...store.values()], findUnique: async ({ where }) => find(where), count: async () => store.size,
  create: async ({ data }) => { const row = { id: "id" + seq++, createdAt: new Date(), updatedAt: new Date(), shopName: null, shopApiBaseUrl: null, validUntil: null, features: {}, config: {}, licenseStatus: "TRIAL", ...data }; store.set(row.clientKey, row); return row; },
  update: async ({ where, data }) => { const row = find(where); if (data.clientKey && data.clientKey !== row.clientKey) store.delete(row.clientKey); Object.assign(row, data); store.set(row.clientKey, row); return row; }, delete: async ({ where }) => { const row = find(where); store.delete(row.clientKey); return row; } };
prisma.chatSession = { groupBy: async () => [], count: async () => 42 }; prisma.chatMessage = { count: async () => 17 }; prisma.unansweredQuestion = { count: async () => 3, findMany: async () => [{ question: "Do you sell vegan leather?", count: 4, createdAt: new Date() }] };
prisma.productUsefulnessCache = { count: async () => 0 }; prisma.imageSearchLog = { count: async () => 5 };
prisma.lead = { findMany: async () => [{ id: "l1", name: "<img src=x onerror=alert(1)>", phone: "01712345678", productInterest: "Silk scarf", channel: "web", source: "not_listed", status: "NEW", createdAt: new Date() }], count: async () => 1 };
const m = await import("../../dist/app.js"); const app = m.default?.default ?? m.default;
http.createServer(app).listen(PORT, () => console.log("ready"));
