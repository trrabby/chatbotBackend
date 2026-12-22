import { Router } from "express";
import { InternalLicenseRoutes } from "../modules/License/license.sync";
import { DeveloperRoutes, AdminCatalogRoutes } from "../modules/Developer/dev.route";
import { AdminRoutes } from "../modules/Admin/admin.route";
import { ChatRoutes } from "../modules/Chat/chat.route";
import { AdminExportRoutes } from "../modules/Exports/exports.route";
import { FacebookRoutes } from "../modules/Facebook/facebook.route";
import { ImageSearchRoutes } from "../modules/ImageSearch/imagesearch.route";
import { KnowledgeRoutes } from "../modules/Knowledge/knowledge.route";
import { KnowledgeBaseRoutes } from "../modules/KnowledgeBase/knowledgebase.controller";
import { DeveloperMemoryRoutes } from "../modules/KnowledgeBase/memory.controller";
import { AdminLeadRoutes } from "../modules/Leads/leads.route";
import { LicenseRoutes } from "../modules/License/license.route";
import { PlatformRoutes } from "../modules/Platform/platform.route";
import { publicClientGuard } from "../modules/Platform/public.guard";
import { PortalRoutes } from "../modules/Portal/portal.route";
import { StockAdminRoutes, StockChatRoutes } from "../modules/StockAlerts/stockalerts.route";
import { ProductIndexAdminRoutes } from "../modules/ProductIndex/productindex.route";
import { PublicConfigRoutes, SettingsAdminRoutes } from "../modules/Settings/settings.route";
import { SetupRoutes } from "../modules/Setup/setup.route";
import { ChannelsRoutes } from "../modules/Channels/channels.route";
import { ConnectorRoutes } from "../modules/Connector/connector.route";
import { FeedbackRoutes } from "../modules/Answering/answering.controller";
import { PushRoutes } from "../modules/Push/push.route";
const router = Router();
// V6 T-03: every public, clientKey-bearing surface passes the domain
// allowlist + rate-limit guard first (webhooks/admin/portal/platform have
// their own auth and are not domain-bound).
router.use("/config", publicClientGuard, PublicConfigRoutes); // GET /api/config (V3.2) - public resolved settings, never secrets
router.use("/setup", SetupRoutes); // GET /api/setup/status (V4.2) - live setup checklist, never secrets
router.use("/chat", publicClientGuard, ChatRoutes);
router.use("/chat", ImageSearchRoutes); // POST /api/chat/image-search (V2) — guard already ran above for /chat/*
router.use("/knowledge", publicClientGuard, KnowledgeRoutes);
router.use("/license", publicClientGuard, LicenseRoutes);
router.use("/chat", FeedbackRoutes); // POST /api/chat/feedback (thumbs → learning accuracy) — guard already ran above
router.use("/chat", StockChatRoutes); // POST /api/chat/stock-alerts (V3) — guard already ran above
router.use("/internal", InternalLicenseRoutes); // V5.4: POST /api/internal/license-sync (WebCraft → chatbot licence push, same contract as the store)
router.use("/portal", PortalRoutes); // V6 P-01..P-05: client portal (login/SSO/dashboard/leads/conversations/unanswered/settings/knowledge/test-bot/channels)
router.use("/knowledge-base", KnowledgeBaseRoutes); // V6 K-01: same portal-authenticated KB CRUD (also at /portal/knowledge)
router.use("/platform", PlatformRoutes); // V6 W-01/W-03: WebCraft provisioning + reporting (licence-key auth)
router.use("/internal", PlatformRoutes); // V7 alias: docs/WebCraft call /api/internal/provision|report (same handlers/auth)
router.use("/dev/memory", DeveloperMemoryRoutes); // memory module: all-clients memory, DEVELOPER auth only
router.use("/admin/memory", DeveloperMemoryRoutes); // DEPRECATED alias of /dev/memory (kept for contract compat) — still developer-only, service key refused
router.use("/dev", DeveloperRoutes); // V5.4: developer login + client/feature/settings console (licence read-only for WebCraft-managed, V6 W-04)
router.use("/admin", AdminRoutes);
router.use("/admin", AdminCatalogRoutes); // GET /api/admin/settings/catalog (V5.4) — before /settings so it is not shadowed
router.use("/admin", SettingsAdminRoutes); // GET/POST /api/admin/settings (V3.2)
router.use("/admin", StockAdminRoutes); // GET/POST /api/admin/stock-alerts[/check] (V3)
router.use("/admin", AdminLeadRoutes); // GET/PATCH /api/admin/leads (V4)
router.use("/admin", AdminExportRoutes); // GET /api/admin/exports/* (V4)
router.use("/admin", ProductIndexAdminRoutes); // GET/POST /api/admin/product-index/* (V5.0)
router.use("/facebook", FacebookRoutes); // GET/POST /api/facebook/webhook (V4) - inert when unconfigured
router.use("/channels", ChannelsRoutes); // V6 per-client Facebook/WhatsApp
router.use("/connector", ConnectorRoutes);
router.use("/push", PushRoutes); // dashboard bell: config/subscribe/unsubscribe (click-only enable) // V6 generic REST connector
export const ApiRoutes = router;
