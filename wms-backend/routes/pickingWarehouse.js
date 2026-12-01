import express from "express";
import { getAvailablePickers, addPickers, removePicker, getAllPickers, updatePickerActiveToday, getPickings, cancelPicking, getActivePickers, reassignPicking, getAssignedPickings, getPickingProductsWithLocations, scanPickingCode, confirmPickingLine, getPickingDifferences, getBestShippingLocation, closePicking, updateOriginWarehouse, unassignPicking, getPickingMoveLinesController, getAdmCloudDispatchMonitorController, getAdmCloudDispatchDetailsController, reverseAdmCloudDispatchController, getAssignedOrdersMonitor } from "../controllers/pickingController.js"
import { authMiddleware } from "../middleware/authMiddleware.js";
import { log } from "console";


const router = express.Router();



// Search ALL users
router.get("/available-users", authMiddleware, getAvailablePickers);

// Agrega un usuario a la tabla pickers o lo pone activo
router.post("/add-pickers", authMiddleware, addPickers);


// Elimina soft un picker, ya no saldra en all pickers
router.post("/remove-picker", authMiddleware, removePicker);


// Buscar todos los pickers cuando abres pantalla monitor 
router.get("/all-pickers", authMiddleware, getAllPickers);

// Elimina soft un picker, ya no saldra en all pickers
router.post("/active-today", authMiddleware, updatePickerActiveToday);

// obtiene todos los picking de despacho y sus asignaciones
router.get("/active-orders",authMiddleware,  getPickings);

// Cancela una orden 
router.post("/cancel",authMiddleware , cancelPicking);

//Obtener todos los pickers activos unicamente
router.get("/active-pickers", authMiddleware, getActivePickers);

//Reasignar un picking
router.post("/reassign", authMiddleware, reassignPicking);

router.post(
  "/unassign",
  authMiddleware,
  unassignPicking
);


//Obtener todos los pickings asignados a un usuario
router.get("/assigned", authMiddleware, getAssignedPickings);


router.get(
  "/assigned-orders-monitor",
  authMiddleware,
  getAssignedOrdersMonitor
);


//Calcular ruta ideal de un pedido
router.get(
  "/:pickingId/products-locations", 
  getPickingProductsWithLocations
);







// ============================================================
// POST ADM CLOUD DISPATCH REVERSE
// ============================================================

router.post(
    "/monitor/:id/reverse",
    reverseAdmCloudDispatchController
);


// ============================================================
// GET ADM CLOUD DISPATCH DETAILS
// ============================================================

router.get(
    "/monitor/:id",
    getAdmCloudDispatchDetailsController
);

router.get(
    "/monitor",
    authMiddleware,
    getAdmCloudDispatchMonitorController
);

//Reasignar un picking
router.post("/scan", authMiddleware, scanPickingCode);

//Confirmar una linea
router.post("/confirm-line", authMiddleware, confirmPickingLine);

//Confirmar una linea
router.get("/:pickingId/differences", authMiddleware, getPickingDifferences);

// Obtener mejor ubicación de despacho
router.get("/best-location/:pickingId", authMiddleware, getBestShippingLocation);

//Cerrar recogida de un pedido y mover cantidades
router.post("/close", authMiddleware, closePicking);


router.post(
    "/update-origin-warehouse",
    updateOriginWarehouse
);


//obtain all move lines updated when a product is scanned
router.get(
  "/:pickingId/move-lines",
  authMiddleware,
  getPickingMoveLinesController
);

export default router;
