/** V6 — /api/portal/* (P-01..P-05). Knowledge CRUD is mounted inside the
 *  portal at /knowledge and also at top-level /api/knowledge-base. */
import { Router } from "express";
import { KnowledgeBaseRoutes } from "../KnowledgeBase/knowledgebase.controller";
import { requirePortal, requirePortalRole } from "./portal.auth";
import { PortalController } from "./portal.controller";
import { portalAnsweringRoutes } from "../Answering/answering.controller";
import { portalOfflineSync } from "../OfflineSync/offline-sync.controller";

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
router.get("/leads", PortalController.leads);
router.patch("/leads/:id", requirePortalRole("staff"), PortalController.updateLead);
router.get("/conversations", PortalController.conversations);
router.get("/conversations/:id", PortalController.conversation);
router.get("/unanswered", PortalController.unanswered);
router.patch("/unanswered/:id", requirePortalRole("staff"), PortalController.resolveUnanswered);
router.post("/unanswered/:id/suggest-knowledge", requirePortalRole("staff"), PortalController.suggestKnowledge);
router.get("/settings", PortalController.settings);
router.put("/settings", requirePortalRole("staff"), PortalController.updateSettings);
router.patch("/settings", requirePortalRole("staff"), PortalController.updateSettings);
router.get("/channels", PortalController.channels);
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
router.post("/settings-registry/test-ai", requirePortalRole("staff"), PortalController.testAi);
router.post("/settings-registry/test-channel", requirePortalRole("staff"), PortalController.testChannel);
router.post("/settings-registry/test-webhook", requirePortalRole("staff"), PortalController.testWebhook);
router.get("/memory/storage", PortalController.memoryStorage);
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
router.use(portalAnsweringRoutes()); // answering: FAQ / learning-logs / synonyms / summary (staff writes)
router.use("/knowledge", KnowledgeBaseRoutes);
router.use("/knowledge-base", KnowledgeBaseRoutes);
export const PortalRoutes = router;
