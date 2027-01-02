/** V6 — /api/portal/* (P-01..P-05). Knowledge CRUD is mounted inside the
 *  portal at /knowledge and also at top-level /api/knowledge-base. */
import { Router } from "express";
import { KnowledgeBaseRoutes } from "../KnowledgeBase/knowledgebase.controller";
import { PortalMemoryController } from "../KnowledgeBase/memory.controller";
import { principalOf, requirePortal, requirePortalRole } from "./portal.auth";
import { PortalController } from "./portal.controller";
import { Phase4Controller } from "./portal-phase4";
import { portalAnsweringRoutes } from "../Answering/answering.controller";
import { portalOfflineSync } from "../OfflineSync/offline-sync.controller";
import { registerPortalMediaRoutes } from "../Media/media.controller";
import {
  baseUrlOf, channelsStatus, dashboardAudit, dashboardModeration, dashboardQueue,
  decideDashboardQueue, phase5Wrap, restoreDashboardAudit, saveDashboardModeration,
  stockAlertsStatus,
} from "../Channels/phase5-alias";

const router = Router();
// Public (credential-bearing) endpoints.
router.post("/login", PortalController.login);
router.post("/sso", PortalController.sso);
router.post("/invite/accept", PortalController.inviteAccept);
// Everything below needs a portal session bound to one client.
router.use(requirePortal);
router.post("/logout", PortalController.logout);
router.get("/me", PortalController.me);
router.post("/change-password", PortalController.changePassword);
router.post("/users/me/change-password", PortalController.changePassword);
router.get("/dashboard", PortalController.dashboard);
router.get("/usage", PortalController.usage);
router.get("/licence", PortalController.licence);
router.get("/license", PortalController.licence);
router.get("/inbox", Phase4Controller.inbox); // Phase 4 tabs: leads|conversations|unanswered
router.get("/leads", PortalController.leads);
router.get("/leads/export.csv", Phase4Controller.leadsCsv); // before /leads/:id
router.get("/leads/:id", Phase4Controller.lead);
router.patch("/leads/:id", requirePortalRole("staff"), Phase4Controller.patchLead);
router.get("/conversations", PortalController.conversations);
router.get("/conversations/:sessionId", Phase4Controller.conversation);
router.get("/unanswered", PortalController.unanswered);
router.post("/unanswered/:id/faq", requirePortalRole("staff"), Phase4Controller.unansweredFaq);
router.post("/unanswered/:id/answer", requirePortalRole("staff"), Phase4Controller.unansweredAnswer); // answer → approved FAQ + memory, learned
router.delete("/unanswered/:id", requirePortalRole("staff"), Phase4Controller.unansweredDelete); // soft delete, tenant-scoped, audited
router.patch("/unanswered/:id", requirePortalRole("staff"), PortalController.resolveUnanswered);
router.post("/unanswered/:id/suggest-knowledge", requirePortalRole("staff"), PortalController.suggestKnowledge);
router.get("/settings", PortalController.settings);
router.put("/settings", requirePortalRole("staff"), PortalController.updateSettings);
router.patch("/settings", requirePortalRole("staff"), PortalController.updateSettings);
router.get("/channels", phase5Wrap(async (req) =>
  channelsStatus(principalOf(req).clientKey, baseUrlOf(req)))); // Phase 4 shape + checkedAt (Phase 5 live status)
// Phase 5 dashboard aliases (frontend contract; canonical per-rule model
// stays at /api/channels/facebook/moderation/*). Writes need staff+.
router.get("/facebook/comment-moderation", phase5Wrap(async (req) =>
  dashboardModeration(principalOf(req).clientKey)));
router.put("/facebook/comment-moderation", requirePortalRole("staff"), phase5Wrap(async (req) => {
  const p = principalOf(req);
  return saveDashboardModeration(p.clientKey, req.body || {}, { actorType: "portal", actorId: p.userId });
}));
router.patch("/facebook/comment-moderation", requirePortalRole("staff"), phase5Wrap(async (req) => {
  const p = principalOf(req);
  return saveDashboardModeration(p.clientKey, req.body || {}, { actorType: "portal", actorId: p.userId });
}));
router.get("/facebook/comment-moderation/queue", phase5Wrap(async (req) =>
  dashboardQueue(principalOf(req).clientKey, req.query)));
router.post("/facebook/comment-moderation/queue/:id/approve", requirePortalRole("staff"), phase5Wrap(async (req) => {
  const p = principalOf(req);
  return decideDashboardQueue(p.clientKey, String(req.params.id), "approve",
    (req.body || {}).action, { actorType: "portal", actorId: p.userId });
}));
router.post("/facebook/comment-moderation/queue/:id/reject", requirePortalRole("staff"), phase5Wrap(async (req) => {
  const p = principalOf(req);
  return decideDashboardQueue(p.clientKey, String(req.params.id), "reject",
    undefined, { actorType: "portal", actorId: p.userId });
}));
router.get("/facebook/comment-moderation/audit", phase5Wrap(async (req) =>
  dashboardAudit(principalOf(req).clientKey, req.query)));
router.post("/facebook/comment-moderation/audit/:id/restore", requirePortalRole("staff"), phase5Wrap(async (req) => {
  const p = principalOf(req);
  return restoreDashboardAudit(p.clientKey, String(req.params.id),
    { actorType: "portal", actorId: p.userId });
}));
router.get("/stock-alerts/status", phase5Wrap(async (req) =>
  stockAlertsStatus(principalOf(req).clientKey)));
router.post("/channels/facebook/connect", requirePortalRole("staff"), Phase4Controller.facebookConnect);
router.post("/channels/facebook/disconnect", requirePortalRole("staff"), Phase4Controller.facebookDisconnect);
router.post("/channels/facebook/test", requirePortalRole("staff"), Phase4Controller.facebookTest);
router.post("/channels/whatsapp/connect", requirePortalRole("staff"), Phase4Controller.whatsappConnect);
router.post("/channels/whatsapp/disconnect", requirePortalRole("staff"), Phase4Controller.whatsappDisconnect);
router.post("/channels/whatsapp/test", requirePortalRole("staff"), Phase4Controller.whatsappTest);
router.get("/connector-routes", PortalController.connectorRoutes);
router.put("/connector-routes", requirePortalRole("staff"), PortalController.saveConnectorRoutes);
router.patch("/connector-routes", requirePortalRole("staff"), PortalController.saveConnectorRoutes);
router.post("/connector-routes/preset", requirePortalRole("staff"), PortalController.connectorPreset);
router.post("/connector-routes/test", requirePortalRole("staff"), PortalController.connectorRouteTest);
router.get("/settings-registry", PortalController.settingsRegistry);
router.put("/settings-registry", requirePortalRole("staff"), PortalController.updateSettingsRegistry);
router.patch("/settings-registry", requirePortalRole("staff"), PortalController.updateSettingsRegistry);
router.get("/settings-registry/draft", PortalController.registryDraft);
router.put("/settings-registry/draft", requirePortalRole("staff"), PortalController.saveRegistryDraft);
router.post("/settings-registry/draft", requirePortalRole("staff"), PortalController.saveRegistryDraft);
router.delete("/settings-registry/draft", requirePortalRole("staff"), PortalController.clearRegistryDraft);
router.get("/settings-registry/sections/:section", PortalController.settingsSection);
router.put("/settings-registry/sections/:section", requirePortalRole("staff"), PortalController.updateSettingsSection);
router.patch("/settings-registry/sections/:section", requirePortalRole("staff"), PortalController.updateSettingsSection);
router.post("/settings-registry/sections/:section/reset", requirePortalRole("staff"), PortalController.resetSettingsSection);
router.post("/settings-registry/test-email", requirePortalRole("staff"), PortalController.testEmail);
router.get("/settings-registry/email-deliveries", PortalController.emailDeliveries);
router.post("/settings-registry/test-ai", requirePortalRole("staff"), PortalController.testAi);
router.post("/settings-registry/test-channel", requirePortalRole("staff"), PortalController.testChannel);
router.post("/settings-registry/test-webhook", requirePortalRole("staff"), PortalController.testWebhook);
router.get("/memory/storage", PortalController.memoryStorage);
router.post("/memory/sync", requirePortalRole("staff"), PortalMemoryController.sync); // unified-route + website memory sync, no URL needed
router.get("/memory", Phase4Controller.memoryList); // paginated, backend totals (row 53)
router.post("/memory/documents", requirePortalRole("staff"), ...Phase4Controller.uploadDocument);
router.get("/memory/documents", Phase4Controller.documents);
router.post("/memory/documents/:id/reindex", requirePortalRole("staff"), Phase4Controller.reindexDocument);
router.delete("/memory/documents/:id", requirePortalRole("staff"), Phase4Controller.deleteDocument);
router.get("/memory/sources", Phase4Controller.sources);
router.post("/memory/sources", requirePortalRole("staff"), Phase4Controller.createSource);
router.post("/memory/sources/:id/refresh", requirePortalRole("staff"), Phase4Controller.refreshSource);
router.delete("/memory/sources/:id", requirePortalRole("staff"), Phase4Controller.deleteSource);
router.get("/mirror/status", PortalController.mirrorStatus); // Phase 2 mirror (own client)
router.post("/mirror/sync", requirePortalRole("staff"), PortalController.mirrorSync);
router.get("/preset-lines", PortalController.presetLines);
router.put("/preset-lines", requirePortalRole("staff"), PortalController.replacePresetLines);
router.patch("/preset-lines", requirePortalRole("staff"), PortalController.replacePresetLines);
router.post("/preset-lines", requirePortalRole("staff"), PortalController.addPresetLine);
router.post("/preset-lines/reorder", requirePortalRole("staff"), PortalController.reorderPresetLines);
router.post("/preset-lines/reset", requirePortalRole("staff"), PortalController.resetPresetLines);
router.post("/preset-lines/preview", PortalController.previewPresetLines); // Phase 3 simulation, viewer ok
router.post("/preset-lines/tap-test", PortalController.tapTestPresetLine);
router.get("/client-urls", PortalController.clientUrls); // Phase 3 unified URLs
router.put("/client-urls", requirePortalRole("staff"), PortalController.updateClientUrls);
router.patch("/client-urls", requirePortalRole("staff"), PortalController.updateClientUrls);
router.patch("/preset-lines/:presetId", requirePortalRole("staff"), PortalController.updatePresetLine);
router.put("/preset-lines/:presetId", requirePortalRole("staff"), PortalController.updatePresetLine);
router.delete("/preset-lines/:presetId", requirePortalRole("staff"), PortalController.deletePresetLine);
router.get("/install-snippet", PortalController.installSnippet);
router.post("/test-bot", PortalController.testBot); // read-only simulation: viewer allowed
router.post("/offline-sync", requirePortalRole("staff"), portalOfflineSync); // §18.10 offline queue replay (drafts, idempotent)
router.get("/users", requirePortalRole("owner"), PortalController.users);
router.get("/users/password-suggestion", requirePortalRole("owner"), PortalController.passwordSuggestion);
router.post("/users", requirePortalRole("owner"), PortalController.createUser);
router.post("/users/invite", requirePortalRole("owner"), PortalController.inviteUser);
router.post("/users/:id/reset-password", requirePortalRole("owner"), PortalController.resetUserPassword);
router.patch("/users/:id", requirePortalRole("owner"), PortalController.updateUser);
registerPortalMediaRoutes(router); // media library: own client only (viewer reads, staff writes)
router.use(portalAnsweringRoutes()); // answering: FAQ / learning-logs / synonyms / summary (staff writes)
router.use("/knowledge", KnowledgeBaseRoutes);
router.use("/knowledge-base", KnowledgeBaseRoutes);
export const PortalRoutes = router;
