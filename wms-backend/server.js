//wms-backend/server.js
console.log("🚨 SERVER NUEVO EJECUTANDO 🚨");
import "./env.js"; // 🔥 PRIMERO

import { db } from "./db.js";

import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import apiRoutes from "./routes/apiRoutes.js";
import http from "http";
import { Server } from "socket.io";
import { setIO } from "./socket.js";

//import { getActiveSaleOrders } from "./integrations/odoo/odoo.sale.service.js";
//[ODOO] import { getActiveSaleMoves } from "./integrations/odoo/odoo.sale.lines.service.js";
import { startCronJobs, productsCronJobs } from "./cron/cronJobs.js";
//import { startWarehouseCron } from "./cron/cronJobs.js";
import { startMainCron, runFullSync } from "./cron/cronJobs.js";
import { assignmentService } from "./services/saleAssignmentService.js";
import { reserveInventoryForMove } from "./services/pickingBestRoute.js"


//CITRUS
import { fetchPurchaseOrdersTest, fetchAllItemsAndSync } from "./integrations/citrus/citrus.items.js";
import { createConduce } from "./integrations/citrus/citrus.saleOrder.js";
import {getActiveSaleOrders, fetchSaleOrderById} from "./integrations/citrus/citrus.saleOrder.js"
import {syncAllPurchaseOrders} from "./integrations/citrus/citrus.sync.js";
import { startCitrusCron } from "./integrations/citrus/citrus.cron.js";
import { buscarTodasLasExistenciasAlmacen } from "./integrations/citrus/citrus.erpStockSync.js";
import cron from "node-cron";


//ALEGRA
import { alegraItemsService, alegraItemCategoriesService, alegraWarehousesService } from "./integrations/alegra/alegraItemService.js";
import {
  alegraPurchaseOrdersService,
} from "./integrations/alegra/alegraItemService.js";
import {upsertWarehouses} from "./integrations/alegra/alegra.wharehouse.js";
import {chunkArray,  processInParallel} from "./integrations/alegra/alegra.item.js";
import {
  ajustarExistenciaAlmacen
} from "./integrations/citrus/adjustWarehouseInventoryService.js";
//import "./integrations/alegra/purchaseOrders.cron.js";


//ADM CLOUD
import axios from "axios";
import admcloudClient from "./integrations/admcloud/admcloudClient.js";
import {getAdmCloudProducts} from "./integrations/admcloud/admcloud.items.js";
import {
  syncAdmCloudWarehouses
} from "./integrations/admcloud/admcloud.locations.js";
import {
  syncAdmCloudProducts
} from "./integrations/admcloud/admcloud.products.processor.js";
import { startAdmCloudCron } from "./integrations/admcloud/admcloud.cron.js";
import {syncAdmCloudUoms} from "./integrations/admcloud/admcloud.uom.service.js";
import {
  runAdmCloudPurchaseOrdersSync
} from "./integrations/admcloud/admcloud.purchaseOrders.js";
import {
  syncAdmCloudPurchaseOrderLinesByIds, getAdmCloudPurchaseOrderDetail
} from "./integrations/admcloud/admcloud.purchaseOrderDetail.js";
//create conduce
import {
  createAdmCloudReception
} from "./integrations/admcloud/admcloud.reception.js";
//Confirm recepcion
import {
  confirmAdmCloudReceptionById
} from "./integrations/admcloud/admcloud.reception.js";
//Search sales orders
import {
  syncAdmCloudSalesOrdersController,
} from "./integrations/admcloud/admcloud.salesOrders.js";
//Search an unique sale order
import {
  getAdmCloudSalesOrderByIdController,
} from "./integrations/admcloud/admcloud.salesOrders.js";
import {
  getPendingDispatchByPickingController,
} from "./integrations/admcloud/admcloud.pendingDispatch.js";
import {
  getAdmCloudProductByIdController,
} from "./integrations/admcloud/admcloud.items.js";
//Search a conduce using an guid
import {
    getAdmCloudDispatchController
} from "./integrations/admcloud/admcloud.conduce.js";
//Consultar stock adm cloud por producto
import {
  getAdmCloudStockService
} from "./integrations/admcloud/admcloud.erpStockSync.js";
import {
  crearAjusteInventarioAdmCloud
} from "./integrations/admcloud/admcloud.adjustmentStock.js";
//Confirmar solicitud de devolucion
import {
  getReturnAuthorizationDetailsController
} from "./integrations/admcloud/admcloudReturnAuthorizationService.js";


import {

    syncAdmCloudCurrentMonthDispatches,
    syncAdmCloudCurrentYearDispatches,

    syncAdmCloudCurrentMonthCreditInvoices,
    syncAdmCloudCurrentYearCreditInvoices,

    getAdmCloudCreditInvoiceById,

} from "./integrations/admcloud/admcloud_inspeccion.js";


const app = express();



async function ejecutarAjusteManual() {
  try {
    console.log("🚀 EJECUTANDO AJUSTE MANUAL");



    const resultado =
  await ajustarExistenciaAlmacen([
    {
      itemId: 20,
      almacenId: 1,
      cantidadNueva: 999,
      cantidadActual: 0
    }
  ]);

console.log(resultado);

    console.log("✅ AJUSTE TERMINADO:");

  } catch (error) {
    console.error("❌ ERROR EN AJUSTE MANUAL:");
    console.error(error);
  }
}


app.use(express.json({
  verify: (req, res, buffer) => {
    if (req.originalUrl.split("?")[0] === "/api/crm/instagram/webhook") {
      req.rawBody = Buffer.from(buffer);
    }
  },
}));

//startAdmCloudCron();









app.get(
  "/api/returns/:tipo/:guid/authorization",
  getReturnAuthorizationDetailsController
);

// ============================================================
// TEST
// OBTENER FACTURA A CRÉDITO COMPLETA POR GUID
//
// GET:
//
// /test-admcloud-credit-invoice/:id
//
// EJEMPLO:
//
// /test-admcloud-credit-invoice/
// d85133b5-6c22-4934-8212-012345678901
// ============================================================

app.get(
    "/test-admcloud-credit-invoice/:id",
    async (
        req,
        res
    ) => {

        try {

            // =================================================
            // 1. GET GUID
            // =================================================

            const {
                id
            } =
                req.params;


            console.log("");

            console.log(
                "🟪🟪🟪 ========================================"
            );

            console.log(
                "🧪 TEST ADM CLOUD CREDIT INVOICE BY GUID"
            );

            console.log(
                "🆔 GUID:",
                id
            );

            console.log(
                "🟪🟪🟪 ========================================"
            );


            // =================================================
            // 2. CALL SERVICE
            // =================================================

            const result =
                await getAdmCloudCreditInvoiceById(
                    id
                );


            // =================================================
            // 3. RESPONSE
            // =================================================

            return res
                .status(
                    200
                )
                .json(
                    result
                );


        } catch (
            error
        ) {

            console.error(
                "❌ ERROR TEST CREDIT INVOICE:",
                error
            );


            // =================================================
            // STATUS
            // =================================================

            const statusCode =
                error.statusCode ??
                error.response?.status ??
                500;


            // =================================================
            // RESPONSE
            // =================================================

            return res
                .status(
                    statusCode
                )
                .json(
                    {

                        success:
                            false,

                        message:
                            error.message ||
                            "Error obteniendo la factura desde Adm Cloud.",

                        admCloudError:
                            error.response?.data ??
                            null,

                    }
                );

        }

    }
);

// ============================================================
// TEST - FACTURAS A CRÉDITO ADM CLOUD
// DISPONIBLES SOLO EN DESARROLLO
// ============================================================



    // ========================================================
    // 1. GET - FACTURAS DEL MES (SIN GUARDAR)
    // ========================================================

    app.get(
        "/test-admcloud-credit-invoices-month",
        async (req, res) => {

            try {

                const result =
                    await getAdmCloudCurrentMonthCreditInvoices();

                return res.status(200).json({
                    success: true,
                    dateFrom: result.dateFrom,
                    dateTo: result.dateTo,
                    total: result.total,
                    pages: result.pages,

                    // ?details=true devuelve todas las facturas.
                    // Sin details devuelve solamente el resumen.

                    ...(req.query.details === "true"
                        ? { invoices: result.invoices }
                        : {})
                });

            } catch (error) {

                return res.status(500).json({
                    success: false,
                    message: error.message
                });
            }

        }
    );


    // ========================================================
    // 2. GET - FACTURAS DEL AÑO (SIN GUARDAR)
    // ========================================================

    app.get(
        "/test-admcloud-credit-invoices-year",
        async (req, res) => {

            try {

                const result =
                    await getAdmCloudCurrentYearCreditInvoices();

                return res.status(200).json({
                    success: true,
                    dateFrom: result.dateFrom,
                    dateTo: result.dateTo,
                    total: result.total,
                    pages: result.pages,

                    ...(req.query.details === "true"
                        ? { invoices: result.invoices }
                        : {})
                });

            } catch (error) {

                return res.status(500).json({
                    success: false,
                    message: error.message
                });
            }

        }
    );


    // ========================================================
    // 3. POST - SINCRONIZAR FACTURAS DEL MES
    // ========================================================

    app.post(
        "/test-admcloud-credit-invoices-month-sync",
        async (req, res) => {

            try {

                const result =
                    await syncAdmCloudCurrentMonthCreditInvoices();

                return res.status(200).json(result);

            } catch (error) {

                return res.status(500).json({
                    success: false,
                    message: error.message
                });
            }

        }
    );


    // ========================================================
    // 4. POST - SINCRONIZAR FACTURAS DEL AÑO
    // ========================================================

    app.post(
        "/test-admcloud-credit-invoices-year-sync",
        async (req, res) => {

            try {

                const result =
                    await syncAdmCloudCurrentYearCreditInvoices();

                return res.status(200).json(result);

            } catch (error) {

                return res.status(500).json({
                    success: false,
                    message: error.message
                });
            }

        }
    );




/**
 * ============================================================
 * TEST - CREAR AJUSTE DE INVENTARIO ADM CLOUD
 * ============================================================
 *
 * MÉTODO: POST
 * URL: http://localhost:3000/test-admcloud-adjustment-stock
 *

 *
 * BODY: JSON
 *
 * ejecutar: false = VISTA PREVIA
 * ejecutar: true  = AJUSTE REAL (requiere habilitación)
 * ============================================================
 */

app.post(
  "/test-admcloud-adjustment-stock",
  async (req, res) => {

    console.log("");
    console.log("🟦 ===================================");
    console.log("📦 TEST ADM CLOUD ADJUSTMENT STOCK");
    console.log("🟦 ===================================");

    // ========================================================
    // 1. BLOQUEAR EN PRODUCCIÓN
    // ========================================================

    if (process.env.NODE_ENV === "production") {

      return res.status(404).json({
        success: false,
        message: "Endpoint de prueba no disponible."
      });

    }

    // ========================================================
    // 2. OBTENER CLAVE DEL .ENV Y HEADER
    // ========================================================

    const expectedKey = 2414;

    const receivedKey =
      req.get("x-test-key");

    // ========================================================
    // 3. DEBUG DE AUTENTICACIÓN
    // ========================================================

    console.log("🔐 TEST API KEY DEBUG:", {

      envConfigured: Boolean(
        expectedKey
      ),

      headerReceived: Boolean(
        receivedKey
      ),

      keysMatch:
        receivedKey === expectedKey

    });

    // ========================================================
    // 4. VALIDAR CLAVE
    // ========================================================

    if (
      !expectedKey ||
      !receivedKey ||
      receivedKey !== expectedKey
    ) {

      console.log(
        "❌ CLAVE DE PRUEBA INVÁLIDA"
      );

      return res.status(403).json({
        success: false,
        title: "Acceso denegado",
        message: "Clave de prueba inválida."
      });

    }

    console.log(
      "✅ CLAVE DE PRUEBA CORRECTA"
    );

    // ========================================================
    // 5. EJECUTAR SERVICIO ADM CLOUD
    // ========================================================

    try {

      console.log("📥 BODY RECIBIDO:", {

        ejecutar:
          req.body?.ejecutar,

        locationId:
          req.body?.locationId,

        totalItems:
          req.body?.items?.length || 0,

        referencia:
          req.body?.referencia

      });

      const result =
        await crearAjusteInventarioAdmCloud(
          req.body
        );

      // ======================================================
      // 6. RESULTADO
      // ======================================================

      console.log(
        "✅ RESULTADO ADM CLOUD:",
        {
          success: result.success,
          ejecutado: result.ejecutado,
          modo: result.modo,
          adjustmentId:
            result.data?.adjustmentId ?? null
        }
      );

      return res.status(
        result.ejecutado ? 201 : 200
      ).json(result);

    } catch (error) {

      // ======================================================
      // 7. MANEJO DE ERRORES
      // ======================================================

      console.error(
        "❌ ERROR ADM CLOUD ADJUSTMENT:",
        {
          message: error.message,
          code: error.code,
          status:
            error.statusCode ||
            error.status
        }
      );

      return res.status(
        error.statusCode ||
        error.status ||
        500
      ).json({

        success: false,

        title:
          "Error al ajustar inventario",

        message:
          error.message ||
          "Ocurrió un error interno.",

        code:
          error.code ||
          "ADMCLOUD_ADJUSTMENT_ERROR"

      });

    }

  }
);

// ============================================================
// TEST - CONSULTAR STOCK ADM CLOUD POR PRODUCTO
// ============================================================

app.get(
  "/test-admcloud-stock",
  async (req, res) => {

    try {

      const result = await getAdmCloudStockService({
        itemId: req.query.itemId,
        sku: req.query.sku,
        locationId: req.query.locationId
      });

      return res.status(200).json(result);

    } catch (error) {

      console.error(
        "❌ ERROR TEST STOCK:",
        error.message
      );

      return res.status(
        error.statusCode ||
        error.status ||
        500
      ).json({
        success: false,
        message: error.message,
        code:
          error.code ||
          "ADMCLOUD_STOCK_ERROR"
      });
    }
  }
);


// =====================================================
// 🧪 TEST - OBTENER CONDUCE ADM CLOUD
// =====================================================

app.get(
    "/test-admcloud-dispatch",
    getAdmCloudDispatchController
);

// =====================================================
// ADM CLOUD - BUSCAR PRODUCTO POR GUID
// =====================================================

app.get(
  "/api/admcloud/products/:productId",
  getAdmCloudProductByIdController
);


// =====================================================
// CONSULTAR PENDIENTES DE DESPACHO EN ADM CLOUD
// =====================================================

app.get(
  "/api/admcloud/pending-dispatch/picking/:pickingId",
  getPendingDispatchByPickingController
);

// ============================================================
// TEST - Search an unique sale order
app.get(
  "/test-admcloud-sales-orders/:id",
  getAdmCloudSalesOrderByIdController
);

// ============================================================
// TEST - SINCRONIZAR TODAS LAS SALES ORDERS ADM CLOUD
app.get(
  "/test-admcloud-sales-orders",
  syncAdmCloudSalesOrdersController
);
// ============================================================

//confirm recepcion with ID
app.get(
  "/test-admcloud-reception/:id",
  async (req, res) => {

    try {

      // ========================================================
      // 1. RECIBIR ID
      // ========================================================

      const receptionId =
        String(
          req.params.id || ""
        ).trim();


      console.log("");
      console.log(
        "🧪 ========================================"
      );

      console.log(
        "🧪 TEST ADM CLOUD RECEPTION"
      );

      console.log(
        "🆔 Reception ID:",
        receptionId
      );

      console.log(
        "🧪 ========================================"
      );


      // ========================================================
      // 2. VALIDAR
      // ========================================================

      if (
        !receptionId
      ) {

        return res
          .status(400)
          .json({

            success: false,

            title:
              "Reception ID requerido",

            message:
              "Debe enviar el ID de la recepción de ADM Cloud."

          });

      }


      // ========================================================
      // 3. LLAMAR SERVICIO
      // ========================================================

      const result =
        await confirmAdmCloudReceptionById(
          receptionId
        );


      // ========================================================
      // 4. NO EXISTE
      // ========================================================

      if (
        !result.exists
      ) {

        return res
          .status(404)
          .json({

            success: true,

            exists: false,

            receptionId:
              result.receptionId,

            message:
              "La recepción no existe en ADM Cloud.",

            reception:
              null

          });

      }


      // ========================================================
      // 5. EXISTE
      // ========================================================

      return res
        .status(200)
        .json({

          success: true,

          exists: true,

          receptionId:
            result.receptionId,

          message:
            "La recepción existe en ADM Cloud.",

          reception:
            result.reception

        });


    } catch (
      error
    ) {

      console.error("");
      console.error(
        "❌ ========================================"
      );

      console.error(
        "❌ ERROR TEST ADM RECEPTION"
      );

      console.error(
        error
      );

      console.error(
        "❌ ========================================"
      );


      return res
        .status(
          Number(
            error?.status
          ) ||
          500
        )
        .json({

          success: false,

          exists: null,

          title:
            "Error consultando recepción",

          code:
            error?.code ||
            "ADM_RECEPTION_TEST_ERROR",

          message:
            error?.message ||
            "No fue posible consultar la recepción en ADM Cloud.",

          admData:
            error?.admData ||
            error?.data ||
            null

        });

    }

  }
);


app.get(
  "/test-citrus-sale/:id",
  async (req, res) => {
    try {
      const order =
        await fetchSaleOrderById(
          req.params.id
        );

      if (!order) {
        return res.status(404).json({
          success: false,
          message: "Orden no encontrada"
        });
      }

      return res.json({
        success: true,
        data: order
      });

    } catch (error) {
      return res.status(500).json({
        success: false,
        message: error.message
      });
    }
  }
);



app.post(
  "/test-admcloud-purchase-order-detail",
  async (req, res) => {
    try {

      const {
        purchaseOrderId
      } = req.body;


      if (!purchaseOrderId) {
        return res.status(400).json({
          success: false,
          message: "purchaseOrderId es requerido"
        });
      }


      console.log("");
      console.log(
        "📥 Purchase Order ID recibido:",
        purchaseOrderId
      );


      const purchaseOrder =
        await getAdmCloudPurchaseOrderDetail(
          purchaseOrderId
        );


      console.log("");
      console.log("==========================================");
      console.log("📦 PURCHASE ORDER COMPLETA");
      console.log("==========================================");

      console.dir(
        purchaseOrder,
        {
          depth: null,
          colors: true
        }
      );


      return res.status(200).json({
        success: true,
        data: purchaseOrder
      });


    } catch (error) {

      console.error(
        "❌ Error buscando Purchase Order:",
        error
      );


      return res.status(500).json({
        success: false,
        message: error.message
      });

    }
  }
);

app.get(
  "/test-admcloud-purchase-orders-sync",
  async (req, res) => {

    try {

      const result =
        await runAdmCloudPurchaseOrdersSync();


      return res.json({
        success: true,
        synchronization: result
      });


    } catch (error) {

      console.error(
        "❌ Error sincronizando Purchase Orders Adm Cloud:",
        error
      );


      return res
        .status(
          error.status ||
          500
        )
        .json({
          success: false,

          message:
            error.message ||
            "Error sincronizando Purchase Orders Adm Cloud"
        });
    }
  }
);



app.get(
  "/test-admcloud-products",
  async (req, res) => {

    try {

      // ====================================
      // 1. OBTENER TODOS DESDE ADM CLOUD
      // ====================================

      const products =
        await getAdmCloudProducts();


      // ====================================
      // 2. SINCRONIZAR CON POSTGRES
      // ====================================

      const result =
        await syncAdmCloudProducts(
          products
        );


      return res.json({
        success: true,

        total:
          products.length,

        synchronization:
          result
      });


    } catch (error) {

      console.error(
        "❌ Error sincronizando Adm Cloud:",
        error
      );


      return res
        .status(
          error.status || 500
        )
        .json({

          success: false,

          message:
            error.message ||
            "Error sincronizando productos"
        });
    }
  }
);


app.get(
  "/test-admcloud-locations",
  async (req, res) => {

    try {

      const locations =
        await syncAdmCloudUoms();

      return res.json({
        success: true,
        count: locations.length,
        data: locations,
      });

    } catch (error) {

      console.error(
        "❌ Error obteniendo locations de Adm Cloud:",
        error
      );

      return res
        .status(error.status || 500)
        .json({
          success: false,
          message:
            error.message ||
            "Error obteniendo locations de Adm Cloud",
          data: error.data || null,
        });
    }
  }
);


//Create conduce
app.post(
  "/test-admcloud-reception",
  async (req, res) => {

    try {

      console.log("");
      console.log(
        "========================================"
      );

      console.log(
        "🧪 TEST CREATE ADM CLOUD RECEPTION"
      );

      console.log(
        "========================================"
      );


      console.log(
        "📥 BODY:"
      );

      console.dir(
        req.body,
        {
          depth: null
        }
      );


      const result =
        await createAdmCloudReception(
          req.body
        );


      return res
        .status(200)
        .json({

          success: true,

          message:
            "Reception creada correctamente en Adm Cloud",

          data:
            result

        });


    } catch (error) {

      console.error("");
      console.error(
        "❌ ERROR TEST ADM CLOUD RECEPTION:"
      );

      console.error(
        error
      );


      return res
        .status(400)
        .json({

          success: false,

          message:
            error.message

        });

    }

  }
);

//await ejecutarAjusteManual();

//ALEGRA
//🟪🟪🟪🟪🟪🟪🟪🟪🟪🟪🟪🟪🟪🟪
app.get("/alegra", async (req, res) => {
  try {


/*const warehouses = await alegraWarehousesService.getWarehouses({status: 'active'});
await upsertWarehouses(warehouses);*/



   
//PRODUCTOS
let allProducts = [];
  let start = 0;
  const limit = 30;
  let total = 0;

  do {
    const response = await alegraItemsService.getItems({
      start,
      limit,
      metadata: true,
      status: 'active',
    });

    const data = response.data;
    const metadata = response.metadata;
    console.log(data);
    total = metadata.total;

    allProducts = allProducts.concat(data);

    console.log(`📦 Traídos: ${allProducts.length} / ${total}`);

    start += limit;

  } while (allProducts.length < total);


 //console.log("TOTAL DE PRODUCTOS", allProducts);

 //PRUEBA DE 30
 /*let allProducts = [];

const response = await alegraItemsService.getItems({
  start: 0,
  limit: 30,
  metadata: true,
  status: 'active',
});

allProducts = response.data;

//console.log(allProducts);*/

//-------------------------------------------------
const BATCH_SIZE = 100;
const CONCURRENCY = 1;
const chunks = chunkArray(allProducts, BATCH_SIZE);
await processInParallel(chunks, CONCURRENCY);
console.log("🎉 Todos los batches procesados");
//-------------------------------------------------

//Busca todas las ordenes de compra
/*const orders =
  await alegraPurchaseOrdersService.getAllPurchaseOrders();
*/
//console.log(orders);

    res.json({
      success: true,
      data: allProducts,
      //data: orders,
    });
  } catch (error) {
    console.error("❌ Error en /test:", error.message);

    res.status(500).json({
      success: false,
      message: "Error obteniendo productos de Alegra",
      error: error.message,
    });
  }
});
//🟪🟪🟪🟪🟪🟪🟪🟪🟪🟪🟪🟪🟪🟪



//CITRUS
//🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩

//[CITRUS] SYNC ITEMS AND PURCHASE ORDERS
//startCitrusCron();

//Sincroniza todos los productos con el ERO Citrus de prueba
app.get("/test-sync-items", async (req, res) => {

    try {

        console.log("🚀 TEST SYNC ITEMS INICIADO");

        // Obtener nombre de la BD actual
    const result = await db.query(`
        SELECT current_database() AS db
    `);

    const currentDb = result.rows[0].db;

    console.log("DATABASE:", currentDb);

    // Validar producción
    if (currentDb !== "wms_db") {
        return res.status(403).json({
            success: false,
            message: "Este endpoint solo funciona en PRODUCCIÓN"
        });
    }


        const items = await fetchAllItemsAndSync();

        console.log("✅ TEST FINALIZADO");

        return res.json({
            success: true,
            total_items: items.length,
            message: "Sync test completed"
        });
        /*return res.json({
            success: true,
            message: "Sync test completed"
        });*/

    } catch (error) {

        console.error(
            "🔥 ERROR TEST ENDPOINT:",
            error
        );

        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
});


const PORT = process.env.PORT || 3000;
app.get("/test-purchase-orders", async (req, res) => {
  console.log("🚨CPO CHECK 1");
  const data = await getActiveSaleOrders();
  //await assignmentService();

  res.json({
    success: true,
    data
  });
});


/* ==================================================
   TEST CREAR CONDUCE
================================================== */

app.post("/test-create-conduce", async (req, res) => {

  try {

    const payloadERP = {

      ClienteId: 1,

      ClienteNombre: "Cliente Consumidor Final",

      ClienteDireccion: "Santo Domingo",

      Fecha: new Date(),

      Estatus: "A",

      TiendaId: 1,

      VendedorId: 1,

      Nota: "Conduce creado desde WMS",

      OrdenVentaId: 3,

      Detalles: [

        {
          ItemId: 2,
          ItemNombre: "Producto Prueba",
          ItemCantidad: 1
        },

        {
          ItemId: 4,
          ItemNombre: "11088F 3/4 95H",
          ItemCantidad: 1
        }

      ]

    };

    console.log("🟨 PAYLOAD ERP:");
    console.log(JSON.stringify(payloadERP, null, 2));

    /* =====================================
       CREATE CONDUCE
    ===================================== */

    const responseERP = await createConduce(payloadERP);

    console.log("🟩 ERP RESPONSE:");
    console.log(responseERP);

    /* =====================================
       SUCCESS
    ===================================== */

    return res.status(200).json({

      success: true,

      payloadERP,

      responseERP

    });

  } catch (error) {

    console.error("🟥 TEST CREATE CONDUCE ERROR:");
    console.error(error);

    return res.status(500).json({

      success: false,

      message: error.message

    });
  }

});


/* ==================================================
   TEST BUSCAR EXISTENCIA ALMACEN
================================================== */

//let syncExistenciaRunning = false;

//cron.schedule("*/30 * * * * *", async () => {
  /*if (syncExistenciaRunning) {
    console.log("⏳ Sync existencia almacén ya está corriendo, se omite esta vuelta");
    return;
  }

  syncExistenciaRunning = true;

  try {
    console.log("====================================");
    console.log("⏱️ CRON EXISTENCIA ALMACÉN INICIADO");
    console.log("====================================");

    const data = await buscarTodasLasExistenciasAlmacen();

    console.log("✅ CRON EXISTENCIA ALMACÉN FINALIZADO");

  } catch (error) {
    console.error("🔥 ERROR CRON EXISTENCIA ALMACÉN:");
    console.error(error.message);
  } finally {
    syncExistenciaRunning = false;
  }
});*/
//🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩


//ODOO
//🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨
console.log("🔥 ODOO CRON NUEVO EJECUTANDO 🔥");
// 🔥 Cron automático
//startMainCron();

// [ODOO]
//await runFullSync();
//[ODOO] SALES ORDER
app.get("/test-sale-orders", async (req, res) => {

  try {

    const picking = await getActiveSaleOrders();
   console.log("🟩TERMINO PROCESO");

    const moves = await getActiveSaleMoves(picking);

    //await assignmentService();

    res.json({
      success: true,
      data: true
    });

  } catch (error) {

    res.json({
      success: false,
      error: error.message
    });

  }

});
//startCronJobs();
//productsCronJobs();
//console.log("🔥 LLAMANDO CRON 🔥");
//startWarehouseCron();

//🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨🟨






// -----------------------------
// 1. Middlewares globales
// -----------------------------
const res = await db.query("SELECT current_database()");
console.log("USANDO DB:", res.rows[0].current_database);




const allowedOrigins = [
  "http://localhost:5173",
  "http://192.168.1.43:5173",
  "https://wms-proyect.vercel.app",
  "https://www.sidialwms.com",
  "https://senorvino.sidialwms.com"
];

app.use(cors({
  origin: function (origin, callback) {

    // permitir sin origin (postman, mobile direct)
    if (!origin) return callback(null, true);

    // permitir red local completa (wifi)
    if (origin.startsWith("http://192.168")) {
      return callback(null, true);
    }

    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    console.log("❌ CORS blocked:", origin);
    callback(new Error("Not allowed by CORS"));
  },
  credentials: true
}));



app.use(express.json());
app.use(cookieParser()); // ← ahora sí, en el orden correcto
app.use("/api", apiRoutes);
app.get("/health", (req, res) => res.json({ ok: true }));
app.get("/__ping", (req, res) => res.send("pong"));

// -----------------------------
// 3. Iniciar servidor
// -----------------------------
// -----------------------------
// 3. Iniciar servidor
// -----------------------------

const server = http.createServer(app);


const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"],
    credentials: true,
  },
});


// ============================================================
// GUARDAR INSTANCIA GLOBAL DE SOCKET.IO
// ============================================================

setIO(io);


// ============================================================
// SOCKET CONNECTION
// ============================================================

io.on("connection", (socket) => {

  console.log(
    "🟢 Cliente conectado:",
    socket.id
  );


  // ==========================================================
  // INVENTORY SUMMARY
  // ==========================================================

  socket.on(
    "join_inventory_summary",
    () => {

      socket.join(
        "inventory_summary"
      );


      console.log(
        `📦 ${socket.id} joined inventory_summary`
      );

    }
  );


  // ==========================================================
  // INVENTORY ADJUSTMENT
  // ENTRAR AL ROOM DEL JOB
  // ==========================================================

  socket.on(
    "inventory_adjustment:join",
    ({ jobId }) => {

      const parsedJobId =
        Number(jobId);


      // Validar Job ID
      if (
        !Number.isInteger(parsedJobId) ||
        parsedJobId <= 0
      ) {

        console.log(
          "⚠️ Job ID inválido recibido:",
          jobId
        );

        return;

      }


      // Cada job tendrá su propio room
      const room =
        `inventory_adjustment_job:${parsedJobId}`;


      socket.join(
        room
      );


      console.log(
        `📡 Socket ${socket.id} entró a ${room}`
      );

    }
  );


  // ==========================================================
  // INVENTORY ADJUSTMENT
  // SALIR DEL ROOM
  // ==========================================================

  socket.on(
    "inventory_adjustment:leave",
    ({ jobId }) => {

      const parsedJobId =
        Number(jobId);


      if (
        !Number.isInteger(parsedJobId) ||
        parsedJobId <= 0
      ) {

        return;

      }


      const room =
        `inventory_adjustment_job:${parsedJobId}`;


      socket.leave(
        room
      );


      console.log(
        `📴 Socket ${socket.id} salió de ${room}`
      );

    }
  );


  // ==========================================================
  // DISCONNECT
  // ==========================================================

  socket.on(
    "disconnect",
    () => {

      console.log(
        "🔴 Cliente desconectado:",
        socket.id
      );

    }
  );

});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`🚀 Server + Socket corriendo en puerto ${PORT}`);
});
