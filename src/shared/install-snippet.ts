/**
 * Phase 4 (checklist row 6) — THE canonical install snippet generator.
 * Single source for Owner Console, Client Portal dashboard/install page and
 * the own-client seed. The embed widget (widget/embed-entry.tsx) auto-mounts
 * from `data-chatbot-key` + `data-api-url`; every snippet produced anywhere
 * MUST carry both attributes or a copied snippet silently does nothing.
 * apiUrl includes the `/api` suffix because ChatWidget appends `/chat/...`.
 */
export interface InstallSnippet {
  clientKey: string;
  clientId: string; // public clientID == clientKey (frontend naming)
  apiUrl: string;
  snippet: string; // copyable one-liner (== script)
  script: string;
  react: string;
  env: string;
  note: string;
}

const cleanBase = (baseUrl: string): string => String(baseUrl || "").replace(/\/+$/, "");
const attr = (v: string): string => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;");

export function buildInstallSnippet(clientKey: string, baseUrl: string): InstallSnippet {
  const base = cleanBase(baseUrl);
  const apiUrl = `${base}/api`;
  const script = `<script src="${attr(base)}/embed/widget.js" data-chatbot-key="${attr(clientKey)}" data-api-url="${attr(apiUrl)}" async></script>`;
  return {
    clientKey,
    clientId: clientKey,
    apiUrl,
    snippet: script,
    script,
    react: `<ChatbotEmbed clientKey="${clientKey}" apiUrl="${apiUrl}" />`,
    env: `NEXT_PUBLIC_CHATBOT_KEY=${clientKey}\nNEXT_PUBLIC_CHATBOT_API_URL=${apiUrl}`,
    note: "Add your website domain to the allowlist (provisioning/portal) before going live, or the widget will be refused on unlisted domains.",
  };
}

/** String form for legacy callers that store/return just the snippet. */
export const installSnippetString = (clientKey: string, baseUrl: string): string =>
  buildInstallSnippet(clientKey, baseUrl).snippet;
