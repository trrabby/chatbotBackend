/**
 * Next.js (App Router) example — app/api/chatbot-portal/route.ts
 *   npm install @webcraft/chatbot-server
 * Env (server only, never NEXT_PUBLIC_): CHATBOT_BASE_URL (backend),
 * CHATBOT_FRONTEND_URL (portal, for SSO), CHATBOT_CLIENT_KEY (public
 * clientID), CHATBOT_CLIENT_SECRET, PORTAL_SSO_SECRET.
 * Replace getCurrentOwner() with your real session check.
 */
import { NextResponse } from "next/server";
import { chatbotConfigFromEnv, createChatbotClient, portalSsoUrl } from "@webcraft/chatbot-server";

async function getCurrentOwner(): Promise<{ email: string; name?: string } | null> {
  // TODO: read your session cookie / auth library here.
  return null;
}

export async function GET() {
  const owner = await getCurrentOwner();
  if (!owner) return NextResponse.json({ success: false, message: "login required" }, { status: 401 });
  const config = chatbotConfigFromEnv();
  const url = portalSsoUrl(config, { clientKey: config.clientKey, email: owner.email, name: owner.name, role: "owner" });
  return NextResponse.redirect(url);
}

export async function POST(req: Request) {
  const { message, sessionId } = (await req.json().catch(() => ({}))) as { message?: string; sessionId?: string };
  const chatbot = createChatbotClient(chatbotConfigFromEnv());
  try {
    const reply = await chatbot.sendMessage({ message: String(message || ""), sessionId });
    return NextResponse.json({ success: true, data: reply });
  } catch (e) {
    return NextResponse.json({ success: false, message: (e as Error).message }, { status: 502 });
  }
}
