import { Router } from "express";
import { PlatformController } from "./platform.controller";
import { verifyPlatformKey } from "./platform.service";

const router = Router();
router.use(verifyPlatformKey);
router.post("/provision", PlatformController.provision);
router.get("/report/:clientKey", PlatformController.report);
export const PlatformRoutes = router;
