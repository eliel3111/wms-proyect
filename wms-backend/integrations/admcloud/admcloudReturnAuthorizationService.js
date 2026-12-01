//File: wms-background/integrations/admcloud/admcloudReturnAuthorizationService.js

// Ejecutar esta migración una sola vez antes de registrar la ruta:
// CREATE TABLE IF NOT EXISTS erp_return_authorizations (
//   document_type text NOT NULL CHECK (document_type IN ('CONDUCE', 'FACTURA')),
//   erp_document_id uuid NOT NULL,
//   authorization_erp_id uuid UNIQUE,
//   authorization_doc_date date NOT NULL,
//   sync_status text NOT NULL DEFAULT 'CREATING'
//     CHECK (sync_status IN ('CREATING', 'SYNCED', 'UNCERTAIN')),
//   payload_hash text,
//   last_error text,
//   created_at timestamptz NOT NULL DEFAULT now(),
//   updated_at timestamptz NOT NULL DEFAULT now(),
//   PRIMARY KEY (document_type, erp_document_id)
// );

import { createHash } from "node:crypto";
import admcloudClient from "./admcloudClient.js";
import db from "../../db.js";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

// admcloudClient ya usa /api como baseURL y añade la autenticación.
const ENDPOINT = "/CustomerReturnAuthorizations";

class ReturnSyncError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}

function dateOnly(value) {
  if (!value) return null;

  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }

  const date = String(value).slice(0, 10);

  return /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? date
    : null;
}

function todayInDominicanRepublic() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Santo_Domingo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());

  const value = Object.fromEntries(
    parts.map(part => [part.type, part.value])
  );

  return `${value.year}-${value.month}-${value.day}`;
}

function numberRequired(
  value,
  name,
  {
    positive = false,
    integer = false
  } = {}
) {
  const number = Number(value);

  if (
    value === null ||
    value === undefined ||
    value === "" ||
    !Number.isFinite(number) ||
    (positive && number <= 0) ||
    (integer && !Number.isInteger(number))
  ) {
    throw new ReturnSyncError(
      `La línea no tiene un valor válido para ${name}.`
    );
  }

  return number;
}

function findGuid(value, depth = 0) {
  if (
    typeof value === "string" &&
    UUID.test(value)
  ) {
    return value.toLowerCase();
  }

  if (
    !value ||
    typeof value !== "object" ||
    depth > 2
  ) {
    return null;
  }

  for (const key of [
    "ID",
    "id",
    "Guid",
    "guid",
    "Data",
    "data",
    "value"
  ]) {
    const found = findGuid(
      value[key],
      depth + 1
    );

    if (found) return found;
  }

  return null;
}

async function admRequest(
  method,
  id = "",
  payload
) {
  try {
    const url =
      `${ENDPOINT}${id ? `/${encodeURIComponent(id)}` : ""}`;

    const response =
      method === "GET"
        ? await admcloudClient.get(url)
        : method === "POST"
          ? await admcloudClient.post(url, payload)
          : await admcloudClient.put(url, payload);

    const result = response.data;

    if (result?.success === false) {
      throw new ReturnSyncError(
        `Adm Cloud rechazó ${method}: ${
          String(result.message || "Error").slice(0, 350)
        }`,
        502
      );
    }

    return result;
  } catch (error) {
    if (error instanceof ReturnSyncError) {
      throw error;
    }

    const message = String(
      error.response?.data?.message ||
      error.message ||
      "Error de conexión"
    );

    throw new ReturnSyncError(
      `Adm Cloud ${method}: ${message.slice(0, 350)}`,
      502
    );
  }
}

function getCurrencyID(header) {
  const currency = String(
    header.erp_raw_data?.CurrencyID ||
    process.env.ADM_CLOUD_RETURN_CURRENCY_ID ||
    "DOP"
  )
    .trim()
    .toUpperCase();

  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new ReturnSyncError(
      "CurrencyID debe ser un código de moneda de tres letras."
    );
  }

  return currency;
}

function returnLinesToItems(
  lines,
  docDate,
  header,
  currency
) {
  const raw = header.erp_raw_data || {};

  return lines.map(line => {
    const rate =
      Number(line.erp_exchange_rate) > 0
        ? Number(line.erp_exchange_rate)
        : Number(raw.ExchangeRate) > 0
          ? Number(raw.ExchangeRate)
          : currency === "DOP"
            ? 1
            : null;

    if (rate === null) {
      throw new ReturnSyncError(
        "Falta la tasa de cambio de una línea."
      );
    }

    if (!UUID.test(String(line.erp_line_id || ""))) {
      throw new ReturnSyncError(
        `Falta erp_line_id en la línea local ${line.id}.`
      );
    }

    const quantity = numberRequired(
      line.returned_quantity,
      "returned_quantity"
    );

    const maximum = numberRequired(
      line.erp_quantity,
      "erp_quantity"
    );

    if (quantity < 0 || quantity > maximum) {
      throw new ReturnSyncError(
        `Cantidad inválida en la línea ${line.id}: ${quantity}/${maximum}.`
      );
    }

    const item = {
      RowOrder: numberRequired(
        line.erp_row_order,
        "erp_row_order",
        { integer: true }
      ),

      ItemID: line.erp_item_id,
      Name: line.erp_item_name,

      Cost: numberRequired(
        line.erp_cost,
        "erp_cost"
      ),

      Price: numberRequired(
        line.erp_price,
        "erp_price"
      ),

      Quantity: quantity,

      RowType: numberRequired(
        line.erp_row_type,
        "erp_row_type",
        { integer: true }
      ),

      EstimatedDeliveryDate:
        dateOnly(line.erp_estimated_delivery_date) ||
        docDate,

      ExchangeRate: rate,

      WarrantyDays: numberRequired(
        line.erp_warranty_days,
        "erp_warranty_days",
        { integer: true }
      ),

      WarrantyUnits: numberRequired(
        line.erp_warranty_units,
        "erp_warranty_units",
        { integer: true }
      ),

      SourceTransactionID: header.erp_id,
      SourceRowID: line.erp_line_id
    };

    if (line.erp_uom_id) {
      item.UOMID = line.erp_uom_id;
    }

    if (line.erp_location_id) {
      item.LocationID = line.erp_location_id;
    }

    return item;
  });
}

function existingItemsWithIds(newItems, remote) {
  const document =
    remote?.data?.Items
      ? remote.data
      : remote?.Items
        ? remote
        : remote?.data?.data;

  if (!Array.isArray(document?.Items)) {
    throw new ReturnSyncError(
      "Adm Cloud no devolvió las líneas existentes. Se canceló el PUT.",
      502
    );
  }

  const matched = new Set();

  const updated = newItems
    .map(item => {
      const candidates = document.Items.filter(old =>
        old.SourceRowID
          ? String(old.SourceRowID).toLowerCase() ===
            item.SourceRowID.toLowerCase()
          : Number(old.RowOrder) === item.RowOrder &&
            String(old.ItemID || "").toLowerCase() ===
              String(item.ItemID || "").toLowerCase()
      );

      if (candidates.length > 1) {
        throw new ReturnSyncError(
          "Hay líneas ambiguas en la autorización.",
          409
        );
      }

      if (candidates.length === 0) {
        return item.Quantity > 0
          ? item
          : null;
      }

      const old = candidates[0];

      if (
        !UUID.test(String(old.ID || "")) ||
        matched.has(old.ID)
      ) {
        throw new ReturnSyncError(
          "Falta o se repite el ID de una línea de Adm Cloud.",
          409
        );
      }

      matched.add(old.ID);

      return {
        ...item,
        ID: old.ID
      };
    })
    .filter(Boolean);

  if (
    document.Items.some(
      old => !matched.has(old.ID)
    )
  ) {
    throw new ReturnSyncError(
      "La autorización tiene líneas que no coinciden con el documento local.",
      409
    );
  }

  return {
    document,
    items: updated
  };
}

async function markUncertain(
  client,
  tipo,
  guid,
  error
) {
  try {
    await client.query(
      `
        UPDATE erp_return_authorizations
        SET
          sync_status = 'UNCERTAIN',
          last_error = $3,
          updated_at = now()
        WHERE document_type = $1
          AND erp_document_id = $2::uuid
      `,
      [
        tipo,
        guid,
        String(error.message).slice(0, 500)
      ]
    );
  } catch (dbError) {
    console.error(
      "No se pudo registrar el estado incierto:",
      dbError
    );
  }
}

export async function syncAdmCloudReturnAuthorization(
  tipoInput,
  guidInput
) {
  const tipo = String(tipoInput || "")
    .trim()
    .toUpperCase();

  const guid = String(guidInput || "")
    .trim()
    .toLowerCase();

  if (
    !["CONDUCE", "FACTURA"].includes(tipo) ||
    !UUID.test(guid)
  ) {
    throw new ReturnSyncError(
      "Tipo o GUID inválido.",
      400
    );
  }

  let client;
  let locked = false;

  try {
    client = await db.connect();

    // Misma clave de bloqueo usada al actualizar returned_quantity.
    await client.query(
      `
        SELECT pg_advisory_lock(
          hashtext('erp_inspection_lines'),
          hashtext($1::text)
        )
      `,
      [`${tipo}:${guid}`]
    );

    locked = true;

    const table =
      tipo === "CONDUCE"
        ? "erp_dispatches"
        : "erp_invoices";

    const headerResult = await client.query(
      `
        SELECT
          erp_id,
          erp_numero,
          erp_cliente_id,
          erp_ubicacion_id,
          erp_raw_data,
          erp_anulado
        FROM ${table}
        WHERE erp_id = $1::uuid
      `,
      [guid]
    );

    if (!headerResult.rowCount) {
      throw new ReturnSyncError(
        "Documento no encontrado.",
        404
      );
    }

    const header = headerResult.rows[0];

    if (header.erp_anulado) {
      throw new ReturnSyncError(
        "El documento está anulado."
      );
    }

    if (
      !header.erp_cliente_id ||
      !header.erp_ubicacion_id
    ) {
      throw new ReturnSyncError(
        "Falta cliente o ubicación ERP en el encabezado."
      );
    }

    const linesResult = await client.query(
      `
        SELECT *
        FROM erp_inspection_lines
        WHERE document_type = $1
          AND erp_document_id = $2::uuid
        ORDER BY erp_row_order, id
      `,
      [tipo, guid]
    );

    const lines = linesResult.rows;

    if (!lines.length) {
      throw new ReturnSyncError(
        "El documento no tiene líneas sincronizadas."
      );
    }

    const trackedResult = await client.query(
      `
        SELECT *
        FROM erp_return_authorizations
        WHERE document_type = $1
          AND erp_document_id = $2::uuid
      `,
      [tipo, guid]
    );

    const tracked = trackedResult.rows[0];

    if (
      tracked &&
      tracked.sync_status !== "SYNCED"
    ) {
      throw new ReturnSyncError(
        "El último envío a Adm Cloud quedó incierto. Revisa la solicitud en Adm Cloud antes de reintentar.",
        409
      );
    }

    const docDate =
      dateOnly(tracked?.authorization_doc_date) ||
      todayInDominicanRepublic();

    const currency = getCurrencyID(header);

    const allItems = returnLinesToItems(
      lines,
      docDate,
      header,
      currency
    );

    const positive = allItems.filter(
      item => item.Quantity > 0
    );

    if (!tracked && !positive.length) {
      throw new ReturnSyncError(
        "No hay cantidades devueltas mayores que cero."
      );
    }

    const reference =
      `WMS-RETURN:${tipo}:${guid}`;

    const payload = {
      DocDate: docDate,
      Reference: reference,

      RelationshipID:
        header.erp_cliente_id,

      LocationID:
        header.erp_ubicacion_id,

      ...(tipo === "FACTURA"
        ? { InvoiceID: guid }
        : {}),

      CurrencyID: currency,
      Items: positive
    };

    if (header.erp_raw_data?.SubsidiaryID) {
      payload.SubsidiaryID =
        header.erp_raw_data.SubsidiaryID;
    }

    const hash = createHash("sha256")
      .update(JSON.stringify(payload))
      .digest("hex");

    if (tracked?.payload_hash === hash) {
      return {
        action: "UNCHANGED",
        authorization_erp_id:
          tracked.authorization_erp_id
      };
    }

    if (!tracked) {
      await client.query(
        `
          INSERT INTO erp_return_authorizations (
            document_type,
            erp_document_id,
            authorization_doc_date,
            sync_status
          )
          VALUES ($1, $2::uuid, $3::date, 'CREATING')
        `,
        [tipo, guid, docDate]
      );

      try {
        const created = await admRequest(
          "POST",
          "",
          payload
        );

        const id = findGuid(created?.data);

        if (!id) {
          throw new ReturnSyncError(
            "Adm Cloud respondió sin GUID de la autorización.",
            502
          );
        }

        await client.query(
          `
            UPDATE erp_return_authorizations
            SET
              authorization_erp_id = $3::uuid,
              payload_hash = $4,
              sync_status = 'SYNCED',
              last_error = NULL,
              updated_at = now()
            WHERE document_type = $1
              AND erp_document_id = $2::uuid
          `,
          [tipo, guid, id, hash]
        );

        console.log(
          "↩️ Autorización creada:",
          {
            tipo,
            guid,
            authorization_erp_id: id,
            lines: positive.length
          }
        );

        return {
          action: "CREATED",
          authorization_erp_id: id
        };
      } catch (error) {
        await markUncertain(
          client,
          tipo,
          guid,
          error
        );

        throw error;
      }
    }

    if (!tracked.authorization_erp_id) {
      throw new ReturnSyncError(
        "Falta el GUID de la autorización.",
        409
      );
    }

    const remote = await admRequest(
      "GET",
      tracked.authorization_erp_id
    );

    const { document, items } =
      existingItemsWithIds(
        allItems,
        remote
      );

    const update = {
      ...payload,
      ID: tracked.authorization_erp_id,
      Items: items,
      ...(document.DocID
        ? { DocID: document.DocID }
        : {})
    };

    try {
      await admRequest(
        "PUT",
        "",
        update
      );

      await client.query(
        `
          UPDATE erp_return_authorizations
          SET
            payload_hash = $3,
            sync_status = 'SYNCED',
            last_error = NULL,
            updated_at = now()
          WHERE document_type = $1
            AND erp_document_id = $2::uuid
        `,
        [tipo, guid, hash]
      );

      console.log(
        "↩️ Autorización actualizada:",
        {
          tipo,
          guid,
          authorization_erp_id:
            tracked.authorization_erp_id,
          lines: items.length
        }
      );

      return {
        action: "UPDATED",
        authorization_erp_id:
          tracked.authorization_erp_id
      };
    } catch (error) {
      await markUncertain(
        client,
        tipo,
        guid,
        error
      );

      throw error;
    }
  } catch (error) {
    console.error(
      "Error sincronizando autorización:",
      {
        tipo,
        guid,
        message: error.message
      }
    );

    throw error;
  } finally {
    if (client) {
      if (locked) {
        try {
          await client.query(
            `
              SELECT pg_advisory_unlock(
                hashtext('erp_inspection_lines'),
                hashtext($1::text)
              )
            `,
            [`${tipo}:${guid}`]
          );
        } catch (error) {
          console.error(
            "Error liberando el bloqueo:",
            error
          );

          client.release(error);
          client = null;
        }
      }

      client?.release();
    }
  }
}







const UUID_PATTERN =
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export class ReturnAuthorizationDetailsError extends Error {
  constructor(message, status = 500) {
    super(message);
    this.name = "ReturnAuthorizationDetailsError";
    this.status = status;
  }
}

export async function getAdmCloudReturnAuthorizationDetails(
  tipoInput,
  guidInput
) {
  const tipo = String(tipoInput ?? "").trim().toUpperCase();
  const guid = String(guidInput ?? "").trim().toLowerCase();

  if (
    !["CONDUCE", "FACTURA"].includes(tipo) ||
    !UUID_PATTERN.test(guid)
  ) {
    throw new ReturnAuthorizationDetailsError(
      "Tipo o GUID del documento inválido.",
      400
    );
  }

  console.log("🔎 Buscando autorización de devolución:", {
    tipo,
    guid
  });

  const result = await db.query(
    `
      SELECT
        document_type,
        erp_document_id,
        authorization_erp_id,
        sync_status
      FROM erp_return_authorizations
      WHERE document_type = $1
        AND erp_document_id = $2::uuid
    `,
    [tipo, guid]
  );

  if (result.rowCount !== 1) {
    throw new ReturnAuthorizationDetailsError(
      "No existe una autorización de devolución para este documento.",
      404
    );
  }

  const record = result.rows[0];

  const authorizationId = String(
    record.authorization_erp_id ?? ""
  ).toLowerCase();

  if (!UUID_PATTERN.test(authorizationId)) {
    throw new ReturnAuthorizationDetailsError(
      "La solicitud todavía no tiene un GUID de Adm Cloud. Revisa sync_status.",
      409
    );
  }

  console.log("📄 Registro local:", {
    document_type: record.document_type,
    erp_document_id: record.erp_document_id,
    authorization_erp_id: authorizationId,
    sync_status: record.sync_status
  });

  let response;

  try {
    // admcloudClient ya contiene /api en su baseURL
    // y aplica la autenticación de Adm Cloud.
    response = await admcloudClient.get(
      `/CustomerReturnAuthorizations/${encodeURIComponent(
        authorizationId
      )}`
    );
  } catch (error) {
    const message = String(
      error.response?.data?.message ??
      error.message ??
      "Error desconocido"
    ).slice(0, 300);

    console.error("❌ Falló la consulta a Adm Cloud:", {
      authorizationId,
      upstreamStatus: error.response?.status ?? null,
      message
    });

    throw new ReturnAuthorizationDetailsError(
      `No se pudo consultar la solicitud en Adm Cloud: ${message}`,
      502
    );
  }

  const payload = response.data;

  if (payload?.success === false) {
    throw new ReturnAuthorizationDetailsError(
      `Adm Cloud rechazó la consulta: ${String(
        payload.message ?? "Sin detalles"
      ).slice(0, 300)}`,
      502
    );
  }

  // Admite una respuesta directa o dentro de { data }.
  const authorization = payload?.data ?? payload;

  if (
    !authorization ||
    typeof authorization !== "object" ||
    Array.isArray(authorization)
  ) {
    throw new ReturnAuthorizationDetailsError(
      "Adm Cloud no devolvió los detalles de la solicitud.",
      502
    );
  }

  console.log("✅ Solicitud consultada:", {
    authorizationId,
    docId: authorization.DocID ?? null,
    lines: Array.isArray(authorization.Items)
      ? authorization.Items.length
      : null
  });

  return {
    document_type: record.document_type,
    erp_document_id: record.erp_document_id,
    authorization_erp_id: authorizationId,
    sync_status: record.sync_status,
    authorization
  };
}




export async function getReturnAuthorizationDetailsController(
  req,
  res
) {
  try {
    const data =
      await getAdmCloudReturnAuthorizationDetails(
        req.params.tipo,
        req.params.guid
      );

    return res.status(200).json({
      success: true,
      data
    });
  } catch (error) {
    console.error(
      "❌ Error consultando devolución:",
      error
    );

    if (error instanceof ReturnAuthorizationDetailsError) {
      return res.status(error.status).json({
        success: false,
        message: error.message
      });
    }

    return res.status(500).json({
      success: false,
      message:
        "No se pudieron consultar los detalles de la devolución."
    });
  }
}