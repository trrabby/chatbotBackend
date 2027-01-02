import { Router } from "express";
import { DevController, requireDeveloper } from "./dev.controller";
import { OwnerUpdateController } from "./owner-update.controller";
import { registerOwnerAnsweringRoutes } from "../Answering/answering.controller";
import { inbox as inboxFor, unansweredToFaq, getLead, patchLead, conversationThread } from "../Portal/portal-phase4";
import { answerUnansweredQuestion, deleteUnansweredQuestion, listUnansweredQueue } from "../Answering/unanswered-learn";
import { ownerOfflineSync } from "../OfflineSync/offline-sync.controller";
import { registerOwnerMediaRoutes } from "../Media/media.controller";
import {
  baseUrlOf, channelsStatus, dashboardAudit, dashboardModeration, dashboardQueue,
  decideDashboardQueue, phase5Wrap, resolveClientKey, restoreDashboardAudit,
  saveDashboardModeration, stockAlertsStatus,
} from "../Channels/phase5-alias";
const router = Router();
router.post("/login", DevController.login);                       // the only public route
router.use(requireDeveloper);                                     // everything below needs a valid developer session
router.get("/me", DevController.me);
router.post("/logout", DevController.logout);
router.get("/catalog", DevController.catalog);
router.get("/clients", DevController.listClients);
router.post("/clients", DevController.createClient);
router.patch("/clients/:id", DevController.updateClient);
router.delete("/clients/:id", DevController.deleteClient);
router.post("/clients/:id/rotate-key", DevController.rotateKey); // legacy: rotates public clientID (breaks embeds) — prefer secret rotate
router.post("/clients/:id/secret/rotate", DevController.rotateSecret);
router.post("/clients/:id/rotate-secret", DevController.rotateSecret);
router.post("/clients/:id/secret/revoke", DevController.revokeSecret);
router.post("/clients/:id/revoke-secret", DevController.revokeSecret);
router.put("/clients/:id/settings", DevController.setSettings);
router.post("/clients/:id/break-glass-pause", DevController.breakGlassPause); // V6 W-04
router.post("/clients/:id/break-glass-resume", DevController.breakGlassResume);
router.get("/system", DevController.system);
router.get("/audit", DevController.audit);
// Owner update 17 Dec: portal preset users, connector routes, registry, storage
router.post("/portal-password-suggestion", OwnerUpdateController.passwordSuggestion);
router.get("/portal-password-suggestion", OwnerUpdateController.passwordSuggestion);
router.get("/clients/:id/portal-users/password-suggestion", OwnerUpdateController.clientPasswordSuggestion);
router.get("/clients/:id/portal-users", OwnerUpdateController.listPortalUsers);
router.post("/clients/:id/portal-users", OwnerUpdateController.createPortalUser);
router.post("/clients/:id/portal-users/:userId/reset-password", OwnerUpdateController.resetPortalUserPassword);
router.get("/clients/:id/connector-routes", OwnerUpdateController.getConnectorRoutes);
router.put("/clients/:id/connector-routes", OwnerUpdateController.saveConnectorRoutes);
router.patch("/clients/:id/connector-routes", OwnerUpdateController.saveConnectorRoutes);
router.post("/clients/:id/connector-routes/preset", OwnerUpdateController.applyConnectorPreset);
router.post("/clients/:id/connector-routes/test", OwnerUpdateController.testConnectorRoute);
router.get("/clients/:id/memory/storage", OwnerUpdateController.memoryStorage);
router.get("/settings-registry", OwnerUpdateController.getRegistry);
router.put("/settings-registry", OwnerUpdateController.updateRegistry);
router.patch("/settings-registry", OwnerUpdateController.updateRegistry);
router.get("/settings-registry/draft", OwnerUpdateController.getDraft);
router.put("/settings-registry/draft", OwnerUpdateController.saveDraft);
router.post("/settings-registry/draft", OwnerUpdateController.saveDraft);
router.delete("/settings-registry/draft", OwnerUpdateController.clearDraft);
router.get("/clients/:id/settings-registry", OwnerUpdateController.getClientRegistry);
router.put("/clients/:id/settings-registry", OwnerUpdateController.updateClientRegistry);
router.patch("/clients/:id/settings-registry", OwnerUpdateController.updateClientRegistry);
router.get("/clients/:id/settings-registry/draft", OwnerUpdateController.getClientDraft);
router.put("/clients/:id/settings-registry/draft", OwnerUpdateController.saveClientDraft);
router.post("/clients/:id/settings-registry/draft", OwnerUpdateController.saveClientDraft);
router.delete("/clients/:id/settings-registry/draft", OwnerUpdateController.clearClientDraft);
// Settings/email round: per-section load/save/reset + classified tests + own client
router.get("/settings-registry/sections/:section", OwnerUpdateController.getSection);
router.put("/settings-registry/sections/:section", OwnerUpdateController.updateSection);
router.patch("/settings-registry/sections/:section", OwnerUpdateController.updateSection);
router.post("/settings-registry/sections/:section/reset", OwnerUpdateController.resetSection);
router.post("/settings-registry/reset", OwnerUpdateController.resetRegistry);
router.post("/settings-registry/test-email", OwnerUpdateController.testEmail);
router.post("/settings-registry/test-ai", OwnerUpdateController.testAi);
router.post("/settings-registry/test-webhook", OwnerUpdateController.testWebhook);
router.get("/settings-registry/email-status", OwnerUpdateController.emailStatus);
router.get("/settings-registry/email-deliveries", OwnerUpdateController.emailDeliveries);
router.get("/clients/:id/settings-registry/sections/:section", OwnerUpdateController.getClientSection);
router.put("/clients/:id/settings-registry/sections/:section", OwnerUpdateController.updateClientSection);
router.patch("/clients/:id/settings-registry/sections/:section", OwnerUpdateController.updateClientSection);
router.post("/clients/:id/settings-registry/sections/:section/reset", OwnerUpdateController.resetClientSection);
router.post("/clients/:id/settings-registry/test-email", OwnerUpdateController.testClientEmail);
router.post("/clients/:id/settings-registry/test-ai", OwnerUpdateController.testClientAi);
router.post("/clients/:id/settings-registry/test-channel", OwnerUpdateController.testClientChannel);
router.post("/clients/:id/settings-registry/test-webhook", OwnerUpdateController.testClientWebhook);
router.get("/clients/:id/preset-lines", OwnerUpdateController.getPresetLines);
router.put("/clients/:id/preset-lines", OwnerUpdateController.replacePresetLines);
router.patch("/clients/:id/preset-lines", OwnerUpdateController.replacePresetLines);
router.post("/clients/:id/preset-lines", OwnerUpdateController.addPresetLine);
router.post("/clients/:id/preset-lines/reorder", OwnerUpdateController.reorderPresetLines);
router.post("/clients/:id/preset-lines/reset", OwnerUpdateController.resetPresetLines);
router.post("/clients/:id/preset-lines/preview", OwnerUpdateController.previewPresetLines); // Phase 3 simulation
router.post("/clients/:id/preset-lines/tap-test", OwnerUpdateController.tapTestPresetLine);
router.get("/clients/:id/client-urls", OwnerUpdateController.getClientUrls); // Phase 3 unified URLs
router.put("/clients/:id/client-urls", OwnerUpdateController.updateClientUrls);
router.patch("/clients/:id/client-urls", OwnerUpdateController.updateClientUrls);
router.patch("/clients/:id/preset-lines/:presetId", OwnerUpdateController.updatePresetLine);
router.put("/clients/:id/preset-lines/:presetId", OwnerUpdateController.updatePresetLine);
router.delete("/clients/:id/preset-lines/:presetId", OwnerUpdateController.deletePresetLine);
// Phase 5 dashboard aliases, owner per-client mirror of the portal scope
// (:id = ClientConfig id or clientKey, existing convention).
router.get("/clients/:id/channels", phase5Wrap(async (req) =>
  channelsStatus(await resolveClientKey(String(req.params.id)), baseUrlOf(req))));
router.get("/clients/:id/facebook/comment-moderation", phase5Wrap(async (req) =>
  dashboardModeration(await resolveClientKey(String(req.params.id)))));
router.put("/clients/:id/facebook/comment-moderation", phase5Wrap(async (req) =>
  saveDashboardModeration(await resolveClientKey(String(req.params.id)), req.body || {},
    { actorType: "owner", actorId: "owner" })));
router.patch("/clients/:id/facebook/comment-moderation", phase5Wrap(async (req) =>
  saveDashboardModeration(await resolveClientKey(String(req.params.id)), req.body || {},
    { actorType: "owner", actorId: "owner" })));
router.get("/clients/:id/facebook/comment-moderation/queue", phase5Wrap(async (req) =>
  dashboardQueue(await resolveClientKey(String(req.params.id)), req.query)));
router.post("/clients/:id/facebook/comment-moderation/queue/:itemId/approve", phase5Wrap(async (req) =>
  decideDashboardQueue(await resolveClientKey(String(req.params.id)),
    String(req.params.itemId), "approve", (req.body || {}).action,
    { actorType: "owner", actorId: "owner" })));
router.post("/clients/:id/facebook/comment-moderation/queue/:itemId/reject", phase5Wrap(async (req) =>
  decideDashboardQueue(await resolveClientKey(String(req.params.id)),
    String(req.params.itemId), "reject", undefined,
    { actorType: "owner", actorId: "owner" })));
router.get("/clients/:id/facebook/comment-moderation/audit", phase5Wrap(async (req) =>
  dashboardAudit(await resolveClientKey(String(req.params.id)), req.query)));
router.post("/clients/:id/facebook/comment-moderation/audit/:itemId/restore", phase5Wrap(async (req) =>
  restoreDashboardAudit(await resolveClientKey(String(req.params.id)),
    String(req.params.itemId), { actorType: "owner", actorId: "owner" })));
router.get("/clients/:id/stock-alerts/status", phase5Wrap(async (req) =>
  stockAlertsStatus(await resolveClientKey(String(req.params.id)))));
// Learning inbox (owner per-client mirror of portal): leads /
// conversations / unanswered queue; answering an unanswered question
// with approve:true saves an APPROVED FAQ the bot uses next time.
router.get("/clients/:id/inbox", phase5Wrap(async (req) =>
  inboxFor(await resolveClientKey(String(req.params.id)), req.query)));
router.get("/clients/:id/leads/:leadId", phase5Wrap(async (req) =>
  getLead(await resolveClientKey(String(req.params.id)), String(req.params.leadId))));
router.patch("/clients/:id/leads/:leadId", phase5Wrap(async (req) =>
  patchLead(await resolveClientKey(String(req.params.id)), String(req.params.leadId),
    req.body || {}, { userId: "owner", ip: req.ip })));
router.get("/clients/:id/conversations/:sessionId", phase5Wrap(async (req) =>
  conversationThread(await resolveClientKey(String(req.params.id)), String(req.params.sessionId))));
router.get("/clients/:id/unanswered", phase5Wrap(async (req) =>
  listUnansweredQueue(await resolveClientKey(String(req.params.id)), req.query)));
router.post("/clients/:id/unanswered/:uid/answer", phase5Wrap(async (req) =>
  answerUnansweredQuestion(await resolveClientKey(String(req.params.id)), String(req.params.uid),
    req.body || {}, { actorId: "owner", actorType: "owner", label: "owner", ip: req.ip })));
router.post("/clients/:id/unanswered/:uid/faq", phase5Wrap(async (req) =>
  unansweredToFaq(await resolveClientKey(String(req.params.id)), String(req.params.uid),
    req.body || {}, { userId: "owner", email: "owner", ip: req.ip })));
// Delete a queue row (soft delete, tenant-scoped, audited). The list
// above supports ?view=tree and ?questionOnly=1 for the FAQs frontend.
router.delete("/clients/:id/unanswered/:uid", phase5Wrap(async (req) =>
  deleteUnansweredQuestion(await resolveClientKey(String(req.params.id)), String(req.params.uid),
    { actorId: "owner", actorType: "owner", label: "owner", ip: req.ip })));
router.get("/clients/:id/mirror/status", OwnerUpdateController.mirrorStatus); // Phase 2 mirror
router.post("/clients/:id/mirror/sync", OwnerUpdateController.mirrorSync);
router.get("/own-client", OwnerUpdateController.ownClient);
router.post("/own-client/seed", OwnerUpdateController.seedOwnClient);
 // GET /api/dev/audit[?clientKey&limit] — unfiltered owner audit (memory-only view: /api/dev/memory/audit)
router.post("/offline-sync", ownerOfflineSync); // §18.10 offline queue replay (drafts, idempotent)
registerOwnerMediaRoutes(router); // media library per client (:id = id or clientKey)
registerOwnerAnsweringRoutes(router); // answering: per-client FAQ / learning-logs / synonyms / summary
export const DeveloperRoutes = router;

/** GET /api/admin/settings/catalog — labels, groups and control types for the settings page. Guarded by the normal admin guard
 *  (server service key, shop JWT or developer session) so shop admins get the same friendly form as the developer. */
import { requireAdmin } from "../Admin/admin.auth";
import { SETTINGS_CATALOG } from "./dev.catalog";
const adminCatalog = Router();
adminCatalog.get("/settings/catalog", async (req, res) => { if (!(await requireAdmin(req, res))) return; res.json({ success: true, data: SETTINGS_CATALOG }); });
export const AdminCatalogRoutes = adminCatalog;
