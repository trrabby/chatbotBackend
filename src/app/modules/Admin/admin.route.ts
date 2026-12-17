import { Router } from "express";
import { AdminController } from "./admin.controller";
const router = Router();
router.get("/unanswered", AdminController.unanswered);
router.get("/analytics", AdminController.analytics);
router.get("/clients", AdminController.clients);
router.post("/clients", AdminController.upsertClient);
router.post("/clients/:id/break-glass-pause", AdminController.breakGlassPause); // V6 W-04
router.post("/clients/:id/break-glass-resume", AdminController.breakGlassResume);
router.post("/clients/:id/portal-invite", AdminController.portalInvite); // operator invite/resend fallback
router.get("/clients/:id/portal-users", AdminController.portalUsers);
router.patch("/clients/:id/portal-users/:userId", AdminController.portalUserUpdate);
router.post("/clients/:id/portal-users/:userId/reset-password", AdminController.portalUserResetPassword);
export const AdminRoutes = router;
