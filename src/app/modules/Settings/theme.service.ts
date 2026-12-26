/**
 * Resolve one client's widget theme for the public configs: settings colours
 * first, then the HOST site's public site-settings branding (only for
 * site-master clients, fetched inside that client's shop context so another
 * client's site theme can never leak in), then the business-type default.
 */
import { prisma } from "../../../shared/prisma";
import { shopContext } from "../ShopConnector/shopcontext";
import { SettingsService } from "./settings.service";
import { classifySettingsClient } from "./settings.connection";
import { hostThemeFromSiteSettings, resolveWidgetTheme, WidgetTheme } from "./theme";

export async function resolveClientTheme(
  clientKey: string,
  input: { businessType?: unknown; primaryColor?: unknown; accentColor?: unknown; row?: any },
): Promise<WidgetTheme> {
  let row = input.row;
  if (row === undefined && clientKey) {
    row = await (prisma as any).clientConfig.findUnique({ where: { clientKey } }).catch(() => null);
  }
  const businessType = input.businessType ?? row?.businessType ?? row?.config?.businessType;
  let host = { primary: null as string | null, accent: null as string | null };
  try {
    const cls = classifySettingsClient(row ?? null, clientKey || "default");
    if (cls.master === "site") {
      const raw = cls.siteBaseUrl
        ? await shopContext.run({ baseUrl: cls.siteBaseUrl },
            () => SettingsService.getShopPublicRaw(clientKey || undefined))
        : await SettingsService.getShopPublicRaw(clientKey || undefined);
      host = hostThemeFromSiteSettings(raw);
    }
  } catch { /* host theme is best-effort; settings/default still resolve */ }
  return resolveWidgetTheme({
    businessType,
    primaryColor: input.primaryColor,
    accentColor: input.accentColor,
    hostPrimaryColor: host.primary,
    hostAccentColor: host.accent,
  });
}
