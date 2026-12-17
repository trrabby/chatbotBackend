import { webSearchConfig as envWebSearchConfig } from "../../../config/ai.config";
import { SettingsService } from "../Settings/settings.service";
import { SourceLink } from "../ShopConnector/shopconnector.types";
/** Pluggable web search. With provider=none or no key it returns [] gracefully.
 *  V3.2: provider + API key come from RESOLVED settings (shop SiteSettings
 *  secret keys > chatbot DB overrides > .env); the API URL stays .env-only. */
export async function webSearch(query: string, limit = 5): Promise<SourceLink[]> {
  const webSearchConfig = await SettingsService.getWebSearchConfig().catch(() => envWebSearchConfig);
  try {
    if (webSearchConfig.provider === "tavily" && webSearchConfig.apiKey) {
      const r = await fetch("https://api.tavily.com/search", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ api_key: webSearchConfig.apiKey, query, max_results: limit }) });
      if (!r.ok) return []; const j: any = await r.json();
      return (j.results || []).map((x: any) => ({ title: x.title, url: x.url, snippet: x.content }));
    }
    if (webSearchConfig.provider === "brave" && webSearchConfig.apiKey) {
      const r = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`,
        { headers: { accept: "application/json", "x-subscription-token": webSearchConfig.apiKey } });
      if (!r.ok) return []; const j: any = await r.json();
      return (j?.web?.results || []).map((x: any) => ({ title: x.title, url: x.url, snippet: x.description }));
    }
  } catch { /* fall through */ }
  return [];
}
