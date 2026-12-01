import db from "../db.js";
import puppeteer from "puppeteer-core";

import {
  buscarExistenciaActualAdmCloud
} from "../integrations/admcloud/admcloud.erpStockSync.js";

import {
  crearAjusteInventarioAdmCloud
} from "../integrations/admcloud/admcloud.adjustmentStock.js";

import {
  sendReturnNoteEmail
} from "../services/sendReturnNoteEmail.js";

const UUID =
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

const RETURN_WAREHOUSE_ID = 1;
const RETURN_WAREHOUSE_CODE = "WH-FA";
const RETURN_WAREHOUSE_ERP_GUID =
  "fa7c2661-a7d8-48f3-346f-08ddcf8310eb";

class ReturnInventoryError extends Error {
  constructor(message) {
    super(message);
    this.status = 422;
    this.title = "No se pudo recibir la devolución";
  }
}

async function resolveReturnWarehouseGuid(client) {
  const result = await client.query(
    `
      SELECT
        id,
        code,
        name,
        status,
        erp_warehouse_id
      FROM warehouses
      WHERE id = $1
      FOR SHARE
    `,
    [RETURN_WAREHOUSE_ID]
  );

  const warehouse = result.rows[0];

  const guid = String(
    warehouse?.erp_warehouse_id ?? ""
  ).trim().toLowerCase();

  if (
    result.rowCount !== 1 ||
    warehouse.code !== RETURN_WAREHOUSE_CODE ||
    warehouse.status !== "ACTIVE" ||
    !UUID.test(guid) ||
    guid !== RETURN_WAREHOUSE_ERP_GUID
  ) {
    throw new ReturnInventoryError(
      "El almacén MILLON (warehouses.id = 1) no está activo o su GUID de AdmCloud no coincide con la configuración."
    );
  }

  return guid;
}

const toUnits = value => {
  const text = String(value ?? "");

  if (!/^\d+(?:\.\d{1,4})?$/.test(text)) {
    return NaN;
  }

  const units = Math.round(Number(text) * 10000);

  return Number.isSafeInteger(units)
    ? units
    : NaN;
};

const unitsAsNumeric = units =>
  `${Math.floor(units / 10000)}.${String(
    units % 10000
  ).padStart(4, "0")}`;

const escapeHtml = value =>
  String(value ?? "").replace(
    /[&<>"']/g,
    char =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      })[char]
  );

const formatQty = value =>
  new Intl.NumberFormat("es-DO", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4
  }).format(Number(value));

const fail = (
  res,
  status,
  title,
  message
) =>
  res.status(status).json({
    success: false,
    title,
    message
  });

/**
 * Aumenta el inventario de Sidial dentro de la misma
 * transacción que crea la nota.
 *
 * Agrupa las líneas repetidas por SKU del WMS.
 */
async function receiveReturnInventory(
  client,
  note,
  deltas,
  createdBy
) {
  const locationResult = await client.query(`
    SELECT
      id,
      warehouse_id
    FROM locations
    WHERE id = 1
      AND warehouse_id = 1
      AND is_active = true
      AND location_type = 'RECEIVING'
    FOR SHARE
  `);

  if (locationResult.rowCount !== 1) {
    throw new ReturnInventoryError(
      "La ubicación 1 RECEPCION no existe, no está activa o no pertenece al almacén MILLON."
    );
  }

  const {
    id: locationId,
    warehouse_id: warehouseId
  } = locationResult.rows[0];

  const products = new Map();
  const bySku = new Map();

  for (const line of deltas) {
    const itemId = String(
      line.erp_item_id ?? ""
    );

    if (!UUID.test(itemId)) {
      throw new ReturnInventoryError(
        `La línea ${line.erp_item_sku} no tiene un ERP Item ID válido.`
      );
    }

    if (!products.has(itemId)) {
      const found = await client.query(
        `
          SELECT sku
          FROM products
          WHERE erp_id = $1
            AND status = 'ACTIVE'
            AND COALESCE(deleted_erp, false) = false
        `,
        [itemId]
      );

      if (
        found.rowCount !== 1 ||
        !found.rows[0].sku
      ) {
        throw new ReturnInventoryError(
          `No hay un producto WMS activo y único para ${line.erp_item_sku} (${itemId}).`
        );
      }

      products.set(
        itemId,
        found.rows[0].sku
      );
    }

    const sku = products.get(itemId);
    const units = toUnits(line.note_quantity);

    if (
      !Number.isSafeInteger(units) ||
      units <= 0
    ) {
      throw new ReturnInventoryError(
        `La cantidad de ${line.erp_item_sku} no es válida.`
      );
    }

    const sum =
      (bySku.get(sku) ?? 0) + units;

    if (!Number.isSafeInteger(sum)) {
      throw new ReturnInventoryError(
        `Cantidad fuera de rango para ${sku}.`
      );
    }

    bySku.set(sku, sum);
  }

  const movements = [];

  for (
    const [sku, units] of
    [...bySku].sort(
      ([a], [b]) => a.localeCompare(b)
    )
  ) {
    const qty = unitsAsNumeric(units);

    const inventory = await client.query(
      `
        INSERT INTO inventory_by_location (
          warehouse_id,
          location_id,
          product_sku,
          qty_on_hand,
          updated_at
        )
        VALUES (
          $1,
          $2,
          $3,
          $4::numeric,
          NOW()
        )

        ON CONFLICT (
          warehouse_id,
          location_id,
          product_sku
        )

        DO UPDATE SET
          qty_on_hand =
            COALESCE(
              inventory_by_location.qty_on_hand,
              0
            ) + EXCLUDED.qty_on_hand,
          updated_at = NOW()

        RETURNING
          id,
          qty_on_hand,
          qty_available
      `,
      [
        warehouseId,
        locationId,
        sku,
        qty
      ]
    );

    const movement = await client.query(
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
          $1,
          NULL,
          $2,
          $3::numeric,
          'RECEIPT',
          'RETURN_NOTE',
          $4,
          $5,
          $6
        )
        RETURNING id
      `,
      [
        sku,
        locationId,
        qty,
        String(note.id),
        createdBy,
        `Devolución ${note.document_type} ${
          note.erp_document_number ??
          note.erp_document_id
        }, nota ND-${note.id}`
      ]
    );

    movements.push({
      sku,
      qty,
      inventory_id:
        inventory.rows[0].id,
      movement_id:
        movement.rows[0].id
    });
  }

  console.log(
    "📦 Inventario recibido por nota de devolución:",
    {
      note_id: note.id,
      movements
    }
  );

  return movements;
}

/**
 * Para CONDUCE:
 * - Agrupa cantidades de la nota por producto ERP.
 * - Consulta el stock del almacén MILLON.
 * - Crea un ajuste con una línea por producto.
 *
 * Se llama después del COMMIT local.
 */
async function syncDispatchReturnAdjustment(
  note,
  locationGuid,
  deltas
) {
  const byItemId = new Map();

  for (const line of deltas) {
    const itemId = String(
      line.erp_item_id ?? ""
    ).trim().toLowerCase();

    const units =
      toUnits(line.note_quantity);

    if (
      !UUID.test(itemId) ||
      !Number.isSafeInteger(units) ||
      units <= 0
    ) {
      throw new ReturnInventoryError(
        `Producto o cantidad inválida en ${line.erp_item_sku}.`
      );
    }

    const sum =
      (byItemId.get(itemId) ?? 0) +
      units;

    if (!Number.isSafeInteger(sum)) {
      throw new ReturnInventoryError(
        `Cantidad fuera de rango para ${itemId}.`
      );
    }

    byItemId.set(itemId, sum);
  }

  if (byItemId.size > 100) {
    throw new ReturnInventoryError(
      "AdmCloud admite hasta 100 productos por ajuste en este servicio."
    );
  }

  const items = [];

  for (
    const [itemId, units] of
    [...byItemId].sort(
      ([a], [b]) =>
        a.localeCompare(b)
    )
  ) {
    const cantidadActual =
      await buscarExistenciaActualAdmCloud({
        itemId,
        locationId: locationGuid
      });

    if (
      !Number.isFinite(
        cantidadActual
      ) ||
      cantidadActual < 0
    ) {
      throw new ReturnInventoryError(
        `Stock inválido para ${itemId}.`
      );
    }

    const cantidadNueva = Number(
      (
        cantidadActual +
        Number(
          unitsAsNumeric(units)
        )
      ).toPrecision(15)
    );

    if (
      !Number.isFinite(
        cantidadNueva
      )
    ) {
      throw new ReturnInventoryError(
        `Stock resultante inválido para ${itemId}.`
      );
    }

    items.push({
      itemId,
      cantidadActual,
      cantidadNueva
    });
  }

  const referencia =
    `SIDIAL-DEVOLUCION-ND-${note.id}`;

  console.log(
    "☁️ Ajuste AdmCloud del conduce:",
    {
      noteId: note.id,
      locationGuid,
      referencia,
      items
    }
  );

  const result =
    await crearAjusteInventarioAdmCloud({
      locationId: locationGuid,
      referencia,
      notas:
        `Devolución del conduce ${
          note.erp_document_number ??
          note.erp_document_id
        }, nota ND-${note.id}`,
      ejecutar: true,
      items
    });

  if (
    !result?.success ||
    !result.ejecutado ||
    !result.data?.adjustmentId
  ) {
    throw new Error(
      `No se confirmó el GUID del ajuste AdmCloud para ND-${note.id}. Verifica la referencia ${referencia}.`
    );
  }

  return {
    adjustmentId:
      result.data.adjustmentId,
    referencia,
    items
  };
}

function noteHtml(note, lines) {
  const date =
    new Intl.DateTimeFormat(
      "es-DO",
      {
        timeZone:
          "America/Santo_Domingo",
        dateStyle: "medium",
        timeStyle: "short"
      }
    ).format(
      new Date(
        note.created_at
      )
    );

  const rows = lines
    .map(
      (line, index) => `
        <tr>
          <td>${index + 1}</td>

          <td>
            ${escapeHtml(
              line.erp_item_sku
            )}
          </td>

          <td>
            ${escapeHtml(
              line.erp_item_name
            )}
          </td>

          <td class="number">
            ${formatQty(
              line.erp_quantity
            )}
          </td>

          <td class="number">
            ${formatQty(
              line.prior_noted_quantity
            )}
          </td>

          <td class="number">
            <strong>
              ${formatQty(
                line.note_quantity
              )}
            </strong>
          </td>

          <td class="number">
            ${formatQty(
              line.total_returned_quantity
            )}
          </td>
        </tr>
      `
    )
    .join("");

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />

  <style>
    * {
      box-sizing: border-box;
    }

    body {
      font: 12px Arial, sans-serif;
      color: #17233c;
      margin: 0;
    }

    header {
      display: flex;
      justify-content: space-between;
      gap: 25px;
      border-bottom: 3px solid #eab308;
      padding-bottom: 15px;
      margin-bottom: 20px;
    }

    h1 {
      font-size: 21px;
      margin: 0 0 5px;
    }

    .sub {
      color: #64748b;
    }

    .meta {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 9px 20px;
      margin-bottom: 25px;
      padding: 14px;
      background: #f8fafc;
      border-radius: 7px;
    }

    .meta span {
      color: #64748b;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }

    th {
      background: #17233c;
      color: #fff;
      text-align: left;
      padding: 9px 6px;
    }

    td {
      border-bottom:
        1px solid #e2e8f0;
      padding: 9px 6px;
      overflow-wrap: anywhere;
    }

    .number {
      text-align: right;
    }

    th:nth-child(1) {
      width: 5%;
    }

    th:nth-child(2) {
      width: 15%;
    }

    th:nth-child(3) {
      width: 32%;
    }

    th:nth-child(n+4) {
      width: 12%;
      text-align: right;
    }

    .foot {
      margin-top: 24px;
      padding-top: 12px;
      border-top:
        1px solid #e2e8f0;
      color: #475569;
      font-size: 11px;
    }

    @page {
      size: A4;
      margin: 15mm 10mm;
    }
  </style>
</head>

<body>
  <header>
    <div>
      <h1>
        NOTA DE DEVOLUCIÓN
      </h1>

      <div class="sub">
        Documento interno del WMS
        · ND-${escapeHtml(
          note.id
        )}
      </div>
    </div>

    <div>
      <strong>Fecha:</strong>
      ${escapeHtml(date)}
    </div>
  </header>

  <div class="meta">
    <div>
      <span>Documento:</span>
      ${escapeHtml(
        note.document_type
      )}
      ${escapeHtml(
        note.erp_document_number
      )}
    </div>

    <div>
      <span>Cliente:</span>
      ${escapeHtml(
        note.customer_name ||
        "-"
      )}
    </div>

    <div>
      <span>Ubicación:</span>
      ${escapeHtml(
        note.location_name ||
        "-"
      )}
    </div>

    <div>
      <span>Nota:</span>
      ND-${escapeHtml(
        note.id
      )}
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th>No.</th>
        <th>SKU</th>
        <th>Producto</th>
        <th>Documento</th>
        <th>En notas anteriores</th>
        <th>Esta nota</th>
        <th>Total devuelto</th>
      </tr>
    </thead>

    <tbody>
      ${rows}
    </tbody>
  </table>

  <div class="foot">
    Esta nota registra únicamente
    las unidades devueltas en esta
    operación. Es un documento
    interno y no constituye una
    nota de crédito fiscal.
  </div>
</body>
</html>`;
}

async function renderPdf(
  note,
  lines
) {
  const executablePath =
    process.env
      .CHROME_EXECUTABLE_PATH ||
    (
      process.platform === "win32"
        ? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
        : "/snap/bin/chromium"
    );

  const browser =
    await puppeteer.launch({
      executablePath,
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox"
      ]
    });

  try {
    const page =
      await browser.newPage();

    await page.setContent(
      noteHtml(note, lines),
      {
        waitUntil:
          "domcontentloaded",
        timeout: 60000
      }
    );

    return Buffer.from(
      await page.pdf({
        format: "A4",
        printBackground: true,
        margin: {
          top: "15mm",
          right: "10mm",
          bottom: "15mm",
          left: "10mm"
        }
      })
    );
  } finally {
    await browser.close();
  }
}

function sendPdf(
  res,
  note,
  pdf,
  emailStatus = null
) {
  res.set({
    "Content-Type":
      "application/pdf",

    "Content-Disposition":
      `attachment; filename="nota_devolucion_ND-${note.id}.pdf"`,

    "Content-Length":
      String(pdf.length),

    "Cache-Control":
      "no-store",

    "X-Return-Note-Id":
      String(note.id),

    "Access-Control-Expose-Headers":
      "X-Return-Note-Id, Content-Disposition"
  });

  if (emailStatus) {
    res.set(
      "X-Return-Email-Status",
      emailStatus
    );

    res.set(
      "Access-Control-Expose-Headers",
      "X-Return-Note-Id, X-Return-Email-Status, Content-Disposition"
    );
  }

  return res
    .status(200)
    .send(pdf);
}

// POST /api/returns/:tipo/:guid/notes
export async function createReturnNotePdfController(
  req,
  res
) {
  const tipo = String(
    req.params.tipo ?? ""
  )
    .trim()
    .toUpperCase();

  const guid = String(
    req.params.guid ?? ""
  )
    .trim()
    .toLowerCase();

  if (
    tipo !== "FACTURA" &&
    tipo !== "CONDUCE"
  ) {
    return fail(
      res,
      422,
      "Tipo no disponible",
      "El tipo debe ser FACTURA o CONDUCE."
    );
  }

  if (!UUID.test(guid)) {
    return fail(
      res,
      400,
      "Documento inválido",
      "El GUID del documento es inválido."
    );
  }

  let client;
  let tx = false;

  try {
    client = await db.connect();

    await client.query("BEGIN");
    tx = true;

    // Mismo bloqueo usado al
    // confirmar una línea de devolución.
    await client.query(
      `
        SELECT pg_advisory_xact_lock(
          hashtext(
            'erp_inspection_lines'
          ),
          hashtext($1::text)
        )
      `,
      [`${tipo}:${guid}`]
    );

    const table =
      tipo === "FACTURA"
        ? "erp_invoices"
        : "erp_dispatches";

    const headerResult =
      await client.query(
        `
          SELECT
            erp_id,
            erp_numero,
            erp_cliente,
            erp_ubicacion,
            erp_anulado
          FROM ${table}
          WHERE erp_id =
            $1::uuid
          FOR UPDATE
        `,
        [guid]
      );

    if (
      !headerResult.rowCount ||
      headerResult.rows[0]
        .erp_anulado
    ) {
      await client.query(
        "ROLLBACK"
      );
      tx = false;

      return fail(
        res,
        404,
        "Documento no disponible",
        "El documento no existe o fue anulado."
      );
    }

    // Si el ajuste de una nota anterior
    // está pendiente, no crear otra.
    if (tipo === "CONDUCE") {
      const pending =
        await client.query(
          `
            SELECT
              id,
              admcloud_adjustment_status,
              admcloud_adjustment_reference
            FROM erp_return_notes
            WHERE document_type =
              'CONDUCE'
              AND erp_document_id =
                $1::uuid
              AND
                admcloud_adjustment_status
                IN (
                  'PENDING',
                  'PROCESSING',
                  'UNCERTAIN'
                )
            ORDER BY id DESC
            LIMIT 1
          `,
          [guid]
        );

      if (pending.rowCount) {
        await client.query(
          "ROLLBACK"
        );
        tx = false;

        return res
          .status(409)
          .json({
            success: false,
            title:
              "Ajuste AdmCloud pendiente",

            message:
              `Revisa la nota ND-${pending.rows[0].id} y su ajuste en AdmCloud antes de crear otra devolución.`,

            note_id:
              String(
                pending.rows[0].id
              ),

            admcloud_adjustment_status:
              pending.rows[0]
                .admcloud_adjustment_status,

            referencia:
              pending.rows[0]
                .admcloud_adjustment_reference
          });
      }
    }

    const linesResult =
      await client.query(
        `
          SELECT
            l.id,
            l.erp_line_id,
            l.erp_item_id,
            l.erp_item_sku,
            l.erp_item_name,
            l.erp_quantity,
            l.returned_quantity,

            COALESCE(
              n.total_noted,
              0
            )::numeric
              AS already_noted

          FROM erp_inspection_lines l

          LEFT JOIN (
            SELECT
              nl.erp_line_id,
              SUM(
                nl.note_quantity
              ) AS total_noted

            FROM erp_return_note_lines nl

            JOIN erp_return_notes rn
              ON rn.id =
                nl.note_id

            WHERE rn.document_type =
              $2

              AND
                rn.erp_document_id =
                $1::uuid

            GROUP BY
              nl.erp_line_id
          ) n
            ON n.erp_line_id =
              l.erp_line_id

          WHERE l.document_type =
            $2

            AND l.erp_document_id =
              $1::uuid

          ORDER BY
            l.erp_row_order
              NULLS LAST,
            l.id

          FOR UPDATE OF l
        `,
        [guid, tipo]
      );

    const deltas = [];

    for (
      const line of
      linesResult.rows
    ) {
      const target = toUnits(
        line.returned_quantity ??
        0
      );

      const previous = toUnits(
        line.already_noted
      );

      const maximum = toUnits(
        line.erp_quantity
      );

      if (
        ![
          target,
          previous,
          maximum
        ].every(
          Number.isSafeInteger
        ) ||
        target > maximum ||
        target < previous
      ) {
        await client.query(
          "ROLLBACK"
        );
        tx = false;

        return fail(
          res,
          409,
          "Cantidad sin conciliar",
          `Revisa la línea ${line.erp_item_sku}: lo devuelto debe estar entre lo ya documentado y la cantidad del documento.`
        );
      }

      if (target > previous) {
        deltas.push({
          inspection_line_id:
            line.id,

          erp_line_id:
            line.erp_line_id,

          erp_item_id:
            line.erp_item_id,

          erp_item_sku:
            line.erp_item_sku,

          erp_item_name:
            line.erp_item_name,

          erp_quantity:
            line.erp_quantity,

          prior_noted_quantity:
            previous / 10000,

          note_quantity:
            (target - previous) /
            10000,

          total_returned_quantity:
            target / 10000
        });
      }
    }

    if (!deltas.length) {
      await client.query(
        "ROLLBACK"
      );
      tx = false;

      return fail(
        res,
        409,
        "Sin nuevas devoluciones",
        "Todas las cantidades devueltas ya están documentadas en notas anteriores."
      );
    }

    const header =
      headerResult.rows[0];

    let returnWarehouseGuid =
      null;

    if (tipo === "CONDUCE") {
      // Leer warehouses.id = 1 y
      // comprobar su GUID AdmCloud.
      returnWarehouseGuid =
        await resolveReturnWarehouseGuid(
          client
        );

      const uniqueItems =
        new Set();

      for (const line of deltas) {
        if (
          !UUID.test(
            String(
              line.erp_item_id ??
              ""
            )
          )
        ) {
          await client.query(
            "ROLLBACK"
          );
          tx = false;

          return fail(
            res,
            422,
            "Producto AdmCloud inválido",
            `La línea ${line.erp_item_sku} no tiene un GUID de producto válido.`
          );
        }

        uniqueItems.add(
          String(
            line.erp_item_id
          ).toLowerCase()
        );
      }

      if (
        uniqueItems.size > 100
      ) {
        await client.query(
          "ROLLBACK"
        );
        tx = false;

        return fail(
          res,
          422,
          "Demasiados productos",
          "El ajuste de AdmCloud admite hasta 100 productos por nota."
        );
      }
    }

    const inserted =
      await client.query(
        `
          INSERT INTO
            erp_return_notes (
              document_type,
              erp_document_id,
              erp_document_number,
              customer_name,
              location_name,
              created_by
            )
          VALUES (
            $1,
            $2::uuid,
            $3,
            $4,
            $5,
            $6
          )
          RETURNING *
        `,
        [
          tipo,
          guid,
          header.erp_numero,
          header.erp_cliente,
          header.erp_ubicacion,
          req.user?.id ?? null
        ]
      );

    const note =
      inserted.rows[0];

    if (tipo === "CONDUCE") {
      note.admcloud_adjustment_reference =
        `SIDIAL-DEVOLUCION-ND-${note.id}`;

      await client.query(
        `
          UPDATE erp_return_notes
          SET
            admcloud_adjustment_status =
              'PENDING',

            admcloud_adjustment_reference =
              $2

          WHERE id = $1
        `,
        [
          note.id,
          note
            .admcloud_adjustment_reference
        ]
      );
    }

    for (const line of deltas) {
      await client.query(
        `
          INSERT INTO
            erp_return_note_lines (
              note_id,
              inspection_line_id,
              erp_line_id,
              erp_item_sku,
              erp_item_name,
              erp_quantity,
              prior_noted_quantity,
              note_quantity,
              total_returned_quantity
            )
          VALUES (
            $1,
            $2,
            $3,
            $4,
            $5,
            $6,
            $7,
            $8,
            $9
          )
        `,
        [
          note.id,
          line.inspection_line_id,
          line.erp_line_id,
          line.erp_item_sku,
          line.erp_item_name,
          line.erp_quantity,
          line.prior_noted_quantity,
          line.note_quantity,
          line.total_returned_quantity
        ]
      );
    }

    // Nota, inventario y movimientos
    // dentro de una transacción local.
    await receiveReturnInventory(
      client,
      note,
      deltas,
      req.user?.id ?? null
    );

    // Si falla el PDF, se hace
    // ROLLBACK del cambio local.
    const pdf = await renderPdf(
      note,
      deltas
    );

    await client.query(
      "COMMIT"
    );
    tx = false;

    client.release();
    client = null;

    if (tipo === "CONDUCE") {
      try {
        // Marcar el inicio antes
        // de llamar a AdmCloud.
        const started =
          await db.query(
            `
              UPDATE
                erp_return_notes
              SET
                admcloud_adjustment_status =
                  'PROCESSING',

                admcloud_adjustment_attempted_at =
                  NOW()

              WHERE id = $1

                AND
                  admcloud_adjustment_status =
                  'PENDING'

              RETURNING id
            `,
            [note.id]
          );

        if (
          started.rowCount !== 1
        ) {
          throw new Error(
            "El ajuste de esta nota ya fue procesado o cambió de estado."
          );
        }

        const adjustment =
          await syncDispatchReturnAdjustment(
            note,
            returnWarehouseGuid,
            deltas
          );

        const confirmed =
          await db.query(
            `
              UPDATE
                erp_return_notes
              SET
                admcloud_adjustment_status =
                  'SYNCED',

                admcloud_adjustment_id =
                  $2::uuid,

                admcloud_adjustment_error =
                  NULL,

                admcloud_adjustment_synced_at =
                  NOW()

              WHERE id = $1

                AND
                  admcloud_adjustment_status =
                  'PROCESSING'

              RETURNING id
            `,
            [
              note.id,
              adjustment.adjustmentId
            ]
          );

        if (
          confirmed.rowCount !== 1
        ) {
          throw new Error(
            "AdmCloud creó el ajuste, pero no se pudo confirmar la nota local."
          );
        }

        console.log(
          "✅ Ajuste AdmCloud confirmado:",
          {
            noteId: note.id,

            adjustmentId:
              adjustment
                .adjustmentId,

            referencia:
              adjustment
                .referencia
          }
        );
      } catch (syncError) {
        console.error(
          "❌ Ajuste AdmCloud requiere conciliación:",
          {
            noteId: note.id,

            referencia:
              note
                .admcloud_adjustment_reference,

            error:
              syncError
          }
        );

        try {
          await db.query(
            `
              UPDATE
                erp_return_notes

              SET
                admcloud_adjustment_status =
                  'UNCERTAIN',

                admcloud_adjustment_error =
                  $2

              WHERE id = $1
                AND
                  admcloud_adjustment_status
                  <> 'SYNCED'
            `,
            [
              note.id,

              String(
                syncError.message ??
                syncError
              ).slice(
                0,
                2000
              )
            ]
          );
        } catch (
          persistError
        ) {
          console.error(
            "❌ No se pudo guardar el estado del ajuste:",
            persistError
          );
        }

        return res
          .status(502)
          .json({
            success: false,

            title:
              "Ajuste AdmCloud sin confirmar",

            message:
              "La nota, el PDF y el inventario de Sidial se guardaron. " +
              "Comprueba en AdmCloud la referencia antes de reintentar cualquier ajuste.",

            note_id:
              String(note.id),

            referencia:
              note
                .admcloud_adjustment_reference,

            admcloud_adjustment_status:
              "UNCERTAIN",

            pdf_url:
              `/api/returns/${tipo}/${guid}/notes/${note.id}/pdf`
          });
      }
    }

    let emailStatus = "SENT";

    try {
      await sendReturnNoteEmail({
        pdfBuffer: pdf,
        note,
        lines: deltas
      });
    } catch (emailError) {
      emailStatus = "FAILED";

      console.error(
        "❌ Nota guardada, pero falló el correo:",
        {
          note_id: note.id,
          message:
            emailError.message
        }
      );
    }

    return sendPdf(
      res,
      note,
      pdf,
      emailStatus
    );
  } catch (error) {
    if (tx) {
      try {
        await client.query(
          "ROLLBACK"
        );
      } catch (
        rollbackError
      ) {
        console.error(
          "Error en ROLLBACK:",
          rollbackError
        );
      }
    }

    console.error(
      "❌ Error creando nota de devolución PDF:",
      error
    );

    return fail(
      res,
      error.status ?? 500,

      error.title ??
        "Error generando nota",

      error.status
        ? error.message
        : "No se pudo generar la nota de devolución."
    );
  } finally {
    client?.release();
  }
}

// GET /api/returns/:tipo/:guid/notes/:noteId/pdf
export async function downloadReturnNotePdfController(
  req,
  res
) {
  const tipo = String(
    req.params.tipo ?? ""
  )
    .trim()
    .toUpperCase();

  const guid = String(
    req.params.guid ?? ""
  )
    .trim()
    .toLowerCase();

  const noteId = String(
    req.params.noteId ?? ""
  ).trim();

  if (
    ![
      "FACTURA",
      "CONDUCE"
    ].includes(tipo) ||
    !UUID.test(guid) ||
    !/^[1-9]\d*$/.test(
      noteId
    )
  ) {
    return fail(
      res,
      400,
      "Solicitud inválida",
      "Tipo, GUID o número de nota inválido."
    );
  }

  try {
    const noteResult =
      await db.query(
        `
          SELECT *
          FROM erp_return_notes
          WHERE id = $1::bigint
            AND document_type =
              $2
            AND erp_document_id =
              $3::uuid
        `,
        [
          noteId,
          tipo,
          guid
        ]
      );

    if (
      !noteResult.rowCount
    ) {
      return fail(
        res,
        404,
        "Nota no encontrada",
        "No existe una nota para este documento."
      );
    }

    const linesResult =
      await db.query(
        `
          SELECT *
          FROM erp_return_note_lines
          WHERE note_id =
            $1::bigint
          ORDER BY id
        `,
        [noteId]
      );

    const pdf =
      await renderPdf(
        noteResult.rows[0],
        linesResult.rows
      );

    return sendPdf(
      res,
      noteResult.rows[0],
      pdf
    );
  } catch (error) {
    console.error(
      "❌ Error descargando nota PDF:",
      error
    );

    return fail(
      res,
      500,
      "Error descargando nota",
      "No se pudo descargar la nota de devolución."
    );
  }
}

// GET /api/returns/:tipo/:guid/notes
export async function listReturnNotesController(
  req,
  res
) {
  const tipo = String(
    req.params.tipo ?? ""
  )
    .trim()
    .toUpperCase();

  const guid = String(
    req.params.guid ?? ""
  )
    .trim()
    .toLowerCase();

  if (
    ![
      "FACTURA",
      "CONDUCE"
    ].includes(tipo) ||
    !UUID.test(guid)
  ) {
    return fail(
      res,
      400,
      "Solicitud inválida",
      "Tipo o GUID inválido."
    );
  }

  try {
    const result =
      await db.query(
        `
          SELECT
            n.id,
            n.created_at,
            n.erp_document_number,

            COUNT(
              l.id
            )::integer
              AS line_count,

            COALESCE(
              SUM(
                l.note_quantity
              ),
              0
            )::numeric
              AS total_units

          FROM erp_return_notes n

          JOIN
            erp_return_note_lines l
            ON l.note_id =
              n.id

          WHERE n.document_type =
            $2

            AND n.erp_document_id =
              $1::uuid

          GROUP BY n.id
          ORDER BY n.id DESC
        `,
        [guid, tipo]
      );

    return res
      .status(200)
      .json({
        success: true,
        notes: result.rows
      });
  } catch (error) {
    console.error(
      "❌ Error consultando notas de devolución:",
      error
    );

    return fail(
      res,
      500,
      "Error consultando notas",
      "No se pudieron consultar las notas de devolución."
    );
  }
}