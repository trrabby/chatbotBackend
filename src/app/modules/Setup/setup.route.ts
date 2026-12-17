import { Router } from "express";
import { SetupController } from "./setup.controller";

const router = Router();
router.get("/status", SetupController.status);
router.post("/test-ai", SetupController.testAi); // V4.6: real AI round-trip (admin-protected in the controller)
export const SetupRoutes = router;
