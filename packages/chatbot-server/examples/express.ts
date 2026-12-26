/**
 * Express example — a shop/app backend using @webcraft/chatbot-server.
 *   npm install express @webcraft/chatbot-server
 * Env: CHATBOT_BASE_URL (backend), CHATBOT_FRONTEND_URL (portal, for SSO),
 * CHATBOT_CLIENT_KEY (public clientID), CHATBOT_CLIENT_SECRET + PORTAL_SSO_SECRET (server only).
 */
import express from "express";
import { chatbotConfigFromEnv, createChatbotClient, portalSsoUrl } from "@webcraft/chatbot-server";

const config = chatbotConfigFromEnv();
const chatbot = createChatbotClient(config);
const app = express();
app.use(express.json());

// Proxy a customer question to the chatbot (keeps any shop JWT server-side).
app.post("/api/ask", async (req, res) => {
  try {
    const reply = await chatbot.sendMessage({
      message: String(req.body?.message || ""),
      sessionId: req.body?.sessionId,
      shopJwt: req.header("x-shop-jwt") || undefined,
    });
    res.json({ success: true, data: reply });
  } catch (e) {
    res.status(502).json({ success: false, message: (e as Error).message });
  }
});

// Send the already-logged-in owner into the client portal (SSO, 5-minute token).
// Replace requireOwner() with your real auth middleware.
app.get("/admin/chatbot-portal", (req, res) => {
  const owner = (req as unknown as { user?: { email: string; name?: string } }).user;
  if (!owner) return res.status(401).json({ success: false, message: "login required" });
  const url = portalSsoUrl(config, { clientKey: config.clientKey, email: owner.email, name: owner.name, role: "owner" });
  return res.redirect(url);
});

app.get("/api/chatbot-health", async (_req, res) => {
  try { res.json({ success: true, data: await chatbot.health() }); }
  catch (e) { res.status(502).json({ success: false, message: (e as Error).message }); }
});

app.listen(4000, () => console.log("example app on :4000"));
