import { Router } from "express";
import { LeadsController } from "./leads.controller";
const router = Router();
router.get("/leads", LeadsController.list);
router.patch("/leads/:id", LeadsController.updateStatus);
export const AdminLeadRoutes = router;
