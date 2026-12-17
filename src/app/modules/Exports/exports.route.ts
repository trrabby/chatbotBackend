import { Router } from "express";
import { ExportsController } from "./exports.controller";
const admin = Router();
// /backup must be registered before /:dataset so it is not read as a dataset name.
admin.get("/exports/backup", ExportsController.backup);
admin.get("/exports/:dataset", ExportsController.dataset);
export const AdminExportRoutes = admin;
