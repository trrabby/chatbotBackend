import { Router } from "express";
import { SettingsController } from "./settings.controller";
/** V3.2: GET /api/config — public resolved config (never secrets). */
const publicRouter = Router();
publicRouter.get("/", SettingsController.publicConfig);
export const PublicConfigRoutes = publicRouter;
/** V3.2: GET/POST /api/admin/settings — two-way settings management. */
const adminRouter = Router();
adminRouter.get("/settings", SettingsController.adminGet);
adminRouter.post("/settings", SettingsController.adminSave);
export const SettingsAdminRoutes = adminRouter;
