import { db } from "../db.js";
import { getActiveProductById, getPrimaryBarcodeBySku, getActiveProductBySku } from "../services/productService.js";
import { getActiveStorageLocationByCode, getUserActiveLocation, getActiveLocationByCodeAndType } from "../services/locationService.js";
import { moveInventoryBetweenLocations, createInventoryMovement } from "../services/inventoryService.js";
import { getActiveTransferSession } from "../services/transferSession.service.js";
import { AppError } from "../utils/AppError.js";
import { validatePickingService } from "../services/pickingService.js";
import { buildTransferHtml } from "../templates/build-nota-recepcion.js";
import { generatePdf } from "../templates/generate-nota-recepcion.js";
import { randomUUID } from "crypto";
import { uploadPdfToS3 } from "../services/s3UploadPdf.js";
import { sendReceiptEmail } from "../services/sendReceiptEmail.js";
import { validateTransferStock } from "../integrations/admcloud/validateTransferStock.js";

// CloseWarehouseTransferReceptionFinal.js (controller)
export async function closeWarehouseTransferReceptionFinal(req, res) {
    const client = await db.connect();

    try {
        console.log("✅ ENDPOINT: closeWarehouseTransferReceptionFinal");

        const { pickingId, locationId } = req.body;
        const userId = req.user?.id; // ajusta según tu auth

        console.log("SE OBTUVO: ", pickingId, locationId, userId);

        // -----------------------------
        // 0) Validaciones rápidas input
        // -----------------------------
        if (!pickingId || !locationId) {
            return res.status(400).json({
                success: false,
                title: "Datos requeridos",
                message: "Debes enviar pickingId y locationId",
            });
        }

        if (!userId) {
            return res.status(401).json({
                success: false,
                title: "No autenticado",
                message: "No se pudo identificar el usuario",
            });
        }

        const picking_id = Number(pickingId);
        const receiving_location_id = Number(locationId);

        if (Number.isNaN(picking_id) || Number.isNaN(receiving_location_id)) {
            return res.status(400).json({
                success: false,
                title: "Datos inválidos",
                message: "pickingId o locationId no son válidos",
            });
        }

        await client.query("BEGIN");

        // ------------------------------------
        // 1) Buscar y lockear el picking
        // ------------------------------------
        const pickingResult = await client.query(
            `
      SELECT id, name, state, location_id, location_dest_id
      FROM stock_picking
      WHERE id = $1
      FOR UPDATE
      `,
            [picking_id]
        );

        if (pickingResult.rowCount === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                title: "Picking no encontrado",
                message: "El traslado no existe",
            });
        }

        const picking = pickingResult.rows[0];
        console.log(picking);
        // idempotencia: si ya está done, devuelve OK sin tocar inventario
        if (picking.state === "done") {
            await client.query("ROLLBACK");
            return res.status(200).json({
                success: true,
                title: "Ya finalizado",
                message: "El picking ya estaba en estado done",
                data: { pickingId: picking.id, pickingName: picking.name },
            });
        }

        if (picking.state === "cancel") {
            await client.query("ROLLBACK");
            return res.status(409).json({
                success: false,
                title: "Picking cancelado",
                message: "No se puede finalizar un picking cancelado",
            });
        }

        if (picking.state === "draft") {
            await client.query("ROLLBACK");
            console.log("DRAFT");
            return res.status(409).json({
                success: false,
                title: "No confirmado",
                message: "El picking está en draft. Debes confirmarlo antes de finalizar.",
            });
        }

        // ----------------------------------------------------
        // 2) Validar receiving location (debe ser RECEIVING)
        // ----------------------------------------------------
        const receivingLocationResult = await client.query(
            `
      SELECT id, code, warehouse_id
      FROM locations
      WHERE id = $1
        AND is_active = true
        AND location_type = 'RECEIVING'
      LIMIT 1
      `,
            [receiving_location_id]
        );

        if (receivingLocationResult.rowCount === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                title: "Ubicación inválida",
                message: "La ubicación no existe, no está activa o no es de tipo RECEIVING",
            });
        }

        const receivingLocation = receivingLocationResult.rows[0];

        // Validación: la ubicación seleccionada debe pertenecer al almacén destino del picking
        if (Number(receivingLocation.warehouse_id) !== Number(picking.location_dest_id)) {
            await client.query("ROLLBACK");
            return res.status(409).json({
                success: false,
                title: "Ubicación incorrecta",
                message: "Esa ubicación no pertenece al almacén destino del picking",
            });
        }

        // --------------------------------------------
        // 3) Traer stock_moves (lock) + products join
        // --------------------------------------------
        const movesResult = await client.query(
            `
      SELECT
        sm.id,
        sm.product_id,
        sm.product_qty::float AS product_qty,
        sm.quantity_done::float AS quantity_done,
        sm.state,
        p.sku,
        p.description
      FROM stock_move sm
      JOIN products p ON p.id = sm.product_id
      WHERE sm.picking_id = $1
        AND sm.state NOT IN ('done', 'cancel')
      FOR UPDATE
      `,
            [picking_id]
        );

        if (movesResult.rowCount === 0) {
            await client.query("ROLLBACK");
            return res.status(409).json({
                success: false,
                title: "Sin líneas",
                message: "No hay movimientos pendientes para este picking",
            });
        }

        const moves = movesResult.rows;

        // --------------------------------------------
        // 4) Validar diferencias y permiso del usuario
        // --------------------------------------------
        const hasDifferences = moves.some(
            (m) => Number(m.product_qty) !== Number(m.quantity_done)
        );

        if (hasDifferences) {
            // 🔐 Verificar permiso desde users.permissions JSON
            const permResult = await client.query(
                `
                SELECT permissions
                FROM users
                WHERE id = $1
                    AND is_active = true
                LIMIT 1
                `,
                [userId]
            );

            if (permResult.rowCount === 0) {
                await client.query("ROLLBACK");
                return res.status(403).json({
                    success: false,
                    title: "Usuario inválido",
                    message: "El usuario no existe o está inactivo",
                });
            }

            // 📦 permissions JSON completo
            const permissions = permResult.rows[0].permissions || {};

            // 🔎 buscar permiso específico
            const allowed =
                permissions?.warehouse_transfer?.can_receive_transfer_differences === true;

            // ❌ Si NO tiene permiso → bloquear
            if (!allowed) {
                await client.query("ROLLBACK");

                const diffList = moves
                    .filter((m) => Number(m.product_qty) !== Number(m.quantity_done))
                    .map((m) => `${m.sku} (ordered:${m.product_qty}, done:${m.quantity_done})`)
                    .join(", ");

                return res.status(409).json({
                    success: false,
                    title: "Diferencias no permitidas",
                    message: `No tienes permiso para finalizar con diferencias. ${diffList}`,
                });
            }

            // ✅ Si tiene permiso → continúa normal
            console.log("🟢 Usuario con permiso para cerrar con diferencias");
        }

        // ---------------------------------------------------------
        // 5) Por cada stock_move: actualizar stock_move_line
        //    - location_dest_id = receiving_location_id
        //    - qty_done = quantity_done (pero evitando duplicación)
        //    - state = 'done'
        // ---------------------------------------------------------
        const moveIds = moves.map((m) => m.id);

        // Traer todas las move_lines de esos moves (lock)
        const moveLinesResult = await client.query(
            `
      SELECT
  sml.id,
  sml.move_id,
  sml.location_id,
  sml.location_dest_id,
  sml.qty_done::float AS qty_done
FROM stock_move_line sml
WHERE sml.move_id = ANY($1)
ORDER BY sml.move_id, sml.id
FOR UPDATE
      `,
            [moveIds]
        );

        if (moveLinesResult.rowCount === 0) {
            await client.query("ROLLBACK");
            return res.status(409).json({
                success: false,
                title: "Sin detalle",
                message: "No existen stock_move_line para este picking. No se puede finalizar.",
            });
        }

        const moveLines = moveLinesResult.rows;

        // Indexar move_lines por move_id
        const moveLinesByMove = new Map();
        for (const ml of moveLines) {
            if (!moveLinesByMove.has(ml.move_id)) moveLinesByMove.set(ml.move_id, []);
            moveLinesByMove.get(ml.move_id).push(ml);
        }

        // Actualizar move_lines:
        // Regla simple y segura:
        // - Todas las líneas: location_dest_id = receiving_location_id y state='done'
        // - Solo la primera línea del move tendrá qty_done = move.quantity_done; las demás qty_done = 0
        for (const mv of moves) {
            const lines = moveLinesByMove.get(mv.id) || [];
            if (lines.length === 0) continue;

            let remaining = Number(mv.quantity_done) || 0;

            for (let i = 0; i < lines.length; i++) {
                const ml = lines[i];

                const qtyToSet = i === 0 ? remaining : 0;

                await client.query(
                    `
          UPDATE stock_move_line
          SET
            location_dest_id = $1,
            qty_done = $2,
            state = 'done'
          WHERE id = $3
          `,
                    [receiving_location_id, qtyToSet, ml.id]
                );
            }

            // (Opcional) marcar el move done también
            await client.query(
                `
        UPDATE stock_move
        SET state = 'done'
        WHERE id = $1
        `,
                [mv.id]
            );
        }

        // ---------------------------------------------------------
        // 6) Agrupar movimientos por (sku, origin, destination)
        //    usando las stock_move_line ya actualizadas
        // ---------------------------------------------------------
        const groupedResult = await client.query(
            `
      SELECT
        p.sku,
        sml.location_id AS from_location_id,
        sml.location_dest_id AS to_location_id,
        SUM(sml.qty_done)::float AS qty
      FROM stock_move_line sml
      JOIN stock_move sm ON sm.id = sml.move_id
      JOIN products p ON p.id = sm.product_id
      WHERE sm.picking_id = $1
        AND sml.state = 'done'
        AND sml.qty_done > 0
      GROUP BY p.sku, sml.location_id, sml.location_dest_id
      ORDER BY p.sku
      `,
            [picking_id]
        );

        const grouped = groupedResult.rows;

        // Si no hay qty_done > 0, igual puedes cerrar picking (depende de negocio)
        // Aquí lo permitimos.
        // ---------------------------------------------------------
        // 7) Actualizar inventory_by_location:
        //    - Restar en origen
        //    - Sumar en destino
        // ---------------------------------------------------------
        // Necesitamos warehouse_id para cada location involucrada
        const involvedLocationIds = [
            ...new Set(
                grouped.flatMap((g) => [Number(g.from_location_id), Number(g.to_location_id)])
            ),
        ];

        const locationWarehouseMap = new Map();
        if (involvedLocationIds.length > 0) {
            const locMapResult = await client.query(
                `
        SELECT id, warehouse_id
        FROM locations
        WHERE id = ANY($1)
        `,
                [involvedLocationIds]
            );

            for (const row of locMapResult.rows) {
                locationWarehouseMap.set(Number(row.id), Number(row.warehouse_id));
            }
        }

        // ✅ En vez de upsert masivo, movemos inventario usando el servicio
        // grouped viene del query que agrupa por sku, from_location_id, to_location_id, qty

        for (const g of grouped) {
            const sku = g.sku;
            const fromLocationId = Number(g.from_location_id);
            const toLocationId = Number(g.to_location_id);
            const qty = Number(g.qty) || 0;

            if (qty <= 0) continue;

            // warehouseId: en tu caso, el destino pertenece al warehouse del picking
            // pero para mover inventario entre locations, lo ideal es usar el warehouse del ORIGEN (o validar ambos iguales)
            const fromWh = locationWarehouseMap.get(fromLocationId);
            const toWh = locationWarehouseMap.get(toLocationId);

            if (!fromWh || !toWh) {
                await client.query("ROLLBACK");
                return res.status(409).json({
                    success: false,
                    title: "Ubicación incompleta",
                    message: "No se pudo determinar el warehouse_id para una ubicación involucrada",
                });
            }

            // destino debe ser el warehouse destino del picking
            if (Number(toWh) !== Number(picking.location_dest_id)) {
                await client.query("ROLLBACK");
                return res.status(409).json({
                    success: false,
                    title: "Destino inválido",
                    message: "La ubicación de recepción no pertenece al almacén destino del traslado",
                });
            }

            try {
                await moveInventoryBetweenLocations(client, {
                    warehouseId: Number(fromWh),      // o toWh (son iguales si validas)
                    productSku: sku,
                    fromLocationId,
                    toLocationId,
                    qty,
                });
            } catch (err) {
                await client.query("ROLLBACK");

                // 🎯 Normalizar errores del servicio a tu formato backend
                const code = err?.code;
                const msg = err?.message;

                if (code === "ORIGIN_NOT_FOUND") {
                    return res.status(409).json({
                        success: false,
                        title: "Inventario origen no encontrado",
                        message: `No existe inventario en ubicación origen para SKU ${sku} (loc ${fromLocationId})`,
                    });
                }

                if (code === "QTY_EXCEEDS_AVAILABLE") {
                    return res.status(409).json({
                        success: false,
                        title: "Stock insuficiente",
                        message: `Cantidad mayor a la disponible en origen para SKU ${sku}. Origen loc ${fromLocationId}, qty ${qty}`,
                    });
                }

                return res.status(500).json({
                    success: false,
                    title: "Error moviendo inventario",
                    message: msg || "Error inesperado moviendo inventario entre ubicaciones",
                });
            }
        }

        // ---------------------------------------------------------
        // 8) Insert masivo en inventory_movements (historial)
        //    reference_type='stock.move' reference_id=move_id
        // ---------------------------------------------------------
        // Nota: tu requerimiento dice "reference_id = stock_move.id"
        // Como estamos agrupando, un grupo puede representar múltiples moves.
        // Solución: insertar movimientos POR MOVE (más exacto) o
        // insertar agrupado con reference_id = pickingId.
        //
        // Te lo dejo exacto por MOVE, sin agrupar por move_id:
        const movementsResult = await client.query(
            `
      SELECT
        sm.id AS move_id,
        p.sku,
        sml.location_id AS from_location_id,
        sml.location_dest_id AS to_location_id,
        SUM(sml.qty_done)::float AS qty
      FROM stock_move_line sml
      JOIN stock_move sm ON sm.id = sml.move_id
      JOIN products p ON p.id = sm.product_id
      WHERE sm.picking_id = $1
        AND sml.state = 'done'
        AND sml.qty_done > 0
      GROUP BY sm.id, p.sku, sml.location_id, sml.location_dest_id
      `,
            [picking_id]
        );

        const moveGroups = movementsResult.rows;

        if (moveGroups.length > 0) {
            const moveValues = [];
            const moveParams = [];

            moveGroups.forEach((row, i) => {
                const base = i * 7;
                moveValues.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7})`);
                moveParams.push(
                    row.sku,
                    row.from_location_id,
                    row.to_location_id,
                    row.qty,
                    "MOVE",
                    "stock.move",
                    String(row.move_id)
                );
            });

            await client.query(
                `
        INSERT INTO inventory_movements
          (product_sku, from_location_id, to_location_id, qty, movement_type, reference_type, reference_id)
        VALUES
          ${moveValues.join(",")}
        `,
                moveParams
            );
        }

        // ---------------------------------------------------------
        // 9) Marcar picking DONE (al final)
        // ---------------------------------------------------------
        await client.query(
            `
  UPDATE stock_picking
  SET state = 'done'
  WHERE id = $1
  `,
            [picking_id]
        );
        await client.query("COMMIT");

        return res.status(200).json({
            success: true,
            title: "Recepción finalizada",
            message: "El picking fue finalizado correctamente",
            data: {
                pickingId: picking.id,
                pickingName: picking.name,
                receivingLocationId: receiving_location_id,
                hasDifferences,
                movedLines: moveGroups.length,
                groupedInventoryRows: grouped.length,
            },
        });
    } catch (error) {
        try {
            await client.query("ROLLBACK");
        } catch (_) { }

        console.error("❌ closeWarehouseTransferReceptionFinal:", error);

        return res.status(500).json({
            success: false,
            title: "Error interno",
            message: "Error finalizando el picking",
            error: error.message,
        });
    } finally {
        client.release();
    }
}


//Start putaway transfer pick session
export async function authorizeWarehouseSession(req, res) {
    try {

        //const userId = req.user?.id;
        //🚨🚨🚨🚨🚨🚨🚨QUITAR LO DE ABAJO
        const userId = 1;

        if (!userId) {
            throw new AppError("User not authenticated", 401);
        }

        // 🔹 1. Buscar almacenes activos
        const query = `
      SELECT id, code, name
      FROM warehouses
      WHERE status = 'ACTIVE'
      ORDER BY name ASC;
    `;

        const { rows: warehouses } = await db.query(query);
        const total = warehouses.length;

        // 🔹 2. Validar cantidad de almacenes
        if (total <= 1) {
            return res.status(200).json({
                success: true,
                status: "INACTIVE",
                message: total === 0
                    ? "No active warehouses found. Transfer not available."
                    : "Only one warehouse available. Transfer requires at least two warehouses.",
                warehouses_count: total,
                warehouses: warehouses
            });
        }

        // 🔹 3. Buscar picking interno abierto y NO locked
        const pickingSearch = `
  SELECT id, name, location_id, location_dest_id
  FROM stock_picking
  WHERE picking_type = 'internal'
  AND state IN ('draft','confirmed','assigned')
  AND COALESCE(locked,false) = false
  ORDER BY id DESC
  LIMIT 1;
`;

        const { rows: pickingRows } = await db.query(pickingSearch);

        let picking;

        // 🟢 4. Si existe picking abierto → usarlo
        if (pickingRows.length > 0) {
            picking = pickingRows[0];
        }
        // 🟢 5. Si NO existe → crear uno
        else {
            const { rows } = await db.query(`
        INSERT INTO stock_picking (
          picking_type,
          state,
          user_id,
          create_date
        )
        VALUES ('internal','draft',$1,now())
        RETURNING id, name, location_id, location_dest_id;
      `, [userId]);

            picking = rows[0];
        }



        //BUSCAR STOCK MOVE POR EL PICKING EXISTENTE
        const pendingQuery = `
            SELECT 
            sm.id,
            sm.product_id,
            sm.product_qty,
            sm.state,

            p.sku,
            p.description,
            p.uom

            FROM stock_move sm
            JOIN products p ON p.id = sm.product_id

            WHERE sm.picking_id = $1
            AND sm.state NOT IN ('done','cancel')

            AND p.status = 'ACTIVE'
            AND p.deleted_erp = false

            ORDER BY sm.id ASC
            `;

        const { rows: pendingLines } = await db.query(pendingQuery, [picking.id]);

        return res.status(200).json({
            success: true,
            status: "ACTIVE",
            message: "Warehouse transfer session ready",
            warehouses_count: total,
            warehouses,

            picking: {
                pickingId: picking.id,
                name: picking.name,
                location_id: picking.location_id,
                location_dest_id: picking.location_dest_id
            },

            pendingLines: pendingLines || []
        });



    } catch (error) {
        console.error("authorizeWarehouseSession error:", error);

        return res.status(500).json({
            success: false,
            status: "ERROR",
            message: "Server error",
            error: error.message
        });
    }
}

//set up location origen
export async function settingLocationOrigin(req, res) {

    console.log("BODY LLEGANDO:", req.body);

    try {
        const { picking_id, warehouse_id } = req.body;

        console.log(picking_id);
        console.log(warehouse_id);

        // 🔹 Validar que venga el id
        if (!picking_id) {
            return res.status(400).json({
                success: false,
                message: "picking_id es requerido"
            });
        }

        // 🔹 Validar input
        if (!warehouse_id) {
            return res.status(400).json({
                success: false,
                message: "warehouse_id es requerido"
            });
        }

        // 🔹 Query validar picking elegible
        const query = `
      SELECT id, state, picking_type
      FROM stock_picking
      WHERE id = $1
        AND picking_type = 'internal'
        AND state NOT IN ('done', 'cancel')
      LIMIT 1;
    `;

        const { rows } = await db.query(query, [picking_id]);

        // 🔴 Si no existe o no es válido
        if (rows.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Picking inválido: no existe, no es interno, o ya está done/cancel."
            });
        }

        // 🟢 Picking válido
        const picking = rows[0];

        //-------------------------

        // 🔹 Query validar warehouse activo
        const warehouseQuery = `
            SELECT id, code, name, status
            FROM warehouses
            WHERE id = $1
                AND status = 'ACTIVE'
            LIMIT 1;
            `;


        const warehouseResult = await db.query(warehouseQuery, [warehouse_id]);

        if (warehouseResult.rows.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Warehouse inválido o inactivo."
            });
        }

        const warehouse = warehouseResult.rows[0];

        // 🔹 PASO 4: actualizar location origen
        const updateQuery = `
            UPDATE stock_picking
            SET location_id = $1
            WHERE id = $2
            RETURNING id, location_id, location_dest_id, state, picking_type, write_date;
            `;

        const updateResult = await db.query(updateQuery, [warehouse_id, picking_id]);

        if (updateResult.rows.length === 0) {
            return res.status(400).json({
                success: false,
                message: "No se pudo actualizar el picking."
            });
        }

        const updatedPicking = updateResult.rows[0];

        return res.status(200).json({
            success: true,
            message: "Picking validado y location origen configurado",
            picking_before_update: picking,
            warehouse: warehouse,
            picking_updated: updatedPicking
        });


    } catch (error) {
        console.error("Error validando picking:", error);

        return res.status(500).json({
            success: false,
            message: "Error del servidor",
            error: error.message
        });
    }
}


// set up destination location
export async function settingLocationDestination(req, res) {
    try {
        const { picking_id, warehouse_id } = req.body;

        // 🔹 Validate inputs
        if (!picking_id) {
            return res.status(400).json({
                success: false,
                message: "picking_id is required"
            });
        }

        if (!warehouse_id) {
            return res.status(400).json({
                success: false,
                message: "warehouse_id is required"
            });
        }

        // =====================================================
        // 🔹 STEP 1: validate picking
        // =====================================================
        const pickingQuery = `
            SELECT id, state, picking_type
            FROM stock_picking
            WHERE id = $1
              AND picking_type = 'internal'
              AND state NOT IN ('done','cancel')
            LIMIT 1;
        `;

        const pickingResult = await db.query(pickingQuery, [picking_id]);

        if (pickingResult.rows.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid picking: does not exist, is not internal, or already done/cancelled."
            });
        }

        const picking = pickingResult.rows[0];

        // =====================================================
        // 🔹 STEP 2: validate active warehouse
        // =====================================================
        const warehouseQuery = `
            SELECT id, code, name, status
            FROM warehouses
            WHERE id = $1
              AND status = 'ACTIVE'
            LIMIT 1;
        `;

        const warehouseResult = await db.query(warehouseQuery, [warehouse_id]);

        if (warehouseResult.rows.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid or inactive warehouse."
            });
        }

        const warehouse = warehouseResult.rows[0];

        // =====================================================
        // 🔹 STEP 3: update destination location
        // write_date updates automatically via trigger
        // =====================================================
        const updateQuery = `
            UPDATE stock_picking
            SET location_dest_id = $1
            WHERE id = $2
            RETURNING id, location_id, location_dest_id, state, picking_type, write_date;
        `;

        const updateResult = await db.query(updateQuery, [warehouse_id, picking_id]);

        if (updateResult.rows.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Failed to update picking destination."
            });
        }

        const updatedPicking = updateResult.rows[0];

        // =====================================================
        // 🟢 RESPONSE
        // =====================================================
        return res.status(200).json({
            success: true,
            message: "Destination location configured successfully",
            picking_before_update: picking,
            warehouse: warehouse,
            picking_updated: updatedPicking
        });

    } catch (error) {
        console.error("Error setting destination location:", error);

        return res.status(500).json({
            success: false,
            message: "Server error",
            error: error.message
        });
    }
}


// Guardar producto en un traslado interno
export async function addProductToInternalPicking(req, res) {
    let client;
    let transactionOpen = false;

    try {
        const {
            picking_id,
            product_id,
            qty,
            location_id,
            warehouse_id,
            warehouse_name,
            warehouse_dest_id,
            warehouse_dest_name
        } = req.body;

        const user_id = req.user?.id;
        const qtyToAdd = Number(qty);

        console.log("PICKING ID:", picking_id);
        console.log("PRODUCT ID:", product_id);
        console.log("SOURCE WAREHOUSE ID:", warehouse_id);
        console.log("DESTINATION WAREHOUSE ID:", warehouse_dest_id);
        console.log("SOURCE WAREHOUSE NAME:", warehouse_name);
        console.log("DESTINATION WAREHOUSE NAME:", warehouse_dest_name);
        console.log("USER ID:", user_id);
        console.log("QTY:", qty);

        // =====================================================
        // 1) VALIDAR PARÁMETROS
        // =====================================================
        if (!user_id) {
            return res.status(401).json({
                success: false,
                message: "Usuario no autenticado."
            });
        }

        if (
            !picking_id ||
            !product_id ||
            !location_id ||
            !warehouse_id ||
            !warehouse_dest_id ||
            qty === undefined ||
            qty === null ||
            qty === ""
        ) {
            return res.status(400).json({
                success: false,
                message: "Faltan datos requeridos para guardar el traslado."
            });
        }

        if (!Number.isFinite(qtyToAdd) || qtyToAdd <= 0) {
            return res.status(400).json({
                success: false,
                message: "La cantidad debe ser mayor que cero."
            });
        }

        const validLocalId = (value) =>
            Number.isInteger(Number(value)) &&
            Number(value) > 0;

        if (
            !validLocalId(picking_id) ||
            !validLocalId(product_id) ||
            !validLocalId(location_id) ||
            !validLocalId(warehouse_id) ||
            !validLocalId(warehouse_dest_id)
        ) {
            return res.status(400).json({
                success: false,
                message: "El picking, producto, almacén o ubicación tiene un ID inválido."
            });
        }

        if (Number(warehouse_id) === Number(warehouse_dest_id)) {
            return res.status(400).json({
                success: false,
                message: "El almacén de origen y el de destino deben ser diferentes."
            });
        }

        client = await db.connect();

        await client.query("BEGIN");
        transactionOpen = true;

        // Revierte la transacción y envía una respuesta controlada.
        const reject = async (status, body) => {
            await client.query("ROLLBACK");
            transactionOpen = false;

            return res.status(status).json({
                success: false,
                ...body
            });
        };

        // =====================================================
        // 2) BLOQUEAR Y VALIDAR EL PICKING
        // =====================================================
        const pickingR = await client.query(
            `
            SELECT
                id,
                name,
                state,
                picking_type,
                location_id,
                location_dest_id,
                locked
            FROM stock_picking
            WHERE id = $1
            FOR UPDATE
            `,
            [picking_id]
        );

        if (pickingR.rowCount === 0) {
            return reject(404, {
                message: "El picking no existe."
            });
        }

        const picking = pickingR.rows[0];

        if (["done", "cancel"].includes(String(picking.state))) {
            return reject(400, {
                message: "El picking ya está finalizado o cancelado."
            });
        }

        if (picking.locked === true) {
            return reject(400, {
                message: `El picking ${picking.name} está cerrado para modificaciones.`
            });
        }

        if (String(picking.picking_type) !== "internal") {
            return reject(400, {
                message: "El picking no corresponde a un traslado interno."
            });
        }

        // En este flujo, stock_picking.location_id contiene
        // el ID local del almacén de origen.
        if (Number(picking.location_id) !== Number(warehouse_id)) {
            return reject(400, {
                message: "El almacén de origen no coincide con el picking."
            });
        }

        if (
            Number(picking.location_dest_id) !==
            Number(warehouse_dest_id)
        ) {
            return reject(400, {
                message: "El almacén de destino no coincide con el picking."
            });
        }

        const sourceWarehouseId = Number(picking.location_id);

        // =====================================================
        // 3) VALIDAR ALMACENES Y OBTENER LOCATIONID ERP
        // =====================================================
        const warehouseR = await client.query(
            `
            SELECT
                id,
                erp_location_id,
                erp_warehouse_id
            FROM warehouses
            WHERE id IN ($1, $2)
              AND status = 'ACTIVE'
            `,
            [sourceWarehouseId, Number(warehouse_dest_id)]
        );

        if (warehouseR.rowCount !== 2) {
            return reject(400, {
                message: "El almacén de origen o destino no existe o está inactivo."
            });
        }

        const sourceWarehouse = warehouseR.rows.find(
            (row) => Number(row.id) === sourceWarehouseId
        );

        // LocationID es un GUID de Adm Cloud; NO es warehouse_id
        // ni locations.id de la base de datos local.
        const erpLocationId = String(
            sourceWarehouse?.erp_location_id ||
            sourceWarehouse?.erp_warehouse_id ||
            ""
        ).trim();

        if (!erpLocationId) {
            return reject(400, {
                code: "ORIGIN_WAREHOUSE_WITHOUT_ERP_ID",
                message:
                    "El almacén de origen no tiene un LocationID de Adm Cloud configurado."
            });
        }

        // =====================================================
        // 4) VALIDAR UBICACIÓN FÍSICA LOCAL DE ORIGEN
        // =====================================================
        const sourceLocationR = await client.query(
            `
            SELECT id
            FROM locations
            WHERE id = $1
              AND warehouse_id = $2
              AND is_active = true
              AND location_type = 'STORAGE'
            LIMIT 1
            `,
            [Number(location_id), sourceWarehouseId]
        );

        if (sourceLocationR.rowCount === 0) {
            return reject(400, {
                code: "LOCATION_NOT_IN_ORIGIN_WAREHOUSE",
                message:
                    "La ubicación escaneada no está activa, no es de almacenamiento o no pertenece al almacén de origen."
            });
        }

        // =====================================================
        // 5) VALIDAR PRODUCTO Y OBTENER ITEMID ERP
        // =====================================================
        const productR = await client.query(
            `
            SELECT
                id,
                uom_id,
                sku,
                erp_id
            FROM products
            WHERE id = $1
              AND deleted_erp = false
              AND status = 'ACTIVE'
            LIMIT 1
            `,
            [Number(product_id)]
        );

        if (productR.rowCount === 0) {
            return reject(400, {
                message: "El producto no existe o está inactivo."
            });
        }

        const product = productR.rows[0];
        const sku = product.sku;
        const productUomId = product.uom_id;
        const erpItemId = String(product.erp_id || "").trim();

        if (!erpItemId) {
            return reject(400, {
                code: "PRODUCT_WITHOUT_ERP_ID",
                message:
                    "El producto no tiene un ItemID de Adm Cloud configurado."
            });
        }

        // =====================================================
        // 6) VALIDAR INVENTARIO LOCAL EN UBICACIÓN ESCANEADA
        // =====================================================
        const invR = await client.query(
            `
            SELECT
                id,
                qty_available
            FROM inventory_by_location
            WHERE product_sku = $1
              AND warehouse_id = $2
              AND location_id = $3
            FOR UPDATE
            `,
            [sku, sourceWarehouseId, Number(location_id)]
        );

        if (invR.rowCount === 0) {
            return reject(400, {
                code: "NO_STOCK_IN_LOCATION",
                message:
                    "El producto no tiene inventario en la ubicación escaneada."
            });
        }

        if (invR.rowCount > 1) {
            return reject(500, {
                code: "DUPLICATE_INVENTORY_ROWS",
                message:
                    "Se encontraron varias filas de inventario para el mismo producto y ubicación."
            });
        }

        const localQtyAvailable = Number(invR.rows[0].qty_available);

        if (!Number.isFinite(localQtyAvailable)) {
            return reject(500, {
                code: "INVALID_LOCAL_STOCK",
                message:
                    "No se pudo interpretar la cantidad disponible en el WMS."
            });
        }

        if (localQtyAvailable < qtyToAdd) {
            return reject(400, {
                code: "INSUFFICIENT_LOCAL_STOCK",
                message:
                    `Inventario insuficiente en la ubicación escaneada. ` +
                    `Disponible: ${localQtyAvailable}; solicitado: ${qtyToAdd}.`
            });
        }

        // =====================================================
        // 7) BUSCAR LÍNEA EXISTENTE Y CALCULAR TOTAL A VALIDAR
        // =====================================================
        const existingMoveR = await client.query(
            `
            SELECT
                id,
                product_qty,
                reserved_qty,
                state
            FROM stock_move
            WHERE picking_id = $1
              AND product_id = $2
              AND state NOT IN ('cancel', 'done')
            LIMIT 1
            FOR UPDATE
            `,
            [Number(picking_id), Number(product_id)]
        );

        const existingMove = existingMoveR.rows[0] ?? null;

        const previousQty = existingMove
            ? Number(existingMove.product_qty)
            : 0;

        if (!Number.isFinite(previousQty) || previousQty < 0) {
            return reject(500, {
                code: "INVALID_MOVE_QUANTITY",
                message:
                    "La cantidad actual de la línea de traslado es inválida."
            });
        }

        // Ejemplo: ya había 7 en esta línea y ahora agregan 5.
        // Adm Cloud debe confirmar al menos 12, no solamente 5.
        const totalQtyToValidate = previousQty + qtyToAdd;

        // =====================================================
        // 8) VALIDAR EXISTENCIA EN ADM CLOUD
        // =====================================================
        const stockCheck = await validateTransferStock(
            erpItemId,
            erpLocationId,
            totalQtyToValidate
        );

        console.log("📦 STOCK CHECK ADM CLOUD:", {
            erpItemId,
            erpLocationId,
            qtyToAdd,
            totalQtyToValidate,
            result: stockCheck
        });

        if (!stockCheck?.approved) {
            return reject(400, {
                code:
                    stockCheck?.code ||
                    "ERP_STOCK_NOT_APPROVED",

                message:
                    stockCheck?.message ||
                    "Adm Cloud no aprobó la cantidad solicitada para el traslado.",

                qty_requested_in_this_scan: qtyToAdd,
                qty_requested_total: totalQtyToValidate,
                qty_available_erp:
                    stockCheck?.qtyAvailable ?? null
            });
        }

        // A partir de aquí se permite modificar el picking
        // y mover el inventario local.

        // =====================================================
        // 9) CONFIRMAR PICKING SI ESTABA EN DRAFT
        // =====================================================
        if (String(picking.state) === "draft") {
            await client.query(
                `
                UPDATE stock_picking
                SET
                    state = 'confirmed',
                    write_date = NOW()
                WHERE id = $1
                `,
                [Number(picking_id)]
            );
        }

        // =====================================================
        // 10) OBTENER O CREAR UBICACIÓN DEL USUARIO
        // =====================================================
        const userLocation = await getUserActiveLocation(
            client,
            user_id,
            sourceWarehouseId
        );

        if (!userLocation) {
            return reject(400, {
                message: "El usuario no tiene una ubicación activa asignada."
            });
        }

        if (
            Number(userLocation.warehouse_id) !==
            sourceWarehouseId
        ) {
            return reject(400, {
                message:
                    "La ubicación del usuario no pertenece al almacén de origen."
            });
        }

        // =====================================================
        // 11) CREAR O ACTUALIZAR STOCK_MOVE
        // =====================================================
        let move;
        let referenceMoveId;

        if (existingMove) {
            const updMoveR = await client.query(
                `
                UPDATE stock_move
                SET
                    product_qty = $1,
                    state = 'confirmed',
                    write_date = NOW(),
                    user_id = $2,
                    user_location = $3,
                    product_uom_id =
                        COALESCE(product_uom_id, $4)
                WHERE id = $5
                RETURNING *
                `,
                [
                    totalQtyToValidate,
                    user_id,
                    userLocation.id,
                    productUomId,
                    existingMove.id
                ]
            );

            move = updMoveR.rows[0];
            referenceMoveId = existingMove.id;
        } else {
            const insMoveR = await client.query(
                `
                INSERT INTO stock_move (
                    name,
                    reference,
                    state,
                    product_id,
                    product_qty,
                    quantity_done,
                    warehouse_id,
                    warehouse_dest_id,
                    picking_id,
                    create_date,
                    user_id,
                    product_uom_id,
                    user_location
                )
                VALUES (
                    $1,
                    $2,
                    'confirmed',
                    $3,
                    $4,
                    0,
                    $5,
                    $6,
                    $7,
                    NOW(),
                    $8,
                    $9,
                    $10
                )
                RETURNING *
                `,
                [
                    `MOVE-${Date.now()}`,
                    picking.name,
                    Number(product_id),
                    qtyToAdd,
                    sourceWarehouseId,
                    Number(warehouse_dest_id),
                    Number(picking_id),
                    user_id,
                    productUomId,
                    userLocation.id
                ]
            );

            move = insMoveR.rows[0];
            referenceMoveId = move.id;
        }

        // =====================================================
        // 12) MOVER INVENTARIO LOCAL AL USER-HAND
        // =====================================================
        await moveInventoryBetweenLocations(client, {
            warehouseId: sourceWarehouseId,
            productSku: sku,
            fromLocationId: Number(location_id),
            toLocationId: Number(userLocation.id),
            qty: qtyToAdd
        });

        // =====================================================
        // 13) REGISTRAR MOVIMIENTO LOCAL
        // =====================================================
        const movementResult = await createInventoryMovement(
            client,
            {
                productSku: sku,
                fromLocationId: Number(location_id),
                toLocationId: Number(userLocation.id),
                qty: qtyToAdd,
                movementType: "MOVE",
                referenceType: "stock.move",
                referenceId: referenceMoveId,
                createdBy: user_id,
                note:
                    `Transfer from ${location_id} ` +
                    `to ${userLocation.id}`
            }
        );

        // =====================================================
        // 14) CONFIRMAR TRANSACCIÓN
        // =====================================================
        await client.query("COMMIT");
        transactionOpen = false;

        return res.status(200).json({
            success: true,
            message: "Producto agregado al traslado correctamente.",
            picking_id,

            product: {
                product_id,
                sku,
                qty_added: qtyToAdd
            },

            stock_move: {
                move_id: move.id,
                total_qty_in_move: move.product_qty,
                state: move.state
            },

            admcloud_stock_check: {
                qty_requested_total: totalQtyToValidate,
                qty_available: stockCheck.qtyAvailable
            },

            inventory_movement:
                movementResult.rows[0]
        });
    } catch (error) {
        if (client && transactionOpen) {
            try {
                await client.query("ROLLBACK");
            } catch (rollbackError) {
                console.error(
                    "Error revirtiendo addProductToInternalPicking:",
                    rollbackError
                );
            }
        }

        console.error(
            "🔥 ERROR REAL addProductToInternalPicking:",
            error
        );

        return res.status(error?.status || 500).json({
            success: false,
            code: error?.code || "SAVE_INTERNAL_PICKING_ERROR",
            message:
                error?.message ||
                "Error inesperado al guardar el producto en el traslado."
        });
    } finally {
        client?.release();
    }
}

//CLean all picking locations
export async function clearPickingLocations(req, res) {
    try {
        const { picking_id } = req.body;

        if (!picking_id) {
            return res.status(400).json({
                success: false,
                message: "picking_id requerido"
            });
        }

        // 🔎 buscar picking
        const pickingQuery = `
      SELECT id, state
      FROM stock_picking
      WHERE id = $1
      LIMIT 1
    `;
        const { rows } = await db.query(pickingQuery, [picking_id]);

        if (rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Picking no encontrado"
            });
        }

        const picking = rows[0];

        // ❌ no permitir si ya terminado
        if (["done", "cancel"].includes(picking.state)) {
            return res.status(400).json({
                success: false,
                message: "No se puede modificar un picking finalizado"
            });
        }

        // 🧹 limpiar locations
        await db.query(
            `
      UPDATE stock_picking
      SET 
        location_id = NULL,
        location_dest_id = NULL,
        write_date = NOW()
      WHERE id = $1
      `,
            [picking_id]
        );

        return res.json({
            success: true,
            message: "Almacenes limpiados correctamente"
        });

    } catch (error) {
        console.error("clearPickingLocations error:", error);

        return res.status(500).json({
            success: false,
            message: "Error limpiando almacenes",
            error: error.message
        });
    }
}

// Cancelar una línea de traslado y revertir sus movimientos de inventario.
export async function deleteWarehouseTransferLine(req, res) {
    const userId = req.user?.id;
    const deleteLineId = Number(req.body?.deleteLineId);

    if (!userId) {
        return res.status(401).json({
            success: false,
            message: "Usuario no autenticado."
        });
    }

    if (
        !Number.isInteger(deleteLineId) ||
        deleteLineId <= 0
    ) {
        return res.status(400).json({
            success: false,
            message: "deleteLineId debe ser un ID válido."
        });
    }

    let client;
    let transactionOpen = false;

    try {
        client = await db.connect();

        await client.query("BEGIN");
        transactionOpen = true;

        // Revierte la transacción antes de responder.
        const fail = async (status, data) => {
            if (transactionOpen) {
                await client.query("ROLLBACK");
                transactionOpen = false;
            }

            return res.status(status).json({
                success: false,
                ...data
            });
        };

        // -------------------------------------------------
        // 1. VALIDAR USUARIO Y LEER PERMISOS
        // -------------------------------------------------
        const userQuery = await client.query(
            `
            SELECT permissions
            FROM users
            WHERE id = $1
              AND is_active = true
            LIMIT 1
            `,
            [userId]
        );

        if (userQuery.rowCount === 0) {
            return fail(403, {
                message: "Usuario no activo o no existe."
            });
        }

        const permissions =
            userQuery.rows[0].permissions || {};

        const canDeleteOtherUsersLines =
            permissions?.warehouse_transfer
                ?.delete_stock_line === true;

        // -------------------------------------------------
        // 2. BUSCAR EL PICKING ASOCIADO A LA LÍNEA
        // -------------------------------------------------
        const lineReference = await client.query(
            `
            SELECT picking_id
            FROM stock_move
            WHERE id = $1
            LIMIT 1
            `,
            [deleteLineId]
        );

        if (lineReference.rowCount === 0) {
            return fail(404, {
                title: "Línea no encontrada",
                message:
                    "La línea de traslado no existe."
            });
        }

        const pickingId =
            lineReference.rows[0].picking_id;

        console.log("🗑 LÍNEA:", deleteLineId);
        console.log("📦 PICKING:", pickingId);

        // -------------------------------------------------
        // 3. BLOQUEAR Y VALIDAR EL PICKING
        // -------------------------------------------------
        const pickingResult = await client.query(
            `
            SELECT id, name, state, locked
            FROM stock_picking
            WHERE id = $1
            FOR UPDATE
            `,
            [pickingId]
        );

        if (pickingResult.rowCount === 0) {
            return fail(404, {
                title: "Traslado no encontrado",
                message:
                    "El traslado asociado a esta línea no existe."
            });
        }

        const picking = pickingResult.rows[0];

        if (
            !picking.state ||
            ["done", "cancel"].includes(
                String(picking.state)
            )
        ) {
            return fail(409, {
                title: "Traslado finalizado",
                message:
                    `El traslado ${picking.name} está ` +
                    `${picking.state || "sin estado"} ` +
                    "y no permite eliminar líneas."
            });
        }

        if (picking.locked === true) {
            return fail(409, {
                title: "Transferencia cerrada",
                message:
                    `El traslado ${picking.name} está bloqueado ` +
                    "y no permite eliminar líneas."
            });
        }

        // -------------------------------------------------
        // 4. BLOQUEAR LA LÍNEA Y OBTENER SU CREADOR
        // -------------------------------------------------
        const lineQuery = await client.query(
            `
            SELECT
                sm.id,
                sm.product_qty,
                sm.quantity_done,
                sm.reserved_qty,
                sm.warehouse_id,
                sm.user_id,
                sm.user_location,
                sm.picking_id,
                sm.state,
                u.full_name AS creator_name
            FROM stock_move sm
            LEFT JOIN users u
              ON u.id = sm.user_id
            WHERE sm.id = $1
              AND sm.picking_id = $2
            FOR UPDATE OF sm
            `,
            [deleteLineId, pickingId]
        );

        if (lineQuery.rowCount === 0) {
            return fail(409, {
                title: "Línea modificada",
                message:
                    "La línea cambió durante la operación. Intente nuevamente."
            });
        }

        const line = lineQuery.rows[0];

        if (
            ["done", "cancel"].includes(
                String(line.state)
            )
        ) {
            return fail(409, {
                title: "Línea finalizada",
                message:
                    "No se puede eliminar una línea ya finalizada o cancelada."
            });
        }

        const isOwner =
            Number(line.user_id) === Number(userId);

        // El creador puede borrar su línea.
        // Otro usuario necesita el permiso especial.
        if (
            !isOwner &&
            !canDeleteOtherUsersLines
        ) {
            const creatorName =
                line.creator_name?.trim() ||
                `usuario ID ${
                    line.user_id ?? "desconocido"
                }`;

            return fail(200, {
                code: "LINE_OWNER_ONLY",
                title: "Línea de otro usuario",
                message:
                    `Esta línea fue creada por ${creatorName}. ` +
                    `Solo ${creatorName} puede eliminarla, ` +
                    "salvo un usuario con permiso para borrar líneas ajenas.",
                titleColor: "red",
                createdBy: creatorName
            });
        }

        // -------------------------------------------------
        // 5. BUSCAR MOVIMIENTOS ORIGINALES
        // -------------------------------------------------
        const movements = await client.query(
            `
            SELECT
                id,
                product_sku,
                from_location_id,
                to_location_id,
                qty
            FROM inventory_movements
            WHERE reference_id = $1
              AND reference_type = 'stock.move'
            FOR UPDATE
            `,
            [deleteLineId]
        );

        console.log(
            "🔎 MOVIMIENTOS A REVERTIR:",
            movements.rowCount
        );

        if (movements.rowCount === 0) {
            return fail(409, {
                title: "Movimiento no encontrado",
                message:
                    "La línea no tiene movimientos de inventario asociados. " +
                    "No se canceló para evitar una diferencia de inventario."
            });
        }

        // -------------------------------------------------
        // 6. DEVOLVER INVENTARIO Y REGISTRAR LA REVERSA
        // -------------------------------------------------
        for (const mv of movements.rows) {
            const movementQty = Number(mv.qty);

            if (
                !Number.isFinite(movementQty) ||
                movementQty <= 0
            ) {
                throw new Error(
                    `El movimiento ${mv.id} tiene una cantidad inválida.`
                );
            }

            console.log("↩️ REVIRTIENDO MOVIMIENTO:", {
                originalMovementId: mv.id,
                productSku: mv.product_sku,
                fromLocationId:
                    mv.to_location_id,
                toLocationId:
                    mv.from_location_id,
                qty: movementQty
            });

            // Ejemplo del movimiento original:
            // 44 -> 270, cantidad 10.
            //
            // Reversa:
            // 270 -> 44, cantidad 10.
            await moveInventoryBetweenLocations(
                client,
                {
                    warehouseId:
                        Number(line.warehouse_id),

                    productSku:
                        mv.product_sku,

                    fromLocationId:
                        Number(mv.to_location_id),

                    toLocationId:
                        Number(mv.from_location_id),

                    qty:
                        movementQty
                }
            );

            // Registrar también la reversa en
            // inventory_movements.
            await createInventoryMovement(
                client,
                {
                    productSku:
                        mv.product_sku,

                    fromLocationId:
                        Number(mv.to_location_id),

                    toLocationId:
                        Number(mv.from_location_id),

                    qty:
                        movementQty,

                    movementType:
                        "MOVE",

                    referenceType:
                        "stock.move(cancel)",

                    referenceId:
                        deleteLineId,

                    createdBy:
                        userId,

                    note:
                        `Reversión de línea ${deleteLineId}: ` +
                        `movimiento ${mv.id}, ` +
                        `${mv.to_location_id} → ` +
                        `${mv.from_location_id}, ` +
                        `cantidad ${movementQty}`
                }
            );
        }

        // -------------------------------------------------
        // 7. CANCELAR LA LÍNEA
        // -------------------------------------------------
        const cancelledLine = await client.query(
            `
            UPDATE stock_move
            SET
                state = 'cancel',
                write_date = NOW()
            WHERE id = $1
              AND state NOT IN ('done', 'cancel')
            RETURNING id
            `,
            [deleteLineId]
        );

        if (cancelledLine.rowCount !== 1) {
            throw new Error(
                "No se pudo cancelar la línea de traslado."
            );
        }

        await client.query("COMMIT");
        transactionOpen = false;

        return res.status(200).json({
            success: true,
            message:
                "Línea eliminada y movimientos revertidos correctamente.",
            deleteLineId,
            movementsReverted:
                movements.rowCount
        });
    } catch (error) {
        if (client && transactionOpen) {
            try {
                await client.query("ROLLBACK");
                transactionOpen = false;
            } catch (rollbackError) {
                console.error(
                    "Error revirtiendo transacción:",
                    rollbackError
                );
            }
        }

        console.error(
            "deleteWarehouseTransferLine:",
            error
        );

        return res.status(500).json({
            success: false,
            message:
                "No se pudo eliminar la línea ni revertir su inventario.",
            error: error.message
        });
    } finally {
        client?.release();
    }
}


//validar translado de almacen
export async function closeTransferSession(req, res) {
    const client = await db.connect();

    try {
        const picking_id = req.body.picking_id;

        const user_id = req.user.id;
        console.log(picking_id);
        console.log(req.user);
        console.log("📥 closeTransferSession:", req.body);

        // -------------------------------------------------
        // 1. VALIDAR BODY
        // -------------------------------------------------
        if (!picking_id || !user_id) {
            return res.status(400).json({
                success: false,
                title: "Datos requeridos",
                message: "picking_id y user_id son obligatorios"
            });
        }

        await client.query("BEGIN");

        // ----------------------------
        // 1) Buscar picking y BLOQUEARLO (FOR UPDATE)
        // ----------------------------

        const pickingQuery = `
        SELECT id, state, user_id, locked, name, location_id, location_dest_id
        FROM stock_picking
        WHERE id = $1
        FOR UPDATE;
        `;

        const pickingResult = await client.query(pickingQuery, [picking_id]);

        if (pickingResult.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                title: "Picking no existe",
                message: "No se encontró el picking indicado.",
            });
        }

        const picking = pickingResult.rows[0];

        const transferNumber = picking.name;              // 🔥 No. transferencia
        const originWarehouseId = picking.location_id;
        const destWarehouseId = picking.location_dest_id;

        //almacenes

        const warehouseQuery = `
SELECT id, code, name
FROM warehouses
WHERE id = ANY($1)
AND status = 'ACTIVE'
`;

        const warehouseResult = await client.query(warehouseQuery, [
            [originWarehouseId, destWarehouseId]
        ]);

        // ❌ Si no vienen ambos almacenes activos
        if (warehouseResult.rowCount < 2) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                title: "Almacén inválido",
                message: "El almacén origen o destino no existe o está inactivo."
            });
        }

        let originWarehouse = null;
        let destWarehouse = null;

        for (const wh of warehouseResult.rows) {
            if (Number(wh.id) === Number(originWarehouseId)) {
                originWarehouse = wh;
            }

            if (Number(wh.id) === Number(destWarehouseId)) {
                destWarehouse = wh;
            }
        }

        // 🔴 doble seguridad (por si acaso)
        if (!originWarehouse || !destWarehouse) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                title: "Error de almacenes",
                message: "No se pudo validar almacén origen o destino."
            });
        }

        //USER ACCOUNT

        const userQuery = `
SELECT id, full_name
FROM users
WHERE id = $1
AND is_active = true
LIMIT 1
`;

        const userResult = await client.query(userQuery, [user_id]);

        if (userResult.rowCount === 0) {
            throw new Error("Usuario no activo o no encontrado");
        }

        const user = userResult.rows[0];
        const userName = user.full_name;

        // ----------------------------
        // 2) Validar estado
        // ----------------------------
        if (["done", "cancel"].includes(picking.state)) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                title: "Picking cerrado",
                message: `No se puede confirmar. El picking está en estado '${picking.state}'.`,
            });
        }

        // ----------------------------
        // 3) Validar locked
        // ----------------------------
        if (picking.locked) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                title: "Traslado bloqueado",
                message: "Traslado ya fue validado.",
            });
        }

        // ----------------------------
        // 4) Validar dueño del picking
        // ----------------------------
        if (Number(picking.user_id) !== Number(user_id)) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                success: false,
                title: "No autorizado",
                message: "Solo el usuario que creó el picking puede confirmarlo.",
            });
        }

        // -------------------------------------------------
        // 2.3 VALIDAR QUE HAY MOVES ABIERTOS
        // -------------------------------------------------
        const movesQuery = await client.query(`
        SELECT 
            id,
            product_id,
            product_qty,
            product_uom_id,
            warehouse_id,
            user_location
        FROM stock_move
        WHERE picking_id = $1
        AND state NOT IN ('done','cancel')
        FOR UPDATE;
        `, [picking_id]);

        const moves = movesQuery.rows;

        if (moves.length === 0) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                title: "Sin líneas",
                message: "No hay líneas para procesar en este traslado"
            });
        }

        // moves ya traídos arriba
        for (const move of moves) {

            const userLocationId = Number(move.user_location);

            if (!userLocationId) {
                throw new Error(`Move ${move.id} no tiene user_location`);
            }

            await client.query(`
            INSERT INTO stock_move_line (
            move_id,
            picking_id,
            product_id,
            product_uom_id,
            product_uom_qty,
            qty_done,
            location_id,
            location_dest_id,
            state,
            user_id
            )
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'assigned',$9)
        `, [
                move.id,
                picking_id,
                move.product_id,
                move.product_uom_id,
                Number(move.product_qty),
                0,           // qty_done
                userLocationId, // ubicación del usuario
                null,           // destino aún no
                user_id         // quien ejecuta
            ]);

        }

        // CREAR HEADER PARA EL PDF 

        const pdfHeader = {
            transferNo: transferNumber,

            origin: `${originWarehouse.code} - ${originWarehouse.name}`,
            destination: `${destWarehouse.code} - ${destWarehouse.name}`,

            createdBy: userName,
            date: new Date()
        };

        console.log("HEADER PDF:", pdfHeader);

        //BUSCAR LAS LINEAS DE PDF

        const query = `
SELECT 
    ROW_NUMBER() OVER (ORDER BY sm.id) AS line_no,
    sm.id AS move_id,
    sm.product_id,
    p.sku,
    p.description,
    sm.product_qty AS qty
FROM stock_move sm
JOIN products p ON p.id = sm.product_id
WHERE sm.picking_id = $1
AND sm.state NOT IN ('cancel')
ORDER BY sm.id;
`;

        const result = await client.query(query, [picking_id]);

        if (result.rowCount === 0) {
            throw new Error("Este traslado no tiene productos");
        }

        const enrichedLines = result.rows.map(r => ({
            line_no: Number(r.line_no),
            sku: r.sku,
            description: r.description,
            qty: Number(r.qty)
        }));

        console.log("📦 LINEAS PDF:", enrichedLines);


        const companyQuery = await client.query(`
  SELECT slug, receipt_email
  FROM companies
  WHERE is_active = TRUE
  LIMIT 1
`);

        if (!companyQuery.rows.length) {
            throw new Error("No active company found");
        }

        const slug = companyQuery.rows[0].slug;
        const receiptEmail = companyQuery.rows[0].receipt_email;

        console.log("SLUG:", slug);





        // ----------------------------
        // 7) Cerrar: actualizar estados y bloquear edición
        //  - NO ponemos write_date (como pediste)
        // ----------------------------
        await client.query(
            `
            UPDATE stock_move
            SET state='assigned'
            WHERE picking_id=$1
                AND state NOT IN ('done','cancel')
            `,
            [picking_id]
        );

        await client.query(
            `
            UPDATE stock_picking
            SET state='assigned',
                locked=true
            WHERE id=$1
            `,
            [picking_id]
        );




        const html = buildTransferHtml(pdfHeader, enrichedLines);

        const pdf = await generatePdf(html);

        //GENERAR NOMBRE DEL FILE:
        const tenantSlug = slug;
        // headerPDF.receiptId
        const year = new Date().getFullYear();  // 2026
        const uuid = randomUUID();

        // 📄 nombre del archivo
        const fileName = `receipt_${year}_${picking_id}_${uuid}.pdf`;

        // 🗂 ruta en S3 (multi-tenant)
        const s3Key = `${tenantSlug}/receipts/${fileName}`;

        // ☁️ subir a S3
        await uploadPdfToS3({
            buffer: pdf,
            key: s3Key,
        });

        console.log("✅ PDF subido a S3:", s3Key);

        const updateResult = await client.query(`
    UPDATE stock_picking
    SET pdf_url = $1
    WHERE id = $2
    RETURNING id;
  `, [s3Key, picking_id]);

        // 🔥 Si no actualizó ninguna fila
        if (updateResult.rowCount === 0) {
            throw new Error("Picking no encontrado o no se actualizó el PDF");
        }

        console.log("✅ PDF guardado en picking:", updateResult.rows[0].id);

        await client.query("COMMIT");
        await sendReceiptEmail({
            receiptEmail,
            pdfBuffer: pdf, // el buffer que generaste
            transferCode: picking.name,
            slug
        });

        // -------------------------------------------------
        // RESPUESTA FINAL
        // -------------------------------------------------
        return res.status(200).json({
            success: true,
            title: "Traslado cerrado",
            message: "La sesión de traslado fue cerrada correctamente"
        });

    } catch (error) {
        try { await client.query("ROLLBACK"); } catch (_) { }
        console.error("closeTransferSession:", error);

        return res.status(500).json({
            success: false,
            title: "Error del servidor",
            message: "No se pudo cerrar el traslado",
            error: error.message
        });

    } finally {
        client.release();
    }
}




//obtener todos los traslados pending
export async function getReceiveWarehouseTransfers(req, res) {
    const client = await db.connect();

    try {
        const userId = req.user.id;

        /* =============================
           1. VALIDAR USUARIO ACTIVO
        ============================== */

        const userQuery = `
      SELECT id, full_name, permissions
      FROM users
      WHERE id = $1
      AND is_active = true
      LIMIT 1
    `;

        const userResult = await client.query(userQuery, [userId]);

        if (userResult.rowCount === 0) {
            return res.status(404).json({
                success: false,
                title: "Usuario no válido",
                message: "Usuario no encontrado o inactivo",
            });
        }

        const user = userResult.rows[0];

        console.log("👤 Usuario:", user.full_name);
        console.log("🔐 Permisos:", user.permissions);

        /* =============================
           2. VALIDAR PERMISO
        ============================== */

        const hasAccess =
            user.permissions?.warehouse_transfer?.access_receive_module === true;

        if (!hasAccess) {
            return res.status(403).json({
                success: false,
                title: "Acceso denegado",
                message: "No tienes permiso para recibir traslados",
            });
        }

        /* =============================
           3. BUSCAR PICKINGS VALIDOS
        ============================== */

        const pickingQuery = `
      SELECT 
        sp.id,
        sp.name,
        sp.location_id,
        sp.location_dest_id,

        origin.code AS origin_code,
        origin.status AS origin_status,

        dest.code AS dest_code,
        dest.status AS dest_status

      FROM stock_picking sp

      JOIN warehouses origin 
        ON origin.id = sp.location_id

      JOIN warehouses dest 
        ON dest.id = sp.location_dest_id

      WHERE sp.state IN ('assigned','waiting')
      AND sp.picking_type = 'internal'
      AND sp.locked = true
    `;

        const pickingResult = await client.query(pickingQuery);
        console.log("TRASLADOS PENDING: ",pickingResult);
        if (pickingResult.rowCount === 0) {
            return res.json({
                success: false,
                title: "Sin traslados",
                message: "No hay traslados pendientes por recibir",
            });
        }

        /* =============================
           4. VALIDAR ALMACENES ACTIVOS
        ============================== */
        console.log("Llega aqui");
        const validPickings = [];

        for (const picking of pickingResult.rows) {
            if (picking.origin_status !== "ACTIVE" || picking.dest_status !== "ACTIVE") {
                return res.json({
                    success: false,
                    title: "Almacén inactivo",
                    message: "Uno de los almacenes del traslado está inactivo",
                });
            }

            /* =============================
               5. CONTAR LINEAS EN STOCK_MOVE
            ============================== */

            const moveQuery = `
        SELECT COUNT(*) AS total
        FROM stock_move
        WHERE picking_id = $1
        AND state = 'assigned'
      `;

            const moveResult = await client.query(moveQuery, [picking.id]);

            const totalLines = parseInt(moveResult.rows[0].total);

            if (totalLines === 0) {
                return res.json({
                    success: false,
                    title: "Sin productos",
                    message: "El traslado no tiene líneas asignadas",
                });
            }

            validPickings.push({
                id: picking.id,
                name: picking.name,
                origin: picking.origin_code,
                destination: picking.dest_code,
                total_lines: totalLines,
            });
        }

        /* =============================
           6. RESPUESTA FINAL
        ============================== */

        return res.json({
            success: true,
            total: validPickings.length,
            data: validPickings,
        });

    } catch (error) {
        console.error("getReceiveWarehouseTransfers error:", error);

        return res.status(500).json({
            success: false,
            title: "Server error",
            message: "Error obteniendo traslados",
        });
    } finally {
        client.release();
    }
};




// Get receiving by picking id (warehouse transfer)
export async function getReceivingByPickingId(req, res) {

    const { pickingId } = req.params;
    const operatorId = req.user?.id;

    if (!pickingId) {
        return res.status(400).json({
            success: false,
            message: "PICKING_ID_REQUIRED",
        });
    }

    try {

        /* 1️⃣ Buscar picking */
        const pickingResult = await db.query(`
      SELECT id, name, state, locked
      FROM stock_picking
      WHERE id = $1
      LIMIT 1
    `, [pickingId]);

        if (pickingResult.rowCount === 0) {
            return res.status(404).json({
                success: false,
                title: "Picking no encontrado",
                message: "El traslado no existe."
            });
        }

        const picking = pickingResult.rows[0];

        /* ⛔ cancelado o done */
        if (["done", "cancel"].includes(picking.state)) {
            return res.status(409).json({
                success: false,
                title: "Picking cerrado",
                message: "Este traslado ya fue completado o cancelado."
            });
        }

        /* ⛔ no confirmado */
        if (picking.locked === false) {
            return res.status(409).json({
                success: false,
                title: "Picking no confirmado",
                message: "Debes confirmar el picking antes de recibir."
            });
        }

        /* 2️⃣ Buscar recepción activa */
        let receiptResult = await db.query(`
      SELECT id, status
      FROM receipts
      WHERE purchase_order_id = $1
      AND status NOT IN ('completed','abandoned')
      LIMIT 1
    `, [picking.id]);

        let receiptId;

        /* generar código */
        const seqResult = await db.query(`
      SELECT nextval('receipt_code_seq') AS seq
    `);

        const nextNumber = seqResult.rows[0].seq;
        const yearReceipt = new Date().getFullYear();
        const receiptCodeGenerated = `${yearReceipt}-${nextNumber}`;

        /* crear si no existe */
        if (receiptResult.rowCount === 0) {

            const createReceipt = await db.query(`
        INSERT INTO receipts (
          receipt_code,
          purchase_order_id,
          operator_id,
          status,
          started_at
        )
        VALUES ($1,$2,$3,'in_progress',NOW())
        RETURNING id
      `, [receiptCodeGenerated, picking.id, operatorId]);

            receiptId = createReceipt.rows[0].id;

        } else {
            receiptId = receiptResult.rows[0].id;
        }

        /* 3️⃣ Buscar líneas del picking */
        const linesResult = await db.query(`
      SELECT 
        sm.id,
        sm.product_id,
        sm.product_qty AS ordered_qty,
        sm.quantity_done AS received_qty,
        p.sku,
        p.description
      FROM stock_move sm
      JOIN products p ON p.id = sm.product_id
      WHERE sm.picking_id = $1
      AND sm.state NOT IN ('cancel','done') 
      AND p.status = 'ACTIVE'
      AND p.deleted_erp = false
      ORDER BY sm.id ASC
    `, [picking.id]);

        /* 4️⃣ Obtener SKUs */
        const validSkus = linesResult.rows.map(l => l.sku);

        /* 5️⃣ Buscar barcodes */
        let barcodeMap = new Map();

        if (validSkus.length > 0) {
            const barcodeResult = await db.query(`
        SELECT product_sku, barcode
        FROM product_barcodes
        WHERE product_sku = ANY($1)
      `, [validSkus]);

            barcodeResult.rows.forEach(row => {
                if (!barcodeMap.has(row.product_sku)) {
                    barcodeMap.set(row.product_sku, []);
                }
                barcodeMap.get(row.product_sku).push(row.barcode);
            });
        }

        /* 6️⃣ Enriquecer líneas */
        const enrichedLines = linesResult.rows.map(line => ({
            id: line.id,
            sku: line.sku,
            description: line.description,
            ordered_qty: Number(line.ordered_qty),
            received_qty: Number(line.received_qty),
            barcodes: barcodeMap.get(line.sku) || []
        }));

        /* 7️⃣ Respuesta */
        return res.status(200).json({
            success: true,
            data: {
                id: picking.id,
                picking_name: picking.name,
                receipt_id: receiptId,
                lines: enrichedLines
            }
        });

    } catch (error) {
        console.error("Error getReceivingByPickingId:", error);
        return res.status(500).json({
            success: false,
            message: "ERROR_FETCHING_PICKING_RECEIVING"
        });
    }
}




// Save warehouse transfer receiving
export async function saveWarehouseTransfer(req, res) {

    console.log("🚀 HIT /warehouse-transfers/save");
    console.log("BODY:", req.body);

    const client = await db.connect();

    try {

        const {
            picking_id,
            picking_name,
            reception_status, // se ignora
            lines
        } = req.body;

        /* ---------------- VALIDACIONES ---------------- */

        if (!picking_id || !picking_name) {
            return res.status(400).json({
                success: false,
                title: "Datos incompletos",
                message: "picking_id y picking_name son requeridos"
            });
        }

        if (!Array.isArray(lines) || lines.length === 0) {
            return res.status(400).json({
                success: false,
                title: "Sin líneas",
                message: "No hay líneas para actualizar"
            });
        }

        for (const line of lines) {
            if (
                typeof line.id !== "number" ||
                typeof line.quantity_done !== "number" ||
                line.quantity_done < 0
            ) {
                return res.status(400).json({
                    success: false,
                    title: "Formato inválido",
                    message: "Cada línea debe tener id y quantity_done >= 0"
                });
            }
        }

        /* ---------------- TRANSACCIÓN ---------------- */

        await client.query("BEGIN");

        /* ---------------- VALIDAR PICKING ---------------- */

        const pickingResult = await client.query(`
      SELECT id, state, locked
      FROM stock_picking
      WHERE id = $1
      FOR UPDATE
    `, [picking_id]);

        if (pickingResult.rowCount === 0) {
            throw new Error("PICKING_NOT_FOUND");
        }

        const picking = pickingResult.rows[0];

        if (["done", "cancel"].includes(picking.state)) {
            return res.status(409).json({
                success: false,
                title: "Picking cerrado",
                message: "El traslado ya está completado o cancelado"
            });
        }

        if (picking.locked !== true) {
            return res.status(409).json({
                success: false,
                title: "Picking no confirmado",
                message: "Debes confirmar el picking antes de recibir"
            });
        }

        /* 🔥 poner picking en waiting */
        await client.query(`
      UPDATE stock_picking
      SET state = 'waiting'
      WHERE id = $1
    `, [picking_id]);

        /* ---------------- UPDATE MASIVO stock_move ---------------- */

        const lineIds = lines.map(l => l.id);
        const qtys = lines.map(l => l.quantity_done);

        await client.query(`
      UPDATE stock_move sm
      SET quantity_done = data.quantity_done
      FROM (
        SELECT
          UNNEST($1::BIGINT[]) AS id,
          UNNEST($2::NUMERIC[]) AS quantity_done
      ) AS data
      WHERE sm.id = data.id
      AND sm.state NOT IN ('cancel','done')
    `, [lineIds, qtys]);

        /* ---------------- COMMIT ---------------- */

        await client.query("COMMIT");

        return res.json({
            success: true,
            message: "Transferencia guardada correctamente"
        });

    } catch (error) {

        await client.query("ROLLBACK");
        console.error("❌ saveWarehouseTransfer:", error);

        return res.status(500).json({
            success: false,
            title: "Error guardando",
            message: error.message || "Error interno"
        });

    } finally {
        client.release();
    }
}



// Get receiving differences by picking (warehouse transfer)
export async function getReceivingDifferences(req, res) {
    console.log("ESTA FUNCIONANDO");
    const { poId } = req.params;
    console.log("id obtenido: ", poId);
    /* 1️⃣ validar parámetro */
    if (!poId) {
        return res.status(400).json({
            success: false,
            title: "ID requerido",
            message: "Debes enviar el picking id"
        });
    }

    const pickingId = Number(poId);

    if (isNaN(pickingId)) {
        return res.status(400).json({
            success: false,
            title: "ID inválido",
            message: "El picking id no es válido"
        });
    }

    try {

        /* 2️⃣ buscar picking */
        const pickingResult = await db.query(`
      SELECT id, name, state, locked
      FROM stock_picking
      WHERE id = $1
      LIMIT 1
    `, [pickingId]);

        if (pickingResult.rowCount === 0) {
            return res.status(404).json({
                success: false,
                title: "Picking no encontrado",
                message: "El traslado no existe"
            });
        }

        const picking = pickingResult.rows[0];

        /* 3️⃣ validar estado */
        if (["cancel", "done"].includes(picking.state)) {
            return res.status(409).json({
                success: false,
                title: "Picking cerrado",
                message: "El traslado está cancelado o finalizado"
            });
        }

        if (picking.state !== "waiting") {
            return res.status(409).json({
                success: false,
                title: "No recibido",
                message: "El picking aún no ha sido recibido"
            });
        }

        if (picking.locked === false) {
            return res.status(409).json({
                success: false,
                title: "Picking no confirmado",
                message: "Debes confirmar el picking antes de validar"
            });
        }

        /* 4️⃣ buscar líneas con diferencias + productos */
        const linesResult = await db.query(`
      SELECT 
        sm.id,
        sm.product_id,
        sm.quantity_done::float AS received_qty,
        sm.product_qty::float AS ordered_qty,
        (sm.product_qty - sm.quantity_done)::float AS difference_qty,
        p.sku,
        p.description,
        p.status,
        p.deleted_erp
      FROM stock_move sm
      LEFT JOIN products p ON p.id = sm.product_id
      WHERE sm.picking_id = $1
      AND sm.state NOT IN ('cancel','done')
      AND sm.product_qty <> sm.quantity_done
      ORDER BY sm.id ASC
    `, [pickingId]);

        /* 5️⃣ validar productos activos */
        const invalidProducts = linesResult.rows.filter(
            p => !p.sku || p.status !== "ACTIVE" || p.deleted_erp === true
        );

        if (invalidProducts.length > 0) {

            const list = invalidProducts
                .map(p => `SKU:${p.sku || "UNKNOWN"} (product_id:${p.product_id})`)
                .join(", ");

            return res.status(409).json({
                success: false,
                title: "Producto inválido",
                message: `Productos inactivos o eliminados: ${list}`
            });
        }

        /* 6️⃣ limpiar respuesta */
        const cleanLines = linesResult.rows.map(l => ({
            id: l.id,
            product_id: l.product_id,
            sku: l.sku,
            description: l.description,
            received_qty: l.received_qty,
            ordered_qty: l.ordered_qty,
            difference_qty: l.difference_qty
        }));

        /* 7️⃣ respuesta final */
        return res.json({
            success: true,
            data: {
                picking_id: picking.id,
                picking_name: picking.name,
                lines: cleanLines
            }
        });

    } catch (error) {

        console.error("❌ getReceivingDifferences:", error);

        return res.status(500).json({
            success: false,
            title: "Error interno",
            message: "Error obteniendo diferencias del picking"
        });
    }
}