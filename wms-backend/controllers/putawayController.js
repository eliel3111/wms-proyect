import { db } from "../db.js";
import { getActiveProductById, getPrimaryBarcodeBySku, getActiveProductBySku } from "../services/productService.js";
import { getActiveStorageLocationByCode, getUserActiveLocation, getActiveLocationByCodeAndType } from "../services/locationService.js";
import { moveInventoryBetweenLocations, createInventoryMovement } from "../services/inventoryService.js";


// CREATE A PUTAWAY LINE
export async function createPutawayLine(req, res) {
  console.log("========================================");
  console.log("🚀 CREATE PUTAWAY LINE - INICIO");
  console.log("========================================");

  const { productId, fromLocationId, qty } = req.body;
  const userId = Number(req.user?.id);

  const numericProductId = Number(productId);
  const numericFromLocationId = Number(fromLocationId);
  const numericQty = Number(qty);

  console.log("📥 DATOS RECIBIDOS:", {
    userId,
    productId,
    fromLocationId,
    qty,
  });

  console.log("🔢 DATOS CONVERTIDOS:", {
    numericProductId,
    numericFromLocationId,
    numericQty,
  });

  if (
    !Number.isInteger(userId) ||
    userId <= 0 ||
    !Number.isInteger(numericProductId) ||
    numericProductId <= 0 ||
    !Number.isInteger(numericFromLocationId) ||
    numericFromLocationId <= 0 ||
    !Number.isInteger(numericQty) ||
    numericQty <= 0
  ) {
    console.error("❌ INVALID_PUTAWAY_DATA");

    return res.status(400).json({
      success: false,
      error: "INVALID_PUTAWAY_DATA",
    });
  }

  let client;
  let transactionOpen = false;

  try {
    client = await db.connect();
    console.log("✅ Conexión a base de datos obtenida");

    await client.query("BEGIN");
    transactionOpen = true;
    console.log("🔒 Transacción iniciada");

    // 1. Validar producto activo
    console.log("🔍 Buscando producto activo:", numericProductId);

    const product = await getActiveProductById(
      client,
      numericProductId
    );

    if (!product) {
      console.error("❌ PRODUCT_NOT_FOUND_OR_INACTIVE");
      throw { code: "PRODUCT_NOT_FOUND_OR_INACTIVE" };
    }

    console.log("✅ Producto activo:", {
      id: product.id,
      sku: product.sku,
    });

    // 2. Buscar y bloquear la sesión activa del usuario
    console.log("🔍 Buscando sesión activa del usuario:", userId);

    const sessionResult = await client.query(
      `
      SELECT id
      FROM putaway_sessions
      WHERE user_id = $1
        AND status IN ('picking', 'putting')
      LIMIT 1
      FOR UPDATE
      `,
      [userId]
    );

    if (sessionResult.rowCount === 0) {
      console.error("❌ NO_ACTIVE_SESSION");
      throw { code: "NO_ACTIVE_SESSION" };
    }

    const sessionId = sessionResult.rows[0].id;

    console.log("✅ Sesión activa encontrada:", {
      sessionId,
      userId,
    });

    // 3. Validar la ubicación RECEIVING de origen
    console.log(
      "🔍 Validando ubicación de origen:",
      numericFromLocationId
    );

    const locationResult = await client.query(
      `
      SELECT id, warehouse_id, location_type
      FROM locations
      WHERE id = $1
        AND is_active IS TRUE
      `,
      [numericFromLocationId]
    );

    if (
      locationResult.rowCount === 0 ||
      locationResult.rows[0].location_type !== "RECEIVING"
    ) {
      console.error("❌ INVALID_RECEIVING_LOCATION", {
        fromLocationId: numericFromLocationId,
        location: locationResult.rows[0] ?? null,
      });

      throw { code: "INVALID_RECEIVING_LOCATION" };
    }

    const sourceWarehouseId = Number(
      locationResult.rows[0].warehouse_id
    );

    console.log("✅ Ubicación RECEIVING válida:", {
      fromLocationId: numericFromLocationId,
      sourceWarehouseId,
    });

    // 4. Bloquear y validar el inventario disponible en origen
    console.log("🔍 Buscando inventario disponible:", {
      productSku: product.sku,
      fromLocationId: numericFromLocationId,
      requestedQty: numericQty,
    });

    const stockResult = await client.query(
      `
      SELECT qty_available
      FROM inventory_by_location
      WHERE product_sku = $1
        AND location_id = $2
      FOR UPDATE
      `,
      [product.sku, numericFromLocationId]
    );

    const availableQty =
      stockResult.rowCount > 0
        ? Number(stockResult.rows[0].qty_available)
        : null;

    console.log("📦 Inventario en origen:", {
      found: stockResult.rowCount > 0,
      availableQty,
      requestedQty: numericQty,
    });

    if (
      stockResult.rowCount === 0 ||
      availableQty < numericQty
    ) {
      console.error("❌ QTY_EXCEEDS_RECEIVING");
      throw { code: "QTY_EXCEEDS_RECEIVING" };
    }

    // 5. Buscar la ubicación activa del usuario
    console.log("🔍 Buscando ubicación activa del usuario:", {
      userId,
      sourceWarehouseId,
    });

    const userLocation = await getUserActiveLocation(
      client,
      userId,
      sourceWarehouseId
    );

    if (!userLocation) {
      console.error("❌ USER_LOCATION_NOT_FOUND");
      throw { code: "USER_LOCATION_NOT_FOUND" };
    }

    const toLocationId = Number(userLocation.id);

    console.log("✅ Ubicación activa encontrada:", {
      toLocationId,
      warehouseId: userLocation.warehouse_id,
    });

    // 6. Buscar una línea abierta del mismo producto y origen
    console.log("🔍 Buscando línea de putaway existente:", {
      sessionId,
      productId: numericProductId,
      fromLocationId: numericFromLocationId,
    });

    const existingLineResult = await client.query(
      `
      SELECT id
      FROM putaway_lines
      WHERE putaway_session_id = $1
        AND product_id = $2
        AND from_location_id = $3
        AND status IN ('picked', 'partial')
      ORDER BY id
      LIMIT 1
      FOR UPDATE
      `,
      [sessionId, numericProductId, numericFromLocationId]
    );

    let line;
    let mode;

    if (existingLineResult.rowCount > 0) {
      const existingLineId = existingLineResult.rows[0].id;

      console.log("🟡 Línea existente; sumando cantidad:", {
        existingLineId,
        qtyToAdd: numericQty,
      });

      const updateResult = await client.query(
        `
        UPDATE putaway_lines
        SET picked_qty = picked_qty + $1,
            remaining_qty = remaining_qty + $1,
            to_location_id = $2,
            status = 'picked'
        WHERE id = $3
        RETURNING *
        `,
        [numericQty, toLocationId, existingLineId]
      );

      line = updateResult.rows[0];
      mode = "updated";

      console.log("✅ Línea actualizada:", {
        lineId: line.id,
        pickedQty: line.picked_qty,
        remainingQty: line.remaining_qty,
        toLocationId: line.to_location_id,
        status: line.status,
      });
    } else {
      console.log("🆕 No existe línea abierta; creando una nueva");

      const insertResult = await client.query(
        `
        INSERT INTO putaway_lines (
          putaway_session_id,
          product_id,
          from_location_id,
          to_location_id,
          picked_qty,
          remaining_qty,
          status
        )
        VALUES ($1, $2, $3, $4, $5, $5, 'picked')
        RETURNING *
        `,
        [
          sessionId,
          numericProductId,
          numericFromLocationId,
          toLocationId,
          numericQty,
        ]
      );

      line = insertResult.rows[0];
      mode = "created";

      console.log("✅ Línea creada:", {
        lineId: line.id,
        pickedQty: line.picked_qty,
        remainingQty: line.remaining_qty,
        fromLocationId: line.from_location_id,
        toLocationId: line.to_location_id,
        status: line.status,
      });
    }

    // 7. Mover únicamente la cantidad de esta petición
    console.log("🚚 INICIANDO MOVIMIENTO DE INVENTARIO:", {
      productSku: product.sku,
      fromLocationId: numericFromLocationId,
      toLocationId,
      qty: numericQty,
      sourceWarehouseId,
    });

    const movementResult = await moveInventoryBetweenLocations(
      client,
      {
        warehouseId: sourceWarehouseId,
        productSku: product.sku,
        fromLocationId: numericFromLocationId,
        toLocationId,
        qty: numericQty,
      }
    );

    console.log("📦 Resultado del servicio de movimiento:", movementResult);

    if (movementResult?.success !== true) {
      console.error("❌ INVENTORY_MOVE_FAILED");
      throw { code: "INVENTORY_MOVE_FAILED" };
    }

    console.log("✅ Inventario movido correctamente");

    // 8. Registrar el movimiento en inventory_movements
    console.log("📝 Registrando movimiento PUT AWAY:", {
      productSku: product.sku,
      fromLocationId: numericFromLocationId,
      toLocationId,
      qty: numericQty,
      referenceType: "PUTAWAY_LINE",
      referenceId: String(line.id),
      createdBy: userId,
    });

    const movementRecordResult = await client.query(
      `
      INSERT INTO inventory_movements (
        product_sku,
        from_location_id,
        to_location_id,
        qty,
        movement_type,
        reference_type,
        reference_id,
        created_by,
        note
      )
      VALUES (
        $1, $2, $3, $4,
        'PUT AWAY', 'putaway_lines', $5, $6, $7
      )
      RETURNING *
      `,
      [
        product.sku,
        numericFromLocationId,
        toLocationId,
        numericQty,
        String(line.id),
        userId,
        `Putaway: sesión ${sessionId}, línea ${line.id}`,
      ]
    );

    const movementRecord = movementRecordResult.rows[0];

    console.log("✅ Movimiento registrado:", {
      movementId: movementRecord.id,
      movementType: movementRecord.movement_type,
      referenceId: movementRecord.reference_id,
      qty: movementRecord.qty,
    });

    // 9. Confirmar todos los cambios juntos
    await client.query("COMMIT");
    transactionOpen = false;

    console.log("✅ COMMIT completado");
    console.log("🎉 CREATE PUTAWAY LINE - ÉXITO:", {
      mode,
      sessionId,
      lineId: line.id,
      movementId: movementRecord.id,
      qtyMoved: numericQty,
    });

    return res.status(200).json({
      success: true,
      line,
      mode,
      movement: movementRecord,
    });
  } catch (err) {
    console.error("❌ CREATE PUTAWAY LINE - ERROR:", {
      code: err?.code,
      message: err?.message,
      detail: err?.detail,
    });

    if (client && transactionOpen) {
      try {
        await client.query("ROLLBACK");
        console.log("↩️ ROLLBACK completado");
      } catch (rollbackError) {
        console.error("❌ PUTAWAY ROLLBACK ERROR:", rollbackError);
      }
    }

    const knownErrors = new Set([
      "PRODUCT_NOT_FOUND_OR_INACTIVE",
      "NO_ACTIVE_SESSION",
      "INVALID_RECEIVING_LOCATION",
      "QTY_EXCEEDS_RECEIVING",
      "USER_LOCATION_NOT_FOUND",
      "INVALID_MOVE_DATA",
      "SAME_LOCATION",
      "LOCATION_NOT_FOUND",
      "LOCATION_INACTIVE",
      "ORIGIN_NOT_FOUND",
      "QTY_EXCEEDS_AVAILABLE",
      "INVENTORY_MOVE_FAILED",
    ]);

    const errorCode = knownErrors.has(err?.code)
      ? err.code
      : "PUTAWAY_ERROR";

    const status =
      errorCode === "USER_LOCATION_NOT_FOUND"
        ? 404
        : errorCode === "PUTAWAY_ERROR"
          ? 500
          : 400;

    console.log("📤 Respondiendo error al cliente:", {
      status,
      errorCode,
    });

    return res.status(status).json({
      success: false,
      error: errorCode,
    });
  } finally {
    if (client) {
      client.release();
      console.log("🔓 Conexión a base de datos liberada");
    }
  }
}


// CONFIRM A PRODUCT
export async function scanPutawayProduct(req, res) {
  try {
    const { barcode } = req.body;
    console.log("================================");
    console.log("📦 PUT AWAY | PRODUCTO ESCANEADO");
    console.log("BARCODE:", barcode);
    console.log("TIPO:", typeof barcode);
    console.log("================================");

    if (!barcode) {
      return res.status(400).json({
        success: false,
        message: "Barcode requerido"
      });
    }

    // ==============================
    // 1️⃣ Buscar producto por barcode
    // ==============================
    let productResult = await db.query(
      `
  SELECT p.id, p.sku, p.description, p.uom
  FROM product_barcodes pb
  JOIN products p ON p.sku = pb.product_sku
  WHERE UPPER(pb.barcode) = UPPER($1)
  LIMIT 1
  `,
      [barcode]
    );

    // ==============================
    // 2️⃣ Si no existe barcode → buscar SKU
    // ==============================
    if (productResult.rowCount === 0) {

      console.log("⚠️ Barcode no encontrado, buscando SKU...");

      productResult = await db.query(
        `
    SELECT id, sku, description, uom
    FROM products
    WHERE UPPER(sku) = UPPER($1)
    LIMIT 1
    `,
        [barcode]
      );
    }

    // ==============================
    // 3️⃣ Producto no existe
    // ==============================
    if (productResult.rowCount === 0) {
      return res.json({
        success: false,
        message: "Producto no existe"
      });
    }

    const product = productResult.rows[0];

    // 2️⃣ Buscar inventario en ubicaciones de recepción con stock disponible
    const locationResult = await db.query(
      `
      SELECT 
        ibl.location_id,
        l.code AS location_code,
        ibl.qty_available
      FROM inventory_by_location ibl
      JOIN locations l ON l.id = ibl.location_id
      WHERE ibl.product_sku = $1
        AND ibl.qty_available > 0
        AND l.location_type = 'RECEIVING'
      ORDER BY ibl.qty_available DESC
      `,
      [product.sku]
    );


    if (locationResult.rowCount === 0) {
      return res.json({
        success: false,
        message: "Producto no está en recepción"
      });
    }

    // 3️⃣ Respuesta final
    return res.json({
      success: true,
      product,
      locations: locationResult.rows
    });

  } catch (error) {
    console.error("❌ scanPutawayProduct:", error);
    return res.status(500).json({
      success: false,
      message: "Error escaneando producto"
    });
  }
}


// VERIFY IF AN USER HAS AN ACTIVE SESSION + RECEIVING LOCATIONS
export async function getActivePutawaySessionExtended(req, res) {
  try {
    const userId = req.user.id; // viene del authMiddleware

    // 1️⃣ Buscar sesión activa
    const sessionResult = await db.query(
      `
      SELECT id, status, started_at, warehouse_id
      FROM putaway_sessions
      WHERE user_id = $1
        AND status NOT IN ('completed', 'cancelled')
      ORDER BY started_at DESC
      LIMIT 1
      `,
      [userId]
    );

    // 2️⃣ Buscar ubicaciones de RECEPCIÓN activas
    const locationsResult = await db.query(
      `
      SELECT id, code
      FROM locations
      WHERE location_type = 'RECEIVING'
        AND is_active = true
      ORDER BY code ASC
      `
    );

    // Si NO hay sesión
    if (sessionResult.rows.length === 0) {
      return res.json({
        success: true,
        hasSession: false
      });
    }

    // Si SÍ hay sesión
    return res.json({
      success: true,
      hasSession: true,
      session: sessionResult.rows[0],
      receivingLocations: locationsResult.rows
    });

  } catch (error) {
    console.error("❌ getActivePutawaySession:", error);
    return res.status(500).json({
      success: false,
      message: "Error checking active putaway session"
    });
  }
}



// VERIFY IF AN USER HAS AN ACTIVE SESSION
export async function getActivePutawaySession(req, res) {
  try {
    const userId = req.user.id; // viene del authMiddleware

    const { rows } = await db.query(
      `
      SELECT id, status, started_at
      FROM putaway_sessions
      WHERE user_id = $1
        AND status NOT IN ('completed', 'cancelled')
      ORDER BY started_at DESC
      LIMIT 1
      `,
      [userId]
    );

    if (rows.length === 0) {
      return res.json({
        success: true,
        hasSession: false
      });
    }

    return res.json({
      success: true,
      hasSession: true,
      session: rows[0]
    });

  } catch (error) {
    console.error("❌ getActivePutawaySession:", error);
    return res.status(500).json({
      success: false,
      message: "Error checking active putaway session"
    });
  }
}



// START A PUTAWAY SESSION FOR A USER
export async function startingPutaway(req, res) {
  try {
    const userId = req.user.id; // viene del authMiddleware

    if (!userId) {
      return res.status(401).json({
        success: false,
        code: "NO_USER",
        message: "Usuario no autenticado"
      });
    }

    // 1️⃣ Buscar sesión activa
    const activeSession = await db.query(`
      SELECT *
      FROM putaway_sessions
      WHERE user_id = $1
        AND status NOT IN ('completed', 'cancelled')
      ORDER BY started_at DESC
      LIMIT 1
    `, [userId]);

    if (activeSession.rowCount > 0) {
      return res.json({
        success: true,
        alreadyExists: true,
        session: activeSession.rows[0]
      });
    }

    // 2️⃣ Crear nueva sesión
    const newSession = await db.query(`
      INSERT INTO putaway_sessions
        (user_id, status)
      VALUES
        ($1, 'picking')
      RETURNING *
    `, [userId]);

    return res.status(201).json({
      success: true,
      alreadyExists: false,
      session: newSession.rows[0]
    });

  } catch (error) {
    console.error("Error starting putaway session:", error);
    return res.status(500).json({
      success: false,
      code: "START_PUTAWAY_ERROR",
      message: "Error iniciando sesión de putaway"
    });
  }
}


// GET ALL PENDING PUTAWAY LINES FOR A USER
export async function getPendingPutaway(req, res) {
  try {
    console.log("🔥 GET /putaway/pending funcionando");

    // 👉 si usas authMiddleware, normalmente viene de req.user
    const userId = req.user?.id || req.query.userId;
    console.log("🔥", userId);
    if (!userId) {
      return res.status(400).json({
        success: false,
        code: "USER_REQUIRED",
        message: "User id requerido"
      });
    }

    // 1️⃣ Buscar sesión activa de putaway del usuario
    const sessionResult = await db.query(`
      SELECT id
      FROM putaway_sessions
      WHERE user_id = $1
        AND status IN ('picking','putting')
      ORDER BY started_at DESC
      LIMIT 1
    `, [userId]);

    if (sessionResult.rowCount === 0) {
      return res.json({
        success: true,
        data: [],
        session: null
      });
    }

    const putawaySessionId = sessionResult.rows[0].id;

    // 2️⃣ Buscar líneas pendientes (NO completed)
    const linesResult = await db.query(`
      SELECT
        pl.id,
        p.sku,
        p.description,
        p.uom,
        pl.picked_qty,
        pl.remaining_qty AS pending_qty
      FROM putaway_lines pl
      JOIN products p ON p.id = pl.product_id
      WHERE pl.putaway_session_id = $1
        AND pl.status IN ('picked','partial')
      ORDER BY p.sku;
    `, [putawaySessionId]);

    const enrichedLines = [];

    for (const line of linesResult.rows) {
      const barcodeResult = await getPrimaryBarcodeBySku(db, line.sku);
      console.log("🟩🟩 BARCODES: ", barcodeResult.rows);
      enrichedLines.push({
        ...line,
        barcode: barcodeResult.rowCount > 0 ? barcodeResult.rows[0].barcode : null
      });
    }

    // 3️⃣ Responder al frontend
    return res.json({
      success: true,
      sessionId: putawaySessionId,
      totalLines: enrichedLines.length,
      data: enrichedLines
    });


  } catch (error) {
    console.error("❌ Error en getPendingPutaway:", error);

    return res.status(500).json({
      success: false,
      code: "INTERNAL_ERROR",
      message: "Error buscando putaway pendientes"
    });
  }
}

// GET A LOCATION ACTIVE USING A BARCODE
export async function scanPutawayLocation(req, res) {
  try {
    const { code } = req.body;
    console.log(code);

    if (!code) {
      return res.status(400).json({
        success: false,
        message: "Código requerido"
      });
    }

    const result = await getActiveStorageLocationByCode(db, code);
    console.log("RESULTADO", result);
    if (result.rowCount === 0) {
      return res.json({
        success: false,
        code: "INVALID_STORAGE_LOCATION",
        message: "Ubicación no válida"
      });
    }

    console.log(result);

    return res.json({
      success: true,
      location: result.rows[0]
    });

  } catch (error) {
    console.error("❌ scanPutawayLocation:", error);
    return res.status(500).json({
      success: false,
      message: "Error buscando ubicación"
    });
  }
}


// ============================================================
// DROP PUTAWAY
// ============================================================

export async function dropPutaway(req, res) {
  console.log("========================================");
  console.log("🚚 INICIANDO DROP PUTAWAY");
  console.log("========================================");

  let client = null;
  let transactionStarted = false;

  try {
    const userId = Number(req.user.id);

    const {
      putaway_session_id,
      product_id,
      to_location_code,
      qty,
    } = req.body;

    const qtyNumber = Number(qty);

    console.log("📥 REQUEST:", {
      userId,
      putaway_session_id,
      product_id,
      to_location_code,
      qty: qtyNumber,
    });

    // 1. Validar cantidad
    if (!Number.isInteger(qtyNumber) || qtyNumber <= 0) {
      return res.status(400).json({
        success: false,
        code: "INVALID_QTY",
        message: "qty debe ser un entero mayor que 0",
      });
    }

    client = await db.connect();

    await client.query("BEGIN");
    transactionStarted = true;

    console.log("🔒 Transacción iniciada");

    // 2. Buscar y bloquear la sesión
    const sessionResult = await client.query(
      `
      SELECT id, status, user_id
      FROM putaway_sessions
      WHERE id = $1
      FOR UPDATE
      `,
      [putaway_session_id]
    );

    if (sessionResult.rowCount === 0) {
      throw {
        status: 404,
        code: "SESSION_NOT_FOUND",
        message: "La sesión no existe",
      };
    }

    const session = sessionResult.rows[0];

    console.log("📋 SESIÓN:", session);

    if (Number(session.user_id) !== userId) {
      throw {
        status: 403,
        code: "SESSION_NOT_OWNED",
        message: "La sesión no pertenece al usuario",
      };
    }

    if (!["picking", "putting"].includes(session.status)) {
      throw {
        status: 400,
        code: "SESSION_NOT_ACTIVE",
        message: "La sesión no está activa",
      };
    }

    // 3. Buscar ubicación STORAGE de destino
    const locationResult =
      await getActiveLocationByCodeAndType(
        client,
        to_location_code,
        "STORAGE"
      );

    if (locationResult.rowCount === 0) {
      throw {
        status: 400,
        code: "INVALID_STORAGE_LOCATION",
        message: "Ubicación destino inválida",
      };
    }

    const toLocation = locationResult.rows[0];
    const destinationWarehouseId = Number(
      toLocation.warehouse_id
    );

    console.log("📍 DESTINO:", {
      id: toLocation.id,
      code: toLocation.code,
      warehouseId: destinationWarehouseId,
    });

    // 4. Encontrar la ubicación PICKING real del usuario
    //    donde están las cantidades pendientes.
    const userLocationResult = await client.query(
      `
      SELECT DISTINCT
        l.id,
        l.code,
        l.warehouse_id,
        l.location_type
      FROM putaway_lines pl
      INNER JOIN products p
        ON p.id = pl.product_id
      INNER JOIN locations l
        ON l.id = pl.to_location_id
      INNER JOIN user_locations ul
        ON ul.location_id = l.id
      WHERE pl.putaway_session_id = $1
        AND p.sku = $2
        AND ul.user_id = $3
        AND pl.status IN ('picked', 'partial')
        AND pl.remaining_qty > 0
        AND l.location_type = 'PICKING'
        AND l.is_active = true
      `,
      [putaway_session_id, product_id, userId]
    );

    console.log(
      "📦 UBICACIONES PICKING ENCONTRADAS:",
      userLocationResult.rows
    );

    if (userLocationResult.rowCount === 0) {
      throw {
        status: 400,
        code: "USER_LOCATION_NOT_FOUND",
        message:
          "No se encontró una ubicación de recogida con unidades pendientes para este producto y usuario.",
      };
    }

    if (userLocationResult.rowCount > 1) {
      throw {
        status: 409,
        code: "MULTIPLE_DOCK_LOCATIONS",
        message:
          "El producto tiene líneas pendientes en varias ubicaciones de recogida.",
      };
    }

    const userLocation = userLocationResult.rows[0];
    const dockLocationId = Number(userLocation.id);
    const sourceWarehouseId = Number(
      userLocation.warehouse_id
    );

    console.log("📍 ORIGEN REAL:", {
      dockLocationId,
      code: userLocation.code,
      sourceWarehouseId,
    });

    // 5. Buscar el producto activo. product_id llega como SKU.
    const product = await getActiveProductBySku(
      client,
      product_id
    );

    if (!product) {
      throw {
        status: 404,
        code: "PRODUCT_NOT_FOUND",
        message: "Producto no existe o no está activo",
      };
    }

    const productId = product.id;

    console.log("✅ PRODUCTO:", {
      id: productId,
      sku: product.sku,
    });

    // 6. Buscar y bloquear las líneas pendientes
    const linesResult = await client.query(
      `
      SELECT
        pl.id,
        pl.putaway_session_id,
        pl.product_id,
        pl.from_location_id,
        pl.to_location_id,
        pl.picked_qty,
        pl.remaining_qty
      FROM putaway_lines pl
      WHERE pl.putaway_session_id = $1
        AND pl.product_id = $2
        AND pl.to_location_id = $3
        AND pl.status IN ('picked', 'partial')
      ORDER BY pl.id
      FOR UPDATE
      `,
      [putaway_session_id, productId, dockLocationId]
    );

    if (linesResult.rowCount === 0) {
      throw {
        status: 400,
        code: "NO_LINES_IN_DOCK",
        message:
          "No hay líneas disponibles de este producto en el dock",
      };
    }

    const availableLines = linesResult.rows;

    const totalRemaining = availableLines.reduce(
      (total, line) =>
        total + Number(line.remaining_qty),
      0
    );

    console.log("📊 CANTIDADES:", {
      requested: qtyNumber,
      totalRemaining,
      linesFound: availableLines.length,
    });

    if (qtyNumber > totalRemaining) {
      throw {
        status: 400,
        code: "QTY_EXCEEDS_PENDING_IN_DOCK",
        message:
          "Cantidad mayor que el total pendiente en dock",
      };
    }

    // 7. Consumir putaway_lines y crear sus respectivos
    //    putaway_drop_lines. Guardamos cada ID para el historial.
    let qtyToDrop = qtyNumber;
    const createdDropLines = [];

    for (const line of availableLines) {
      if (qtyToDrop <= 0) {
        break;
      }

      const currentRemaining = Number(line.remaining_qty);

      if (currentRemaining <= 0) {
        continue;
      }

      const take = Math.min(
        currentRemaining,
        qtyToDrop
      );

      const newRemaining = currentRemaining - take;
      const newStatus =
        newRemaining === 0 ? "completed" : "partial";

      console.log("🔄 PROCESANDO PUTAWAY LINE:", {
        putawayLineId: line.id,
        currentRemaining,
        take,
        newRemaining,
        newStatus,
      });

      await client.query(
        `
        UPDATE putaway_lines
        SET remaining_qty = $1,
            status = $2,
            updated_at = NOW()
        WHERE id = $3
        `,
        [newRemaining, newStatus, line.id]
      );

      // RETURNING permite obtener el ID REAL de esta fila.
      const dropLineResult = await client.query(
        `
        INSERT INTO putaway_drop_lines (
          putaway_session_id,
          putaway_line_id,
          product_id,
          to_location_id,
          qty_dropped,
          status,
          created_by_user_id
        )
        VALUES ($1, $2, $3, $4, $5, 'confirmed', $6)
        RETURNING id, qty_dropped
        `,
        [
          putaway_session_id,
          line.id,
          productId,
          toLocation.id,
          take,
          userId,
        ]
      );

      const dropLine = dropLineResult.rows[0];

      createdDropLines.push({
        id: dropLine.id,
        qty: Number(dropLine.qty_dropped),
      });

      console.log("✅ PUTAWAY DROP LINE CREADA:", {
        dropLineId: dropLine.id,
        putawayLineId: line.id,
        qtyDropped: dropLine.qty_dropped,
      });

      qtyToDrop -= take;
    }

    if (qtyToDrop > 0) {
      throw {
        status: 400,
        code: "QTY_EXCEEDS_PENDING_IN_DOCK",
        message:
          "No hay suficiente cantidad pendiente en el dock",
      };
    }

    // 8. Mover la cantidad TOTAL una sola vez.
    console.log("🚚 MOVIENDO INVENTARIO:", {
      productSku: product.sku,
      fromLocationId: dockLocationId,
      toLocationId: toLocation.id,
      qty: qtyNumber,
    });

    await moveInventoryBetweenLocations(client, {
      warehouseId: sourceWarehouseId,
      productSku: product.sku,
      fromLocationId: dockLocationId,
      toLocationId: toLocation.id,
      qty: qtyNumber,
    });

    console.log("✅ INVENTARIO MOVIDO CORRECTAMENTE");

    // 9. Crear UN movimiento por cada putaway_drop_lines.
    //    Cada referenceId apunta al ID de su drop line.
    for (const dropLine of createdDropLines) {
      console.log("🧾 REGISTRANDO INVENTORY MOVEMENT:", {
        movementType: "PUT AWAY",
        referenceType: "putaway_drop_lines",
        referenceId: String(dropLine.id),
        qty: dropLine.qty,
        fromLocationId: dockLocationId,
        toLocationId: toLocation.id,
      });

      await createInventoryMovement(client, {
        productSku: product.sku,
        fromLocationId: dockLocationId,
        toLocationId: toLocation.id,
        qty: dropLine.qty,
        movementType: "PUT AWAY",
        referenceType: "putaway_drop_lines",
        referenceId: String(dropLine.id),
        createdBy: userId,
        note:
          `Putaway drop ${dropLine.id} a ubicación ${toLocation.code}`,
      });

      console.log(
        "✅ INVENTORY MOVEMENT REGISTRADO PARA DROP LINE:",
        dropLine.id
      );
    }

    // 10. Completar sesión si ya no quedan líneas pendientes
    const sessionUpdateResult = await client.query(
      `
      UPDATE putaway_sessions
      SET status = 'completed',
          completed_at = NOW()
      WHERE id = $1
        AND NOT EXISTS (
          SELECT 1
          FROM putaway_lines
          WHERE putaway_session_id = $1
            AND status IN ('picked', 'partial')
        )
      RETURNING id, status, completed_at
      `,
      [putaway_session_id]
    );

    if (sessionUpdateResult.rowCount > 0) {
      console.log(
        "✅ PUTAWAY SESSION COMPLETADA:",
        sessionUpdateResult.rows[0]
      );
    } else {
      console.log(
        "📦 PUTAWAY SESSION AÚN TIENE LÍNEAS PENDIENTES"
      );
    }

    // 11. Confirmar líneas, inventario e historial juntos
    await client.query("COMMIT");
    transactionStarted = false;

    console.log("✅ COMMIT COMPLETADO:", {
      sessionId: putaway_session_id,
      productSku: product.sku,
      qtyMoved: qtyNumber,
      dropLineIds: createdDropLines.map(
        (dropLine) => dropLine.id
      ),
    });

    return res.status(200).json({
      success: true,
      message: "Putaway completado correctamente",
      data: {
        session,
        dock_location_id: dockLocationId,
        to_location: toLocation,
        product_id: productId,
        product_sku: product.sku,
        qty: qtyNumber,
      },
    });
  } catch (error) {
    console.error("❌ PUTAWAY DROP ERROR:", {
      status: error?.status,
      code: error?.code,
      message: error?.message,
      detail: error?.detail,
    });

    if (client && transactionStarted) {
      try {
        await client.query("ROLLBACK");
        console.log("↩️ ROLLBACK DROP PUTAWAY COMPLETADO");
      } catch (rollbackError) {
        console.error(
          "❌ ERROR HACIENDO ROLLBACK DROP PUTAWAY:",
          rollbackError
        );
      }
    }

    if (error?.status && error?.code) {
      return res.status(error.status).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      code: "SERVER_ERROR",
      message: "Error interno procesando putaway",
    });
  } finally {
    if (client) {
      client.release();
      console.log("🔓 DB CLIENT LIBERADO");
    }
  }
}

// GET ALL PENDING PUTAWAY LINES FOR A USER
export async function getPendingPutawayDrop(req, res) {
  try {
    console.log("🔥 GET /putaway/pending funcionando");

    // 👉 si usas authMiddleware, normalmente viene de req.user
    const userId = req.user?.id || req.query.userId;
    console.log("🔥", userId);
    if (!userId) {
      return res.status(400).json({
        success: false,
        code: "USER_REQUIRED",
        message: "User id requerido"
      });
    }

    // 1️⃣ Buscar sesión activa de putaway del usuario
    const sessionResult = await db.query(`
      SELECT id
      FROM putaway_sessions
      WHERE user_id = $1
        AND status IN ('picking','putting')
      ORDER BY started_at DESC
      LIMIT 1
    `, [userId]);

    if (sessionResult.rowCount === 0) {
      return res.json({
        success: true,
        data: [],
        session: null
      });
    }

    const putawaySessionId = sessionResult.rows[0].id;

    // 2️⃣ Buscar líneas pendientes (NO completed)
    const linesResult = await db.query(`
      SELECT
        pl.id,
        p.sku,
        p.description,
        p.uom,
        pl.picked_qty,
        pl.remaining_qty AS pending_qty
      FROM putaway_lines pl
      JOIN products p ON p.id = pl.product_id
      WHERE pl.putaway_session_id = $1
        AND pl.status IN ('picked','partial')
      ORDER BY p.sku;
    `, [putawaySessionId]);

    const enrichedLines = [];

    for (const line of linesResult.rows) {
      const barcodeResult = await getPrimaryBarcodeBySku(db, line.sku);
      console.log("🟩🟩 BARCODES: ", barcodeResult.rows);
      enrichedLines.push({
        ...line,
        barcode: barcodeResult.rowCount > 0 ? barcodeResult.rows[0].barcode : null
      });
    }

    // 3️⃣ Responder al frontend
    return res.json({
      success: true,
      sessionId: putawaySessionId,
      totalLines: enrichedLines.length,
      data: enrichedLines
    });


  } catch (error) {
    console.error("❌ Error en getPendingPutaway:", error);

    return res.status(500).json({
      success: false,
      code: "INTERNAL_ERROR",
      message: "Error buscando putaway pendientes"
    });
  }
}
