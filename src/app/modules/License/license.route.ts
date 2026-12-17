import { Router } from "express";
import { LicenseController } from "./license.controller";
const router = Router();
router.get("/public-config", LicenseController.publicConfig);
export const LicenseRoutes = router;
