import { Router } from "express";
import { requireChatbotLicense } from "../License/license.middleware";
import { ChatController } from "./chat.controller";
const router = Router();
router.get("/history", requireChatbotLicense, ChatController.history);
router.post("/message", requireChatbotLicense, ChatController.message);
router.post("/stream", requireChatbotLicense, ChatController.stream);
export const ChatRoutes = router;
