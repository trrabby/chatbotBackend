import { Router } from "express";
import { requireChatbotLicense } from "../License/license.middleware";
import { ChatController } from "./chat.controller";
const router = Router();
router.post("/message", requireChatbotLicense, ChatController.message);
router.post("/stream", requireChatbotLicense, ChatController.stream);
export const ChatRoutes = router;
