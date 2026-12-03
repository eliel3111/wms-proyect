// integrations/admcloud/validateTransferStock.js

import admcloudClient from "./admcloudClient.js";

const QUANTITY_FIELDS = [
  "AvailableQuantity",
  "QuantityAvailable",
  "QtyAvailable",
  "availableQuantity",
  "quantityAvailable",
  "qtyAvailable",
  "Stock",
  "stock",
  "Quantity",
  "quantity"
];

const FUCHSIA_BG = "\x1b[48;2;255;0;170m\x1b[30m";
const RESET_COLOR = "\x1b[0m";

function logAdmCloudStock({
  itemId,
  locationId,
  qtyRequested,
  qtyAvailable,
  result
}) {
  const print = (text) => {
    console.log(`${FUCHSIA_BG}  ${text}  ${RESET_COLOR}`);
  };

  console.log("");
  print("📦 ADM CLOUD | VALIDACIÓN DE EXISTENCIAS");
  print(`ItemID del producto: ${itemId}`);
  print(`LocationID del almacén: ${locationId}`);
  print(
    `Cantidad en Adm Cloud: ${
      qtyAvailable === null ? "NO DETERMINADA" : qtyAvailable
    }`
  );
  print(`Cantidad solicitada: ${qtyRequested}`);
  print(`Resultado: ${result}`);
  console.log("");
}

function getRows(body) {
  if (Array.isArray(body)) return body;

  for (const key of [
    "Data",
    "data",
    "Items",
    "items",
    "Results",
    "results"
  ]) {
    if (Array.isArray(body?.[key])) {
      return body[key];
    }
  }

  return null;
}

function getQuantity(row) {
  for (const field of QUANTITY_FIELDS) {
    if (row?.[field] !== undefined && row?.[field] !== null) {
      const value = Number(row[field]);

      return Number.isFinite(value) ? value : null;
    }
  }

  return null;
}

/**
 * Comprueba si Adm Cloud reporta suficiente stock
 * del producto en el almacén de origen.
 *
 * @param {string} itemId GUID del producto en Adm Cloud.
 * @param {string} locationId GUID del almacén en Adm Cloud.
 * @param {number} qty Cantidad que se desea trasladar.
 */
export async function validateTransferStock(itemId, locationId, qty) {
  const qtyRequested = Number(qty);

  if (
    !itemId ||
    !locationId ||
    !Number.isFinite(qtyRequested) ||
    qtyRequested <= 0
  ) {
    return {
      approved: false,
      code: "INVALID_STOCK_CHECK",
      message:
        "Debe indicar un ItemID, un LocationID y una cantidad mayor que cero.",
      qtyRequested,
      qtyAvailable: null
    };
  }

  try {
    logAdmCloudStock({
      itemId,
      locationId,
      qtyRequested,
      qtyAvailable: null,
      result: "CONSULTANDO ADM CLOUD"
    });

    const response = await admcloudClient.get("/Stock/Summary", {
      params: {
        skip: 0,
        ItemID: itemId,
        LocationID: locationId
      }
    });

    const rows = getRows(response.data);

    if (rows === null) {
      console.error(
        "Respuesta inesperada de Stock/Summary:",
        response.data
      );

      logAdmCloudStock({
        itemId,
        locationId,
        qtyRequested,
        qtyAvailable: null,
        result: "RESPUESTA NO RECONOCIDA"
      });

      return {
        approved: false,
        code: "ERP_STOCK_RESPONSE_INVALID",
        message:
          "No se pudo interpretar la respuesta de existencias de Adm Cloud.",
        qtyRequested,
        qtyAvailable: null
      };
    }

    if (rows.length === 0) {
      logAdmCloudStock({
        itemId,
        locationId,
        qtyRequested,
        qtyAvailable: 0,
        result: "SIN EXISTENCIAS"
      });

      return {
        approved: false,
        code: "ERP_NO_STOCK",
        message:
          "El producto no tiene existencias registradas en ese almacén de Adm Cloud.",
        qtyRequested,
        qtyAvailable: 0
      };
    }

    const matchingRows = rows.filter((row) => {
      // La respuesta que mostraste usa ID para identificar
      // el producto, no ItemID.
      const rowItemId =
        row.ItemID ??
        row.itemID ??
        row.itemId ??
        row.ID;

      // Tu respuesta no incluye LocationID.
      // En ese caso, se utiliza el filtro enviado a la API.
      const rowLocationId =
        row.LocationID ??
        row.locationID ??
        row.locationId;

      const sameItem =
        !rowItemId ||
        String(rowItemId).toLowerCase() ===
          String(itemId).toLowerCase();

      const sameLocation =
        !rowLocationId ||
        String(rowLocationId).toLowerCase() ===
          String(locationId).toLowerCase();

      return sameItem && sameLocation;
    });

    if (matchingRows.length === 0) {
      logAdmCloudStock({
        itemId,
        locationId,
        qtyRequested,
        qtyAvailable: 0,
        result: "PRODUCTO O ALMACÉN NO ENCONTRADO"
      });

      return {
        approved: false,
        code: "ERP_NO_STOCK",
        message:
          "Adm Cloud no encontró existencias de ese producto en el almacén indicado.",
        qtyRequested,
        qtyAvailable: 0
      };
    }

    if (matchingRows.length !== 1) {
      console.error(
        "Varias filas en Stock/Summary:",
        matchingRows
      );

      logAdmCloudStock({
        itemId,
        locationId,
        qtyRequested,
        qtyAvailable: null,
        result: "VARIAS FILAS; CANTIDAD NO DETERMINADA"
      });

      return {
        approved: false,
        code: "ERP_STOCK_RESPONSE_AMBIGUOUS",
        message:
          "Adm Cloud devolvió varias filas para el mismo producto y almacén; no se pudo validar el traslado.",
        qtyRequested,
        qtyAvailable: null
      };
    }

    const qtyAvailable = getQuantity(matchingRows[0]);

    if (qtyAvailable === null) {
      console.error(
        "No se encontró un campo de cantidad en Stock/Summary:",
        matchingRows[0]
      );

      logAdmCloudStock({
        itemId,
        locationId,
        qtyRequested,
        qtyAvailable: null,
        result: "CAMPO DE CANTIDAD NO ENCONTRADO"
      });

      return {
        approved: false,
        code: "ERP_STOCK_QUANTITY_MISSING",
        message:
          "Adm Cloud respondió, pero no se pudo identificar la cantidad de stock.",
        qtyRequested,
        qtyAvailable: null
      };
    }

    if (qtyAvailable < qtyRequested) {
      logAdmCloudStock({
        itemId,
        locationId,
        qtyRequested,
        qtyAvailable,
        result: "RECHAZADO: EXISTENCIA INSUFICIENTE"
      });

      return {
        approved: false,
        code: "ERP_INSUFFICIENT_STOCK",
        message:
          `Existencia insuficiente en Adm Cloud. ` +
          `Stock: ${qtyAvailable}; solicitado: ${qtyRequested}.`,
        qtyRequested,
        qtyAvailable
      };
    }

    logAdmCloudStock({
      itemId,
      locationId,
      qtyRequested,
      qtyAvailable,
      result: "APROBADO"
    });

    return {
      approved: true,
      code: "ERP_STOCK_APPROVED",
      message:
        "Adm Cloud confirmó stock suficiente para el traslado.",
      qtyRequested,
      qtyAvailable
    };
  } catch (error) {
    console.error(
      "Error consultando Stock/Summary:",
      error?.response?.data ?? error
    );

    logAdmCloudStock({
      itemId,
      locationId,
      qtyRequested,
      qtyAvailable: null,
      result: "ERROR AL CONSULTAR ADM CLOUD"
    });

    return {
      approved: false,
      code: "ERP_STOCK_UNAVAILABLE",
      message:
        "No se pudo consultar la existencia en Adm Cloud. Intente nuevamente.",
      qtyRequested,
      qtyAvailable: null
    };
  }
}