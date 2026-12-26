/**
 * SHOP PATCH (optional) — server-to-server chatbot config endpoint.
 * Add this file as: src/app/modules/SiteSettings/setting.chatbot-config.ts
 * and mount the route as shown in SHOP-PATCH.md.
 *
 * GET /site-settings/chatbot-config returns ALL chatbot_* settings —
 * including the decrypted secret values — via SiteSettingsService.getMany
 * (which decrypts secrets server-side, exactly like the shop's own
 * Design/ai.client.ts reads ai_* settings).
 *
 * It is guarded ONLY by the shared-secret header:
 *   x-chatbot-config-secret: <CHATBOT_CONFIG_SECRET from the shop .env>
 * If CHATBOT_CONFIG_SECRET is not set in the shop .env, the endpoint is
 * disabled and answers 404, so it can never be reached by accident.
 * It is NOT behind the shop's user JWT auth on purpose: the caller is the
 * chatbot server, not a browser. Never call this endpoint from a frontend.
 */
import { timingSafeEqual } from "crypto";
import httpStatus from "http-status";
import AppError from "../../errors/AppError";
import catchAsync from "../../../shared/catchAsync";
import sendResponse from "../../utils/sendResponse";
import { SiteSettingsService } from "./setting.service";

export const CHATBOT_SETTING_KEYS = [
  "chatbot_show",
  "chatbot_backend_url",
  "chatbot_title",
  "chatbot_greeting",
  "chatbot_primary_color",
  "chatbot_accent_color",
  "chatbot_default_language",
  "chatbot_ai_provider",
  "chatbot_ai_model",
  "chatbot_ai_api_key",
  "chatbot_ai_base_url",
  "chatbot_web_search_provider",
  "chatbot_web_search_api_key",
  // V4.7: the owner's additional AI instructions (SOP addendum) — a
  // server-only setting, served to the chatbot through this endpoint.
  "chatbot_ai_instructions",
  // V5.0 (optional): embedding-model override for the product knowledge
  // index. Harmless when the shop registry has no such def — the key is
  // simply absent and the chatbot derives the model from the provider.
  "chatbot_embedding_model",
];

const secretMatches = (given: string, expected: string): boolean => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

export const getChatbotConfig = catchAsync(async (req, res) => {
  const expected = process.env.CHATBOT_CONFIG_SECRET || "";
  if (!expected) {
    // Endpoint disabled: behave as if the route does not exist.
    throw new AppError(httpStatus.NOT_FOUND, "Not found");
  }
  const given = String(req.header("x-chatbot-config-secret") || "");
  if (!given || !secretMatches(given, expected)) {
    throw new AppError(httpStatus.FORBIDDEN, "Forbidden");
  }
  const data = await SiteSettingsService.getMany([...CHATBOT_SETTING_KEYS]);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: "Chatbot config fetched successfully",
    data,
  });
});
