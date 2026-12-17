/**
 * V4 Facebook/Messenger channel config — everything from .env, nothing
 * hardcoded, so the same build can be pointed at any shop's Facebook Page.
 * The channel is INERT until at least FB_PAGE_ID + FB_PAGE_ACCESS_TOKEN
 * are set (see isFbConfigured): routes still mount, webhooks still answer
 * 200, but no Graph calls are made and no events are processed for real.
 */
export const fbConfig = {
  pageId: process.env.FB_PAGE_ID || "",
  pageAccessToken: process.env.FB_PAGE_ACCESS_TOKEN || "",
  appSecret: process.env.FB_APP_SECRET || "",
  webhookVerifyToken: process.env.FB_WEBHOOK_VERIFY_TOKEN || "",
  graphBaseUrl: (process.env.FB_GRAPH_BASE_URL || "https://graph.facebook.com/v21.0").replace(/\/+$/, ""),
  /** Public comment → private reply invitations (Messenger private replies). */
  autoReplyEnabled: process.env.FB_AUTO_REPLY_ENABLED !== "false", // V5.5 default true; false = no comment replies at all
  /** Real guest orders through the shop API; off = lead + phone-confirm fallback. */
  messengerOrdersEnabled: process.env.MESSENGER_ORDER_ENABLED === "true",
};

/** V5.5 fail closed: app secret + verify token are required, else forged webhooks could be processed. */
export function isFbConfigured(): boolean {
  return !!(fbConfig.pageId && fbConfig.pageAccessToken && fbConfig.appSecret && fbConfig.webhookVerifyToken);
}
export const fbMissingConfig = (): string[] => [
  ...(!fbConfig.pageId ? ["FB_PAGE_ID"] : []), ...(!fbConfig.pageAccessToken ? ["FB_PAGE_ACCESS_TOKEN"] : []),
  ...(!fbConfig.appSecret ? ["FB_APP_SECRET"] : []), ...(!fbConfig.webhookVerifyToken ? ["FB_WEBHOOK_VERIFY_TOKEN"] : []),
];
