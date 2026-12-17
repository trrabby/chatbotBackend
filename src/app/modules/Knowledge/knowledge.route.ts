import { Router } from "express";
import { requireChatbotLicense } from "../License/license.middleware";
import { KnowledgeController } from "./knowledge.controller";
const router = Router();
router.get("/usefulness", requireChatbotLicense, KnowledgeController.usefulness);
export const KnowledgeRoutes = router;
