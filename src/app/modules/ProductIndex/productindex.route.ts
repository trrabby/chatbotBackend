import { Router } from "express";
import { ProductIndexController } from "./productindex.controller";

const router = Router();
router.get("/product-index/status", ProductIndexController.status);
router.post("/product-index/rebuild", ProductIndexController.rebuild);
export const ProductIndexAdminRoutes = router;
