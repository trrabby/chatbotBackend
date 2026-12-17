import { Request, Response } from "express";
import { KnowledgeService } from "./knowledge.service";
export const KnowledgeController = {
  usefulness: async (req: Request, res: Response) => {
    const q = String(req.query.q || ""); if (!q) { res.status(400).json({ success: false, message: "q is required" }); return; }
    const data = await KnowledgeService.getUsefulness((req as any).clientKey || "", q, req.query.refresh === "true");
    res.json({ success: true, data });
  },
};
