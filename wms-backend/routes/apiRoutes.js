import express from "express";
import authRoutes from "./authRoutes.js";
import erpRoutes from "./erpRoutes.js"
import receivingRoutes from "./receivingRoutes.js"
import putawayRoutes from "./putawayRoutes.js"
import transferRoutes from "./transferRoutes.js"
import odooRoutes from "./odoo.routes.js"
import warehouseTransfer from "./warehouseTransfer.routes.js"
import pickingWarehouse from "./pickingWarehouse.js"
import barcodeRoutes from "./barcodeRoutes.js"
import inventoryCount from "./inventoryCount.js"
import inspectionRoutes from "./inspectionRoutes.js";
import returnsRoutes from "./returnsRoutes.js";
import settingsRoutes from "./settingsRoutes.js";
import instagramWebhookRoutes from "./instagramWebhookRoutes.js";


const router = express.Router();

// Subrutas dentro de /api
router.use("/auth", authRoutes);
router.use("/erp", erpRoutes);
router.use("/receiving", receivingRoutes);
router.use("/putaway", putawayRoutes);
router.use("/transfer", transferRoutes);
router.use("/odoo", odooRoutes);
router.use("/warehouse-transfers", warehouseTransfer);
router.use("/picking", pickingWarehouse);
router.use("/barcode", barcodeRoutes);
router.use("/inventory", inventoryCount);
router.use(
    "/inspection",
    inspectionRoutes
);
router.use(
    "/returns",
    returnsRoutes
);
router.use("/settings", settingsRoutes);
router.use("/crm/instagram", instagramWebhookRoutes);

export default router;