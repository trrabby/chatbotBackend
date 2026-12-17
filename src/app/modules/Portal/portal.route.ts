/** V6 — /api/portal/* (P-01..P-05). Knowledge CRUD is mounted inside the
 *  portal at /knowledge and also at top-level /api/knowledge-base. */
import { Router } from "express";
import { KnowledgeBaseRoutes } from "../KnowledgeBase/knowledgebase.controller";
import { requirePortal, requirePortalRole } from "./portal.auth";
import { PortalController } from "./portal.controller";

const router = Router();
// Public (credential-bearing) endpoints.
router.post("/login", PortalController.login);
router.post("/sso", PortalController.sso);
router.post("/invite/accept", PortalController.inviteAccept);
// Everything below needs a portal session bound to one client.
router.use(requirePortal);
router.post("/logout", PortalController.logout);
router.get("/me", PortalController.me);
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
router.get("/install-snippet", PortalController.installSnippet);
router.post("/test-bot", PortalController.testBot); // read-only simulation: viewer allowed
router.get("/users", requirePortalRole("owner"), PortalController.users);
router.post("/users/invite", requirePortalRole("owner"), PortalController.inviteUser);
router.patch("/users/:id", requirePortalRole("owner"), PortalController.updateUser);
router.use("/knowledge", KnowledgeBaseRoutes);
router.use("/knowledge-base", KnowledgeBaseRoutes);
export const PortalRoutes = router;
