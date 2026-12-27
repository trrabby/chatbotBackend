import { Request, Response } from "express";
import { detectLanguage, Lang } from "../Language/language";
import { menuFor } from "../Menu/menu";
import { noteWidgetVersion } from "../Developer/dev.service";
import { SettingsService } from "../Settings/settings.service";
import { LicenseService } from "./license.service";
import { prisma } from "../../../shared/prisma";
import { effectiveBusinessType, publicPresetLines } from "../Presets/preset-lines";
import { resolveClientPresetLines } from "../Presets/platform-presets";
import { loadConnectorRoutes } from "../Connector/connector.routes-config";
import { clientUrlValues } from "../Presets/client-urls";
import { resolveClientTheme } from "../Settings/theme.service";
// Public config the widget calls before rendering: renders nothing if disabled.
export const LicenseController = {
  publicConfig: async (req: Request, res: Response) => {
    const clientKey = String(req.query.clientKey || req.header("x-chatbot-client-key") || "");
    if (req.query.wv) void noteWidgetVersion(clientKey, String(req.query.wv));   // V5.4: which widget build is this shop running?
    const d = await LicenseService.isChatbotEnabled(clientKey);
    const image = await LicenseService.isFeatureEnabled(clientKey, "chatbotImageSearch");
    const returns = await LicenseService.isFeatureEnabled(clientKey, "chatbotReturns");
    const stockAlerts = await LicenseService.isFeatureEnabled(clientKey, "chatbotStockAlerts");
    // V4 sub-features
    const shopping = await LicenseService.isFeatureEnabled(clientKey, "chatbotShopping");
    const gift = await LicenseService.isFeatureEnabled(clientKey, "chatbotGift");
    const messenger = await LicenseService.isFeatureEnabled(clientKey, "chatbotMessenger");
    const lang: Lang = String(req.query.lang || "") === "bn" ? "bn" : detectLanguage(String(req.query.lang || ""));
    // V3.2: resolved shop settings ride along (public keys only — never
    // secrets); chatbot_show=false disables the widget just like a licence off.
    const pub = await SettingsService.getPublicConfig(clientKey).catch(() => null);   // V5.4: per-client overrides
    const resolved = await SettingsService.getResolved(clientKey).catch(() => null);
    const eff = await LicenseService.getEffective(clientKey).catch(() => null);
    const pol = eff?.policy;
    const locked = eff?.mode === "LOCKED";
    const maintenance = !!pol?.maintenanceMode;
    const noticeLang = pol?.noticeLanguage || lang;
    const showNotice = pol ? pol.showLicenseNoticeOnFrontend : true;
    const licenceState = {
      mode: eff?.mode || (d.enabled ? "LICENSED" : "LOCKED"), status: eff?.status || d.status, locked, maintenance,
      lockBehaviour: pol?.lockBehaviour || "FULL_LOCK", provisional: !!pol?.provisional, provisionalValidUntil: pol?.provisionalValidUntil || null,
      pastDue: eff?.status === "PAST_DUE",
      notice: (locked || maintenance) ? {
        show: showNotice,
        title: showNotice ? (pol?.licenseNoticeTitle || (maintenance ? (noticeLang === "bn" ? "রক্ষণাবেক্ষণ চলছে" : "Maintenance in progress") : (noticeLang === "bn" ? "সেবাটি সাময়িকভাবে বন্ধ আছে" : "This service is temporarily unavailable"))) : (noticeLang === "bn" ? "সেবাটি সাময়িকভাবে বন্ধ আছে" : "This service is temporarily unavailable"),
        message: showNotice ? (pol?.licenseNoticeMessage || (maintenance ? pol?.maintenanceMessage : null) || (noticeLang === "bn" ? "অনুগ্রহ করে ওয়েবসাইট সেবা প্রদানকারী WebCraft-এর সাথে যোগাযোগ করুন" : "Please contact website service provider WebCraft")) : (noticeLang === "bn" ? "অনুগ্রহ করে পরে আবার চেষ্টা করুন।" : "Please try again later."),
        language: noticeLang, renewalUrl: showNotice ? pol?.renewalUrl || null : null,
        supportContact: showNotice ? pol?.supportContactOverride || null : null,
        contactLabel: "Please contact website service provider WebCraft", contactUrl: "https://webcraft.com.bd",
      } : (pol?.provisional ? { show: true, title: noticeLang === "bn" ? "নবায়ন পর্যালোচনাধীন" : "Renewal under review", message: noticeLang === "bn" ? "আপনার নবায়ন পর্যালোচনাধীন আছে; সেবা চালু আছে।" : "Your renewal is under review; the service stays on.", language: noticeLang, renewalUrl: pol.renewalUrl, supportContact: pol.supportContactOverride, contactLabel: "Please contact website service provider WebCraft", contactUrl: "https://webcraft.com.bd" } : null),
      showPoweredByBranding: pol ? pol.showPoweredByBranding : true,
      isUnlicensedFeaturesHidden: !!pol?.isUnlicensedFeaturesHidden,
    };
    const enabled = d.enabled && (pub ? pub.show : true);
    const menuEnabled = enabled && (resolved ? resolved.menuEnabled !== false : true);
    // Orbit/preset round: per-client preset lines (enabled only). Saved
    // presets win; unset falls back to businessType-seeded defaults; an
    // explicitly saved [] means no presets. quickReplies (chat start,
    // older widgets) derive from send-query/lead presets.
    const clientRow: any = clientKey
      ? await (prisma as any).clientConfig.findUnique({ where: { clientKey } }).catch(() => null) : null;
    const routesCfg: any = clientKey ? await loadConnectorRoutes(clientKey).catch(() => null) : null;
    /* Per-type platform defaults: own saved set > platform set for the
     * effective business type > classified legacy global > seeded
     * defaults. Source reported is the real layer (client/platform/
     * default), not a blanket "client" for any DB row. */
    const presets = await resolveClientPresetLines({
      clientKey: clientKey || undefined,
      businessType: effectiveBusinessType({
        businessType: clientRow?.businessType || clientRow?.config?.businessType,
        connectorPreset: routesCfg?.preset, name: clientRow?.shopName,
        domain: (clientRow?.allowedDomains || [])[0] || clientRow?.config?.domain,
      }),
      configSettings: clientRow?.config?.settings,
      resolvedPresetLines: resolved?.presetLines,
      resolvedSource: resolved?.sources?.chatbot_preset_lines,
    });
    // Phase 3: {websiteUrl}-style placeholder urls resolve against the
    // client's editable URLs (unresolved -> site-relative remainder).
    const urlValues = clientKey ? await clientUrlValues(clientKey, clientRow || undefined) : {};
    const presetLines = enabled ? publicPresetLines(presets.presetLines, lang, urlValues) : [];
    const presetQuick = presetLines.filter((l) => l.action !== "open-link").map((l) => l.label);
    // Widget theme: per-client/settings colours > host site branding >
    // business-type default (school green/blue, WebCraft plum/pink). The
    // embed icon/header/footer all adopt this pair.
    const theme = await resolveClientTheme(clientKey, {
      businessType: presets.businessType, primaryColor: pub?.primaryColor,
      accentColor: pub?.accentColor, row: clientRow,
    }).catch(() => null);
    res.json({ success: true, data: { enabled, licenceState, showWidget: enabled || locked || maintenance, reason: !d.enabled ? d.reason : (pub && !pub.show ? "chatbot_show=false in settings" : undefined),
      show: pub?.show ?? true, title: pub?.title || undefined, greeting: pub?.greeting || undefined,
      primaryColor: theme?.primary || pub?.primaryColor || undefined,
      accentColor: theme?.accent || pub?.accentColor || undefined,
      theme: theme || undefined,
      defaultLanguage: pub?.defaultLanguage || undefined,
      backendUrl: pub?.backendUrl || undefined,
      imageSearchEnabled: enabled && image.enabled,
      returnsEnabled: enabled && returns.enabled,
      stockAlertsEnabled: enabled && stockAlerts.enabled,
      // V4
      shoppingEnabled: enabled && shopping.enabled,
      giftEnabled: enabled && gift.enabled,
      messengerEnabled: enabled && messenger.enabled,
      menu: menuEnabled && presets.businessType === "ecommerce" ? menuFor(lang) : [],
      presetLines, presetLinesSource: presets.source, businessType: presets.businessType,
      // Phase 3 integration: the resolved client URLs ride along so the
      // frontend own-widget / fallback chat resolves {websiteUrl} /
      // {siteUrl} chips against the CURRENT dashboard values on every
      // open (presetLines[].url is already resolved server-side too).
      // Canonical fields + frontend aliases, one shape both sides.
      clientUrls: {
        websiteUrl: urlValues.websiteUrl || null,
        siteBaseUrl: urlValues.siteBaseUrl || null,
        backendBaseUrl: urlValues.backendBaseUrl || null,
        publicApiBase: urlValues.publicApiBase || null,
        siteUrl: urlValues.websiteUrl || urlValues.siteBaseUrl || null,
        apiBase: urlValues.publicApiBase || null,
      },
      /* Project-wise only: quick messages derive from this client's
         preset lines (settings / business-type set). No generic
         e-commerce fallback — an explicitly cleared preset list, or
         open-link-only presets, means no quick replies. */
      quickReplies: presetQuick,
      quickRepliesBn: publicPresetLines(presets.presetLines, "bn", urlValues).filter((l) => l.action !== "open-link").map((l) => l.label),
      quickRepliesEn: publicPresetLines(presets.presetLines, "en", urlValues).filter((l) => l.action !== "open-link").map((l) => l.label) } });
  },
};
