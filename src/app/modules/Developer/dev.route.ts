import { Router } from "express";
import { DevController, requireDeveloper } from "./dev.controller";
const router = Router();
router.post("/login", DevController.login);                       // the only public route
router.use(requireDeveloper);                                     // everything below needs a valid developer session
router.get("/me", DevController.me);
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
router.get("/audit", DevController.audit); // GET /api/dev/audit[?clientKey&limit] — unfiltered owner audit (memory-only view: /api/dev/memory/audit)
export const DeveloperRoutes = router;

/** GET /api/admin/settings/catalog — labels, groups and control types for the settings page. Guarded by the normal admin guard
 *  (server service key, shop JWT or developer session) so shop admins get the same friendly form as the developer. */
import { requireAdmin } from "../Admin/admin.auth";
import { SETTINGS_CATALOG } from "./dev.catalog";
const adminCatalog = Router();
adminCatalog.get("/settings/catalog", async (req, res) => { if (!(await requireAdmin(req, res))) return; res.json({ success: true, data: SETTINGS_CATALOG }); });
export const AdminCatalogRoutes = adminCatalog;
