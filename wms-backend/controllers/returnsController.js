//wms-backend/controllers/returnsController.js
import db from "../db.js";
import { getAdmCloudDispatchService } from "../integrations/admcloud/admcloud.conduce.js";
import { getAdmCloudCreditInvoiceById } from "../integrations/admcloud/admcloud_inspeccion.js";
import {
  syncAdmCloudReturnAuthorization
} from "../integrations/admcloud/admcloudReturnAuthorizationService.js";



const UUID_PATTERN =
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

const ZERO_UUID =
    "00000000-0000-0000-0000-000000000000";

const BATCH_SIZE = 100;

const ALL_TABLE_COLUMNS = [
    "id",
    "document_type",
    "erp_document_id",
    "erp_line_id",
    "erp_trans_id",
    "erp_row_order",
    "erp_item_id",
    "erp_item_sku",
    "erp_item_name",
    "completed_quantity",
    "inspected_quantity",
    "returned_quantity",
    "erp_uom_id",
    "erp_uom_name",
    "erp_uom_factor",
    "erp_source_transaction_id",
    "erp_source_row_id",
    "erp_source_transaction_type",
    "erp_source_transaction_type_name",
    "erp_source_transaction_doc_date",
    "erp_source_transaction_reference",
    "inspection_status",
    "inspection_notes",
    "inspected_by",
    "inspected_at",
    "created_at",
    "updated_at",
    "erp_quantity",
    "erp_cost",
    "erp_price",
    "erp_discount_percent",
    "erp_row_type",
    "erp_estimated_delivery_date",
    "erp_exchange_rate",
    "erp_warranty_days",
    "erp_warranty_units",
    "erp_tax_schedule_id",
    "erp_tax_percent",
    "erp_location_id",
    "erp_lot_id",
    "erp_bin_id",
    "erp_parent_item_id",
    "erp_attribute_option_1_id",
    "erp_attribute_option_2_id"
];

const ERP_SYNC_COLUMNS = [
    "document_type",
    "erp_document_id",
    "erp_line_id",
    "erp_trans_id",
    "erp_row_order",
    "erp_item_id",
    "erp_item_sku",
    "erp_item_name",
    "completed_quantity",
    "erp_quantity",
    "erp_uom_id",
    "erp_uom_name",
    "erp_uom_factor",
    "erp_source_transaction_id",
    "erp_source_row_id",
    "erp_source_transaction_type",
    "erp_source_transaction_type_name",
    "erp_source_transaction_doc_date",
    "erp_source_transaction_reference",
    "erp_cost",
    "erp_price",
    "erp_discount_percent",
    "erp_row_type",
    "erp_estimated_delivery_date",
    "erp_exchange_rate",
    "erp_warranty_days",
    "erp_warranty_units",
    "erp_tax_schedule_id",
    "erp_tax_percent",
    "erp_location_id",
    "erp_lot_id",
    "erp_bin_id",
    "erp_parent_item_id",
    "erp_attribute_option_1_id",
    "erp_attribute_option_2_id"
];

const WMS_PRESERVED_COLUMNS = [
    "inspected_quantity",
    "returned_quantity",
    "inspection_status",
    "inspection_notes",
    "inspected_by",
    "inspected_at"
];

const SYSTEM_COLUMNS = [
    "id",
    "created_at",
    "updated_at"
];

const LINE_COLUMNS_SQL =
    ALL_TABLE_COLUMNS.join(",\n                        ");

function normalizeDocumentType(value) {
    const normalized = String(value ?? "")
        .trim()
        .toUpperCase();

    return ["CONDUCE", "FACTURA"].includes(normalized)
        ? normalized
        : null;
}

function unwrapDocument(result) {
    return result?.data?.data ?? result?.data ?? result ?? {};
}

function getValue(object, ...keys) {
    for (const key of keys) {
        if (
            object &&
            Object.prototype.hasOwnProperty.call(object, key) &&
            object[key] !== undefined
        ) {
            return object[key];
        }
    }

    return undefined;
}

function normalizeText(value) {
    if (value === null || value === undefined) {
        return null;
    }

    const text = String(value).trim();

    return text === ""
        ? null
        : text;
}

function normalizeUuid(
    value,
    fieldName
) {
    if (
        value === null ||
        value === undefined
    ) {
        return null;
    }

    const text =
        String(value).trim();

    if (
        text === "" ||
        text.toLowerCase() === ZERO_UUID
    ) {
        return null;
    }

    if (!UUID_PATTERN.test(text)) {
        throw new Error(
            `${fieldName} contiene un UUID inválido: ${text}`
        );
    }

    return text.toLowerCase();
}

function normalizeRequiredUuid(
    value,
    fieldName
) {
    const uuid =
        normalizeUuid(
            value,
            fieldName
        );

    if (!uuid) {
        throw new Error(
            `${fieldName} es requerido en la línea recibida desde Adm Cloud.`
        );
    }

    return uuid;
}

function normalizeNumber(
    value,
    fallback = 0
) {
    if (
        value === null ||
        value === undefined ||
        value === ""
    ) {
        return fallback;
    }

    const number =
        Number(value);

    return Number.isFinite(number)
        ? number
        : fallback;
}

function normalizeNullableNumber(value) {
    if (
        value === null ||
        value === undefined ||
        value === ""
    ) {
        return null;
    }

    const number =
        Number(value);

    return Number.isFinite(number)
        ? number
        : null;
}

function normalizeInteger(
    value,
    fallback = null
) {
    if (
        value === null ||
        value === undefined ||
        value === ""
    ) {
        return fallback;
    }

    const number =
        Number(value);

    if (!Number.isFinite(number)) {
        return fallback;
    }

    return Math.trunc(number);
}

function normalizeDate(value) {
    if (
        value === null ||
        value === undefined
    ) {
        return null;
    }

    const text =
        String(value).trim();

    if (
        text === "" ||
        text.startsWith("0001-01-01")
    ) {
        return null;
    }

    const match =
        text.match(
            /^\d{4}-\d{2}-\d{2}/
        );

    return match
        ? match[0]
        : null;
}

function normalizeComparisonValue(value) {
    if (
        value === null ||
        value === undefined ||
        value === ""
    ) {
        return null;
    }

    if (value instanceof Date) {
        return value
            .toISOString()
            .slice(
                0,
                10
            );
    }

    if (typeof value === "number") {
        return Number(value);
    }

    const text =
        String(value).trim();

    if (/^-?\d+(?:\.\d+)?$/.test(text)) {
        return Number(text);
    }

    if (UUID_PATTERN.test(text)) {
        return text.toLowerCase();
    }

    const dateMatch =
        text.match(
            /^\d{4}-\d{2}-\d{2}/
        );

    if (
        dateMatch &&
        (
            text.includes("T") ||
            /^\d{4}-\d{2}-\d{2}$/.test(text)
        )
    ) {
        return dateMatch[0];
    }

    return text;
}

function valuesAreEqual(
    a,
    b
) {
    return (
        normalizeComparisonValue(a) ===
        normalizeComparisonValue(b)
    );
}

function mapReturnSyncLine(
    item,
    documentType,
    documentGuid
) {
    const erpLineId =
        normalizeRequiredUuid(
            getValue(
                item,
                "ID",
                "Id",
                "id"
            ),
            "Items[].ID"
        );

    const erpItemId =
        normalizeRequiredUuid(
            getValue(
                item,
                "ItemID",
                "ItemId",
                "itemID",
                "itemId"
            ),
            "Items[].ItemID"
        );

    return {
        document_type:
            documentType,

        erp_document_id:
            documentGuid.toLowerCase(),

        erp_line_id:
            erpLineId,

        erp_trans_id:
            normalizeUuid(
                getValue(
                    item,
                    "TransID",
                    "TransId",
                    "transID",
                    "transId"
                ),
                "Items[].TransID"
            ),

        erp_row_order:
            normalizeInteger(
                getValue(
                    item,
                    "RowOrder",
                    "rowOrder"
                )
            ),

        erp_item_id:
            erpItemId,

        erp_item_sku:
            normalizeText(
                getValue(
                    item,
                    "ItemSKU",
                    "ItemSku",
                    "itemSKU",
                    "itemSku"
                )
            ),

        erp_item_name:
            normalizeText(
                getValue(
                    item,
                    "Name",
                    "name"
                )
            ),

        completed_quantity:
            normalizeNumber(
                getValue(
                    item,
                    "CompletedQuantity",
                    "completedQuantity"
                ),
                0
            ),

        erp_quantity:
            normalizeNumber(
                getValue(
                    item,
                    "Quantity",
                    "quantity"
                ),
                0
            ),

        erp_uom_id:
            normalizeUuid(
                getValue(
                    item,
                    "UOMID",
                    "UomID",
                    "uomID",
                    "uomId"
                ),
                "Items[].UOMID"
            ),

        erp_uom_name:
            normalizeText(
                getValue(
                    item,
                    "UOMName",
                    "UomName",
                    "uomName"
                )
            ),

        erp_uom_factor:
            normalizeNullableNumber(
                getValue(
                    item,
                    "UOMFactor",
                    "UomFactor",
                    "uomFactor"
                )
            ),

        erp_source_transaction_id:
            normalizeUuid(
                getValue(
                    item,
                    "SourceTransactionID",
                    "SourceTransactionId",
                    "sourceTransactionID",
                    "sourceTransactionId"
                ),
                "Items[].SourceTransactionID"
            ),

        erp_source_row_id:
            normalizeUuid(
                getValue(
                    item,
                    "SourceRowID",
                    "SourceRowId",
                    "sourceRowID",
                    "sourceRowId"
                ),
                "Items[].SourceRowID"
            ),

        erp_source_transaction_type:
            normalizeText(
                getValue(
                    item,
                    "SourceTransactionType",
                    "sourceTransactionType"
                )
            ),

        erp_source_transaction_type_name:
            normalizeText(
                getValue(
                    item,
                    "SourceTransactionTypeName",
                    "sourceTransactionTypeName"
                )
            ),

        erp_source_transaction_doc_date:
            normalizeDate(
                getValue(
                    item,
                    "SourceTransactionDocDate",
                    "sourceTransactionDocDate"
                )
            ),

        erp_source_transaction_reference:
            normalizeText(
                getValue(
                    item,
                    "SourceTransactionReference",
                    "sourceTransactionReference"
                )
            ),

        erp_cost:
            normalizeNullableNumber(
                getValue(
                    item,
                    "Cost",
                    "cost"
                )
            ),

        erp_price:
            normalizeNullableNumber(
                getValue(
                    item,
                    "Price",
                    "price"
                )
            ),

        erp_discount_percent:
            normalizeNumber(
                getValue(
                    item,
                    "DiscountPercent",
                    "discountPercent"
                ),
                0
            ),

        erp_row_type:
            normalizeInteger(
                getValue(
                    item,
                    "RowType",
                    "rowType"
                ),
                0
            ),

        erp_estimated_delivery_date:
            normalizeDate(
                getValue(
                    item,
                    "EstimatedDeliveryDate",
                    "estimatedDeliveryDate"
                )
            ),

        erp_exchange_rate:
            normalizeNumber(
                getValue(
                    item,
                    "ExchangeRate",
                    "exchangeRate"
                ),
                0
            ),

        erp_warranty_days:
            normalizeInteger(
                getValue(
                    item,
                    "WarrantyDays",
                    "warrantyDays"
                ),
                0
            ),

        erp_warranty_units:
            normalizeInteger(
                getValue(
                    item,
                    "WarrantyUnits",
                    "warrantyUnits"
                ),
                0
            ),

        erp_tax_schedule_id:
            normalizeUuid(
                getValue(
                    item,
                    "TaxScheduleID",
                    "TaxScheduleId",
                    "taxScheduleID",
                    "taxScheduleId"
                ),
                "Items[].TaxScheduleID"
            ),

        erp_tax_percent:
            normalizeNumber(
                getValue(
                    item,
                    "TaxPercent",
                    "taxPercent"
                ),
                0
            ),

        erp_location_id:
            normalizeUuid(
                getValue(
                    item,
                    "LocationID",
                    "LocationId",
                    "locationID",
                    "locationId"
                ),
                "Items[].LocationID"
            ),

        erp_lot_id:
            normalizeUuid(
                getValue(
                    item,
                    "LotID",
                    "LotId",
                    "lotID",
                    "lotId"
                ),
                "Items[].LotID"
            ),

        erp_bin_id:
            normalizeUuid(
                getValue(
                    item,
                    "BinID",
                    "BinId",
                    "binID",
                    "binId"
                ),
                "Items[].BinID"
            ),

        erp_parent_item_id:
            normalizeUuid(
                getValue(
                    item,
                    "ParentItemID",
                    "ParentItemId",
                    "parentItemID",
                    "parentItemId"
                ),
                "Items[].ParentItemID"
            ),

        erp_attribute_option_1_id:
            normalizeUuid(
                getValue(
                    item,
                    "AttributeOption1ID",
                    "AttributeOption1Id",
                    "attributeOption1ID",
                    "attributeOption1Id"
                ),
                "Items[].AttributeOption1ID"
            ),

        erp_attribute_option_2_id:
            normalizeUuid(
                getValue(
                    item,
                    "AttributeOption2ID",
                    "AttributeOption2Id",
                    "attributeOption2ID",
                    "attributeOption2Id"
                ),
                "Items[].AttributeOption2ID"
            )
    };
}

function mapLineForFrontend(row) {
    return {
        ...row,

        id:
            String(row.id),

        sku:
            row.erp_item_sku,

        description:
            row.erp_item_name,

        quantity:
            Number(
                row.erp_quantity ??
                0
            ),

        completed_quantity:
            Number(
                row.completed_quantity ??
                0
            ),

        inspected_quantity:
            Number(
                row.inspected_quantity ??
                0
            ),

        returned_quantity:
            Number(
                row.returned_quantity ??
                0
            ),

        erp_uom_factor:
            row.erp_uom_factor === null
                ? null
                : Number(
                    row.erp_uom_factor
                ),

        erp_cost:
            row.erp_cost === null
                ? null
                : Number(
                    row.erp_cost
                ),

        erp_price:
            row.erp_price === null
                ? null
                : Number(
                    row.erp_price
                ),

        erp_discount_percent:
            row.erp_discount_percent === null
                ? null
                : Number(
                    row.erp_discount_percent
                ),

        erp_exchange_rate:
            row.erp_exchange_rate === null
                ? null
                : Number(
                    row.erp_exchange_rate
                ),

        erp_tax_percent:
            row.erp_tax_percent === null
                ? null
                : Number(
                    row.erp_tax_percent
                )
    };
}

function logRawAdmItems(rawItems) {
    console.log("");
    console.log(
        "🌐 ========================================================"
    );
    console.log(
        "🌐 DATOS RAW RECIBIDOS DESDE ADM CLOUD"
    );
    console.log(
        "🌐 TOTAL ITEMS:",
        rawItems.length
    );
    console.log(
        "🌐 ========================================================"
    );

    rawItems.forEach(
        (
            item,
            index
        ) => {

            console.log("");

            console.log(
                `🌐 ITEM RAW #${index + 1}`
            );

            console.log({
                ID:
                    item?.ID,

                TransID:
                    item?.TransID,

                RowOrder:
                    item?.RowOrder,

                ItemID:
                    item?.ItemID,

                ItemSKU:
                    item?.ItemSKU,

                Name:
                    item?.Name,

                Quantity:
                    item?.Quantity,

                CompletedQuantity:
                    item?.CompletedQuantity,

                UOMID:
                    item?.UOMID,

                UOMName:
                    item?.UOMName,

                UOMFactor:
                    item?.UOMFactor,

                SourceTransactionID:
                    item?.SourceTransactionID,

                SourceRowID:
                    item?.SourceRowID,

                SourceTransactionType:
                    item?.SourceTransactionType,

                SourceTransactionTypeName:
                    item?.SourceTransactionTypeName,

                SourceTransactionDocDate:
                    item?.SourceTransactionDocDate,

                SourceTransactionReference:
                    item?.SourceTransactionReference,

                Cost:
                    item?.Cost,

                Price:
                    item?.Price,

                DiscountPercent:
                    item?.DiscountPercent,

                RowType:
                    item?.RowType,

                EstimatedDeliveryDate:
                    item?.EstimatedDeliveryDate,

                ExchangeRate:
                    item?.ExchangeRate,

                WarrantyDays:
                    item?.WarrantyDays,

                WarrantyUnits:
                    item?.WarrantyUnits,

                TaxScheduleID:
                    item?.TaxScheduleID,

                TaxPercent:
                    item?.TaxPercent,

                LocationID:
                    item?.LocationID,

                LotID:
                    item?.LotID,

                BinID:
                    item?.BinID,

                ParentItemID:
                    item?.ParentItemID,

                AttributeOption1ID:
                    item?.AttributeOption1ID,

                AttributeOption2ID:
                    item?.AttributeOption2ID
            });
        }
    );
}

function logMappedLines(mapped) {
    console.log("");

    console.log(
        "🧩 ========================================================"
    );

    console.log(
        "🧩 DATOS MAPEADOS QUE SERÁN ENVIADOS A POSTGRESQL"
    );

    console.log(
        "🧩 TOTAL LÍNEAS:",
        mapped.length
    );

    console.log(
        "🧩 ========================================================"
    );

    mapped.forEach(
        (
            line,
            index
        ) => {

            console.log("");

            console.log(
                `🧩 LÍNEA MAPEADA #${index + 1}`
            );

            console.table(
                ERP_SYNC_COLUMNS.map(
                    column => ({
                        columna:
                            column,

                        valor:
                            line[column]
                    })
                )
            );
        }
    );
}

function logReturnSyncVerification({
    mapped,
    dbRows,
    documentType,
    documentGuid
}) {
    console.log("");

    console.log(
        "🔍 ========================================================"
    );

    console.log(
        "🔍 VERIFICACIÓN COMPLETA DE SINCRONIZACIÓN"
    );

    console.log(
        "🔍 TABLA: erp_inspection_lines"
    );

    console.log(
        "🔍 DOCUMENTO:",
        `${documentType}:${documentGuid}`
    );

    console.log(
        "🔍 COLUMNAS TOTALES DE LA TABLA:",
        ALL_TABLE_COLUMNS.length
    );

    console.log(
        "🔄 COLUMNAS ERP SINCRONIZADAS:",
        ERP_SYNC_COLUMNS.length
    );

    console.log(
        "🛡️ COLUMNAS WMS PRESERVADAS:",
        WMS_PRESERVED_COLUMNS.length
    );

    console.log(
        "⚙️ COLUMNAS DEL SISTEMA:",
        SYSTEM_COLUMNS.length
    );

    console.log(
        "🔍 ========================================================"
    );

    let totalCompared =
        0;

    let totalOk =
        0;

    let totalDifferent =
        0;

    let rowsWithoutMapping =
        0;

    const mappedByLineId =
        new Map(
            mapped.map(
                line => [
                    String(
                        line.erp_line_id
                    ).toLowerCase(),

                    line
                ]
            )
        );

    for (
        const row of dbRows
    ) {
        const lineId =
            String(
                row.erp_line_id ??
                ""
            ).toLowerCase();

        const source =
            mappedByLineId.get(
                lineId
            );

        console.log("");

        console.log(
            "📦 --------------------------------------------------------"
        );

        console.log(
            "📦 VERIFICANDO LÍNEA"
        );

        console.log(
            "📦 DB ID:",
            row.id
        );

        console.log(
            "📦 ERP LINE ID:",
            row.erp_line_id
        );

        console.log(
            "📦 SKU:",
            row.erp_item_sku
        );

        console.log(
            "📦 PRODUCTO:",
            row.erp_item_name
        );

        console.log(
            "📦 --------------------------------------------------------"
        );

        if (!source) {
            rowsWithoutMapping++;

            console.warn(
                "⚠️ No se encontró el mapeo ADM para esta fila."
            );

            continue;
        }

        const verificationRows =
            [];

        const differences =
            [];

        for (
            const column of ALL_TABLE_COLUMNS
        ) {
            if (
                ERP_SYNC_COLUMNS.includes(
                    column
                )
            ) {
                const expected =
                    source[column];

                const actual =
                    row[column];

                const equal =
                    valuesAreEqual(
                        expected,
                        actual
                    );

                totalCompared++;

                if (equal) {
                    totalOk++;
                } else {
                    totalDifferent++;
                }

                const result = {
                    columna:
                        column,

                    origen:
                        "ADM -> DB",

                    adm_mapeado:
                        expected,

                    postgres:
                        actual,

                    estado:
                        equal
                            ? "✅ OK"
                            : "❌ DIFERENTE"
                };

                verificationRows.push(
                    result
                );

                if (!equal) {
                    differences.push(
                        result
                    );
                }

                continue;
            }

            if (
                WMS_PRESERVED_COLUMNS.includes(
                    column
                )
            ) {
                verificationRows.push({
                    columna:
                        column,

                    origen:
                        "WMS PRESERVADO",

                    adm_mapeado:
                        "NO SE ACTUALIZA",

                    postgres:
                        row[column],

                    estado:
                        "🛡️ PRESERVADO"
                });

                continue;
            }

            verificationRows.push({
                columna:
                    column,

                origen:
                    "SISTEMA/DB",

                adm_mapeado:
                    "GENERADO",

                postgres:
                    row[column],

                estado:
                    "⚙️ SISTEMA"
            });
        }

        console.table(
            verificationRows
        );

        if (
            differences.length >
            0
        ) {
            console.log("");

            console.log(
                "❌ COLUMNAS CON DIFERENCIAS:"
            );

            console.table(
                differences
            );

        } else {

            console.log(
                "✅ Todas las columnas ERP de esta línea coinciden."
            );
        }
    }

    console.log("");

    console.log(
        "📊 ========================================================"
    );

    console.log(
        "📊 RESUMEN DE VERIFICACIÓN DE SINCRONIZACIÓN"
    );

    console.log(
        "📦 FILAS POSTGRESQL:",
        dbRows.length
    );

    console.log(
        "📦 FILAS ADM MAPEADAS:",
        mapped.length
    );

    console.log(
        "🔎 VALORES ERP COMPARADOS:",
        totalCompared
    );

    console.log(
        "✅ VALORES COINCIDENTES:",
        totalOk
    );

    console.log(
        "❌ VALORES DIFERENTES:",
        totalDifferent
    );

    console.log(
        "⚠️ FILAS SIN MAPEO ADM:",
        rowsWithoutMapping
    );

    if (
        totalDifferent === 0 &&
        rowsWithoutMapping === 0 &&
        dbRows.length === mapped.length
    ) {
        console.log(
            "✅ RESULTADO: TODAS LAS COLUMNAS ERP SE SINCRONIZARON CORRECTAMENTE."
        );
    } else {
        console.log(
            "⚠️ RESULTADO: REVISAR LAS DIFERENCIAS MOSTRADAS ARRIBA."
        );
    }

    console.log(
        "📊 ========================================================"
    );

    console.log("");
}

const UPSERT_LINES_SQL = `
    WITH incoming AS (

        SELECT *

        FROM jsonb_to_recordset(
            $1::jsonb
        ) AS x(

            document_type character varying,

            erp_document_id uuid,

            erp_line_id uuid,

            erp_trans_id uuid,

            erp_row_order integer,

            erp_item_id uuid,

            erp_item_sku character varying,

            erp_item_name text,

            completed_quantity numeric,

            erp_quantity numeric,

            erp_uom_id uuid,

            erp_uom_name character varying,

            erp_uom_factor numeric,

            erp_source_transaction_id uuid,

            erp_source_row_id uuid,

            erp_source_transaction_type character varying,

            erp_source_transaction_type_name character varying,

            erp_source_transaction_doc_date date,

            erp_source_transaction_reference text,

            erp_cost numeric,

            erp_price numeric,

            erp_discount_percent numeric,

            erp_row_type integer,

            erp_estimated_delivery_date date,

            erp_exchange_rate numeric,

            erp_warranty_days integer,

            erp_warranty_units integer,

            erp_tax_schedule_id uuid,

            erp_tax_percent numeric,

            erp_location_id uuid,

            erp_lot_id uuid,

            erp_bin_id uuid,

            erp_parent_item_id uuid,

            erp_attribute_option_1_id uuid,

            erp_attribute_option_2_id uuid
        )
    )


    INSERT INTO erp_inspection_lines (

        document_type,

        erp_document_id,

        erp_line_id,

        erp_trans_id,

        erp_row_order,

        erp_item_id,

        erp_item_sku,

        erp_item_name,

        completed_quantity,

        erp_quantity,

        erp_uom_id,

        erp_uom_name,

        erp_uom_factor,

        erp_source_transaction_id,

        erp_source_row_id,

        erp_source_transaction_type,

        erp_source_transaction_type_name,

        erp_source_transaction_doc_date,

        erp_source_transaction_reference,

        erp_cost,

        erp_price,

        erp_discount_percent,

        erp_row_type,

        erp_estimated_delivery_date,

        erp_exchange_rate,

        erp_warranty_days,

        erp_warranty_units,

        erp_tax_schedule_id,

        erp_tax_percent,

        erp_location_id,

        erp_lot_id,

        erp_bin_id,

        erp_parent_item_id,

        erp_attribute_option_1_id,

        erp_attribute_option_2_id,

        updated_at
    )


    SELECT

        document_type,

        erp_document_id,

        erp_line_id,

        erp_trans_id,

        erp_row_order,

        erp_item_id,

        erp_item_sku,

        erp_item_name,

        completed_quantity,

        erp_quantity,

        erp_uom_id,

        erp_uom_name,

        erp_uom_factor,

        erp_source_transaction_id,

        erp_source_row_id,

        erp_source_transaction_type,

        erp_source_transaction_type_name,

        erp_source_transaction_doc_date,

        erp_source_transaction_reference,

        erp_cost,

        erp_price,

        erp_discount_percent,

        erp_row_type,

        erp_estimated_delivery_date,

        erp_exchange_rate,

        erp_warranty_days,

        erp_warranty_units,

        erp_tax_schedule_id,

        erp_tax_percent,

        erp_location_id,

        erp_lot_id,

        erp_bin_id,

        erp_parent_item_id,

        erp_attribute_option_1_id,

        erp_attribute_option_2_id,

        NOW()

    FROM incoming


    ON CONFLICT (
        document_type,
        erp_document_id,
        erp_line_id
    )

    DO UPDATE SET

        erp_trans_id =
            EXCLUDED.erp_trans_id,

        erp_row_order =
            EXCLUDED.erp_row_order,

        erp_item_id =
            EXCLUDED.erp_item_id,

        erp_item_sku =
            EXCLUDED.erp_item_sku,

        erp_item_name =
            EXCLUDED.erp_item_name,

        completed_quantity =
            EXCLUDED.completed_quantity,

        erp_quantity =
            EXCLUDED.erp_quantity,

        erp_uom_id =
            EXCLUDED.erp_uom_id,

        erp_uom_name =
            EXCLUDED.erp_uom_name,

        erp_uom_factor =
            EXCLUDED.erp_uom_factor,

        erp_source_transaction_id =
            EXCLUDED.erp_source_transaction_id,

        erp_source_row_id =
            EXCLUDED.erp_source_row_id,

        erp_source_transaction_type =
            EXCLUDED.erp_source_transaction_type,

        erp_source_transaction_type_name =
            EXCLUDED.erp_source_transaction_type_name,

        erp_source_transaction_doc_date =
            EXCLUDED.erp_source_transaction_doc_date,

        erp_source_transaction_reference =
            EXCLUDED.erp_source_transaction_reference,

        erp_cost =
            EXCLUDED.erp_cost,

        erp_price =
            EXCLUDED.erp_price,

        erp_discount_percent =
            EXCLUDED.erp_discount_percent,

        erp_row_type =
            EXCLUDED.erp_row_type,

        erp_estimated_delivery_date =
            EXCLUDED.erp_estimated_delivery_date,

        erp_exchange_rate =
            EXCLUDED.erp_exchange_rate,

        erp_warranty_days =
            EXCLUDED.erp_warranty_days,

        erp_warranty_units =
            EXCLUDED.erp_warranty_units,

        erp_tax_schedule_id =
            EXCLUDED.erp_tax_schedule_id,

        erp_tax_percent =
            EXCLUDED.erp_tax_percent,

        erp_location_id =
            EXCLUDED.erp_location_id,

        erp_lot_id =
            EXCLUDED.erp_lot_id,

        erp_bin_id =
            EXCLUDED.erp_bin_id,

        erp_parent_item_id =
            EXCLUDED.erp_parent_item_id,

        erp_attribute_option_1_id =
            EXCLUDED.erp_attribute_option_1_id,

        erp_attribute_option_2_id =
            EXCLUDED.erp_attribute_option_2_id,

        updated_at =
            NOW()


    RETURNING id;
`;

async function recalculateReturnDocumentStatus(
    client,
    documentType,
    documentGuid
) {

    const summaryResult =
        await client.query(
            `
                SELECT

                    COUNT(*)::integer
                        AS total_lines,


                    COUNT(*) FILTER (
                        WHERE COALESCE(
                            returned_quantity,
                            0
                        ) = 0
                    )::integer
                        AS zero_lines,


                    COUNT(*) FILTER (
                        WHERE COALESCE(
                            returned_quantity,
                            0
                        ) > 0
                    )::integer
                        AS returned_lines,


                    COUNT(*) FILTER (

                        WHERE erp_quantity IS NOT NULL

                          AND COALESCE(
                              erp_quantity,
                              0
                          ) > 0

                          AND COALESCE(
                              returned_quantity,
                              0
                          ) >= erp_quantity

                    )::integer
                        AS completely_returned_lines,


                    COALESCE(
                        SUM(
                            erp_quantity
                        ),
                        0
                    )::numeric
                        AS total_document_quantity,


                    COALESCE(
                        SUM(
                            returned_quantity
                        ),
                        0
                    )::numeric
                        AS total_returned_quantity


                FROM erp_inspection_lines


                WHERE document_type =
                    $1


                  AND erp_document_id =
                    $2::uuid
            `,
            [
                documentType,
                documentGuid
            ]
        );


    const summary =
        summaryResult.rows[0];


    const totalLines =
        Number(
            summary.total_lines ??
            0
        );


    const zeroLines =
        Number(
            summary.zero_lines ??
            0
        );


    const returnedLines =
        Number(
            summary.returned_lines ??
            0
        );


    const completelyReturnedLines =
        Number(
            summary.completely_returned_lines ??
            0
        );


    const totalDocumentQuantity =
        Number(
            summary.total_document_quantity ??
            0
        );


    const totalReturnedQuantity =
        Number(
            summary.total_returned_quantity ??
            0
        );


    let returnStatus;


    if (
        totalLines === 0 ||
        zeroLines === totalLines
    ) {

        returnStatus =
            "DESPACHADO";


    } else if (
        completelyReturnedLines ===
        totalLines
    ) {

        returnStatus =
            "DEVUELTO_COMPLETAMENTE";


    } else {

        returnStatus =
            "DEVUELTO_PARCIALMENTE";

    }


    const headerTable =
        documentType ===
        "CONDUCE"

            ? "erp_dispatches"

            : "erp_invoices";


    const headerResult =
        await client.query(
            `
                UPDATE ${headerTable}


                SET

                    return_status =
                        $1,

                    updated_at =
                        NOW()


                WHERE erp_id =
                    $2::uuid


                RETURNING

                    erp_id,

                    return_status
            `,
            [
                returnStatus,
                documentGuid
            ]
        );


    if (
        headerResult.rowCount !==
        1
    ) {

        const error =
            new Error(
                `No existe el encabezado del ${documentType} ` +
                `${documentGuid} en ${headerTable}.`
            );


        error.httpStatus =
            404;


        throw error;

    }


    console.log("");

    console.log(
        "↩️ ========================================"
    );

    console.log(
        "📋 ESTADO GLOBAL DE DEVOLUCIÓN"
    );

    console.log(
        "📄 DOCUMENTO:",
        documentGuid
    );

    console.log(
        "📄 TIPO:",
        documentType
    );

    console.log(
        "📦 TOTAL LÍNEAS:",
        totalLines
    );

    console.log(
        "⚪ LÍNEAS SIN DEVOLUCIÓN:",
        zeroLines
    );

    console.log(
        "↩️ LÍNEAS CON DEVOLUCIÓN:",
        returnedLines
    );

    console.log(
        "✅ LÍNEAS COMPLETAMENTE DEVUELTAS:",
        completelyReturnedLines
    );

    console.log(
        "📦 CANTIDAD TOTAL DOCUMENTO:",
        totalDocumentQuantity
    );

    console.log(
        "↩️ CANTIDAD TOTAL DEVUELTA:",
        totalReturnedQuantity
    );

    console.log(
        "🏷️ ESTADO:",
        returnStatus
    );

    console.log(
        "↩️ ========================================"
    );


    return {

        return_status:
            returnStatus,


        total_lines:
            totalLines,


        zero_lines:
            zeroLines,


        returned_lines:
            returnedLines,


        completely_returned_lines:
            completelyReturnedLines,


        partially_returned_lines:
            totalLines -
            completelyReturnedLines -
            zeroLines,


        total_document_quantity:
            totalDocumentQuantity,


        total_returned_quantity:
            totalReturnedQuantity

    };
}

export async function syncReturnDocumentLinesController(
    req,
    res
) {

    const documentType =
        normalizeDocumentType(
            req.params.tipo
        );


    const documentGuid =
        String(
            req.params.guid ??
            ""
        )
            .trim()
            .toLowerCase();


    if (
        !documentType
    ) {

        return res
            .status(
                400
            )
            .json({

                success:
                    false,

                message:
                    "El tipo debe ser CONDUCE o FACTURA."

            });
    }


    if (
        !UUID_PATTERN.test(
            documentGuid
        )
    ) {

        return res
            .status(
                400
            )
            .json({

                success:
                    false,

                message:
                    "El GUID del documento es inválido."

            });
    }


    let client =
        null;


    let transactionStarted =
        false;


    try {

        console.log("");

        console.log(
            "🟦 ========================================================"
        );

        console.log(
            "🔄 INICIANDO SINCRONIZACIÓN PARA DEVOLUCIÓN"
        );

        console.log(
            "📄 TIPO:",
            documentType
        );

        console.log(
            "🆔 GUID:",
            documentGuid
        );

        console.log(
            "🟦 ========================================================"
        );


        let serviceResult;


        if (
            documentType ===
            "CONDUCE"
        ) {

            console.log(
                "🚚 CONSULTANDO CONDUCE EN ADM CLOUD..."
            );


            serviceResult =
                await getAdmCloudDispatchService({

                    id:
                        documentGuid

                });


        } else {


            console.log(
                "🧾 CONSULTANDO FACTURA EN ADM CLOUD..."
            );


            serviceResult =
                await getAdmCloudCreditInvoiceById(
                    documentGuid
                );

        }


        const erpDocument =
            unwrapDocument(
                serviceResult
            );


        const rawItems =
            erpDocument.Items ??
            erpDocument.items;


        if (
            !Array.isArray(
                rawItems
            )
        ) {

            throw new Error(
                "Adm Cloud no devolvió un arreglo Items válido. " +
                "Se canceló la sincronización para evitar eliminar líneas."
            );
        }


        const returnedGuid =
            erpDocument.ID ??
            erpDocument.Id ??
            erpDocument.id;


        if (
            !returnedGuid ||

            String(
                returnedGuid
            ).toLowerCase() !==
            documentGuid
        ) {

            throw new Error(
                "Adm Cloud no confirmó el GUID del documento solicitado. " +
                `GUID recibido: ${returnedGuid ?? "NINGUNO"}. ` +
                "No se modificaron las líneas."
            );
        }


        console.log(
            "📦 LÍNEAS RECIBIDAS:",
            rawItems.length
        );


        logRawAdmItems(
            rawItems
        );


        const physicalItems =
            rawItems.filter(
                item => {

                    const itemType =
                        String(
                            item?.ItemType ??
                            item?.itemType ??
                            ""
                        )
                            .trim()
                            .toUpperCase();


                    return (
                        itemType !==
                        "S"
                    );
                }
            );


        const excludedServices =
            rawItems.length -
            physicalItems.length;


        console.log("");

        console.log(
            "📦 ========================================================"
        );

        console.log(
            "📦 FILTRANDO PRODUCTOS Y SERVICIOS"
        );

        console.log(
            "📦 TOTAL ADM:",
            rawItems.length
        );

        console.log(
            "📦 PRODUCTOS A SINCRONIZAR:",
            physicalItems.length
        );

        console.log(
            "🚫 SERVICIOS IGNORADOS:",
            excludedServices
        );

        console.log(
            "📦 ========================================================"
        );


        const mapped =
            physicalItems.map(
                item =>
                    mapReturnSyncLine(
                        item,
                        documentType,
                        documentGuid
                    )
            );


        logMappedLines(
            mapped
        );


        const lineIds =
            mapped.map(
                line =>
                    line.erp_line_id
            );


        if (
            new Set(
                lineIds
            ).size !==
            lineIds.length
        ) {

            throw new Error(
                "Adm Cloud devolvió líneas duplicadas con el mismo ID."
            );
        }


        client =
            await db.connect();


        await client.query(
            "BEGIN"
        );


        transactionStarted =
            true;


        await client.query(
            `
                SELECT pg_advisory_xact_lock(

                    hashtext(
                        'erp_inspection_lines'
                    ),

                    hashtext(
                        $1::text
                    )

                )
            `,
            [
                `${documentType}:${documentGuid}`
            ]
        );


        console.log(
            "🔒 BLOQUEO DEL DOCUMENTO ADQUIRIDO"
        );


        let saved =
            0;


        for (
            let offset = 0;

            offset <
            mapped.length;

            offset +=
            BATCH_SIZE
        ) {

            const batch =
                mapped.slice(
                    offset,
                    offset +
                    BATCH_SIZE
                );


            console.log("");

            console.log(
                "💾 ========================================================"
            );

            console.log(
                "💾 EJECUTANDO UPSERT DEL LOTE:",
                `${offset + 1}-${offset + batch.length}`
            );

            console.log(
                "💾 COLUMNAS ERP:",
                ERP_SYNC_COLUMNS.length
            );

            console.log(
                "💾 ========================================================"
            );


            const result =
                await client.query(
                    UPSERT_LINES_SQL,
                    [
                        JSON.stringify(
                            batch
                        )
                    ]
                );


            if (
                result.rowCount !==
                batch.length
            ) {

                throw new Error(
                    "No se guardaron todas las líneas del lote."
                );
            }


            saved +=
                result.rowCount;


            console.log(
                "✅ LÍNEAS SINCRONIZADAS:",
                `${saved}/${mapped.length}`
            );
        }


        let deleteResult;


        if (
            lineIds.length >
            0
        ) {

            deleteResult =
                await client.query(
                    `
                        DELETE FROM erp_inspection_lines


                        WHERE document_type =
                            $1


                          AND erp_document_id =
                            $2::uuid


                          AND erp_line_id <>
                            ALL(
                                $3::uuid[]
                            )


                        RETURNING

                            id::text
                                AS id,

                            erp_line_id,

                            erp_item_sku
                    `,
                    [
                        documentType,
                        documentGuid,
                        lineIds
                    ]
                );


        } else {


            deleteResult =
                await client.query(
                    `
                        DELETE FROM erp_inspection_lines


                        WHERE document_type =
                            $1


                          AND erp_document_id =
                            $2::uuid


                        RETURNING

                            id::text
                                AS id,

                            erp_line_id,

                            erp_item_sku
                    `,
                    [
                        documentType,
                        documentGuid
                    ]
                );
        }


        const deletedLines =
            deleteResult.rowCount ??
            0;


        console.log("");

        console.log(
            "🗑️ ========================================================"
        );

        console.log(
            "🗑️ DEPURANDO LÍNEAS OBSOLETAS"
        );

        console.log(
            "🗑️ LÍNEAS ELIMINADAS:",
            deletedLines
        );


        if (
            deletedLines >
            0
        ) {

            console.table(
                deleteResult.rows
            );
        }


        console.log(
            "🗑️ ========================================================"
        );


        const linesResult =
            await client.query(
                `
                    SELECT

                        ${LINE_COLUMNS_SQL}


                    FROM erp_inspection_lines


                    WHERE document_type =
                        $1


                      AND erp_document_id =
                        $2::uuid


                    ORDER BY

                        erp_row_order
                            NULLS LAST,

                        id
                `,
                [
                    documentType,
                    documentGuid
                ]
            );


        logReturnSyncVerification({

            mapped,

            dbRows:
                linesResult.rows,

            documentType,

            documentGuid

        });


        const headerTable =
            documentType ===
            "CONDUCE"

                ? "erp_dispatches"

                : "erp_invoices";


        const headerResult =
            await client.query(
                `
                    SELECT

                        erp_numero,

                        erp_fecha,

                        erp_cliente,

                        erp_ubicacion,

                        erp_referencia,

                        inspection_status,

                        return_status


                    FROM ${headerTable}


                    WHERE erp_id =
                        $1::uuid


                    LIMIT 1
                `,
                [
                    documentGuid
                ]
            );


        const header =
            headerResult.rows[0] ??
            null;


        const document = {

            erp_id:
                documentGuid,


            tipo:
                documentType,


            numero:

                header?.erp_numero ??

                erpDocument.DocID ??

                null,


            fecha:

                header?.erp_fecha ??

                erpDocument.DocDate ??

                null,


            cliente:

                header?.erp_cliente ??

                erpDocument.RelationshipName ??

                null,


            ubicacion:

                header?.erp_ubicacion ??

                erpDocument.LocationName ??

                null,


            erp_referencia:

                header?.erp_referencia ??

                erpDocument.Reference ??

                null,


            inspeccion_status:

                header?.inspection_status ??

                "PENDIENTE",


            return_status:

                header?.return_status ??

                "DESPACHADO"

        };


        await client.query(
            "COMMIT"
        );


        transactionStarted =
            false;


        const lines =
            linesResult.rows.map(
                mapLineForFrontend
            );


        console.log("");

        console.log(
            "🟩 ========================================================"
        );

        console.log(
            "✅ SINCRONIZACIÓN DE DEVOLUCIÓN COMPLETADA"
        );

        console.log(
            "📄 DOCUMENTO:",
            document.numero
        );

        console.log(
            "📄 TIPO:",
            documentType
        );

        console.log(
            "🆔 GUID:",
            documentGuid
        );

        console.log(
            "📦 LÍNEAS ADM CLOUD:",
            rawItems.length
        );

        console.log(
            "📦 PRODUCTOS SINCRONIZADOS:",
            saved
        );

        console.log(
            "🚫 SERVICIOS IGNORADOS:",
            excludedServices
        );

        console.log(
            "🗑️ LÍNEAS ELIMINADAS:",
            deletedLines
        );

        console.log(
            "📦 LÍNEAS FINALES DB:",
            lines.length
        );

        console.log(
            "📋 COLUMNAS TABLA:",
            ALL_TABLE_COLUMNS.length
        );

        console.log(
            "🔄 COLUMNAS ERP ACTUALIZADAS:",
            ERP_SYNC_COLUMNS.length
        );

        console.log(
            "🛡️ COLUMNAS WMS PRESERVADAS:",
            WMS_PRESERVED_COLUMNS
        );

        console.log(
            "🏷️ RETURN STATUS:",
            document.return_status
        );

        console.log(
            "🟩 ========================================================"
        );


        return res
            .status(
                200
            )
            .json({

                success:
                    true,


                document,


                documentType,


                documentGuid,


                total:
                    lines.length,


                excludedServices,


                deletedLines,


                lines

            });


    } catch (
        error
    ) {


        if (
            client &&
            transactionStarted
        ) {

            try {

                await client.query(
                    "ROLLBACK"
                );


                console.log(
                    "↩️ TRANSACCIÓN REVERTIDA"
                );


            } catch (
                rollbackError
            ) {


                console.error(
                    "❌ ERROR EN ROLLBACK:",
                    rollbackError.message
                );
            }
        }


        console.log("");

        console.log(
            "🟥 ========================================================"
        );

        console.log(
            "❌ ERROR SINCRONIZANDO DEVOLUCIÓN"
        );

        console.log(
            "📄 MENSAJE:",
            error.message
        );

        console.log(
            "🗄️ PG CODE:",
            error.code ??
            null
        );

        console.log(
            "🗄️ PG DETAIL:",
            error.detail ??
            null
        );

        console.log(
            "🌐 HTTP STATUS:",
            error.status ??
            error.response?.status ??
            null
        );

        console.log(
            "🟥 ========================================================"
        );


        return res
            .status(

                error.response?.status ===
                404

                    ? 404

                    : 500

            )
            .json({

                success:
                    false,


                message:

                    error.message ??

                    "No se pudo sincronizar el documento."

            });


    } finally {


        if (
            client
        ) {

            client.release();

        }
    }
}




// Pegar en returnsController.js, donde ya se importa db.
export async function updateReturnLineQuantity(req, res) {
  const tipo = String(req.params.tipo ?? "")
    .trim()
    .toUpperCase();

  const guid = String(req.params.guid ?? "")
    .trim()
    .toLowerCase();

  const lineId = String(req.params.lineId ?? "")
    .trim();

  const scannedCode = String(
    req.body?.scanned_code ?? ""
  )
    .trim()
    .toUpperCase();

  const quantity = String(
    req.body?.returned_quantity ?? ""
  ).trim();

  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  console.log("\n↩️ ===== CONFIRMAR DEVOLUCIÓN =====");
  console.log("📥 Parámetros:", {
    tipo,
    guid,
    lineId,
    scannedCode,
    quantity
  });

  if (
    tipo !== "CONDUCE" &&
    tipo !== "FACTURA"
  ) {
    return res.status(400).json({
      success: false,
      message: "El tipo debe ser CONDUCE o FACTURA."
    });
  }

  if (
    !uuidPattern.test(guid) ||
    !/^[1-9]\d*$/.test(lineId)
  ) {
    return res.status(400).json({
      success: false,
      message: "GUID o ID de línea inválido."
    });
  }

  if (!scannedCode) {
    return res.status(400).json({
      success: false,
      message: "Debe confirmar el producto escaneado."
    });
  }

  if (
    !/^\d+(?:\.\d{1,4})?$/.test(quantity) ||
    Number(quantity) > 99999999999999
  ) {
    return res.status(400).json({
      success: false,
      message: "Cantidad inválida: use hasta 4 decimales."
    });
  }

  let client;
  let transactionStarted = false;

  try {
    client = await db.connect();

    await client.query("BEGIN");
    transactionStarted = true;

    const reject = async (status, message) => {
      await client.query("ROLLBACK");
      transactionStarted = false;

      console.warn("↩️ ROLLBACK:", message);

      return res.status(status).json({
        success: false,
        message
      });
    };

    // Mismo bloqueo utilizado al generar la nota PDF.
    await client.query(
      `
        SELECT pg_advisory_xact_lock(
          hashtext('erp_inspection_lines'),
          hashtext($1::text)
        )
      `,
      [`${tipo}:${guid}`]
    );

    console.log(
      "🔒 Bloqueo adquirido:",
      `${tipo}:${guid}`
    );

    const current = await client.query(
      `
        SELECT
          id,
          erp_line_id,
          erp_item_sku,
          erp_quantity,
          returned_quantity
        FROM erp_inspection_lines
        WHERE id = $1::bigint
          AND document_type = $2
          AND erp_document_id = $3::uuid
        FOR UPDATE
      `,
      [lineId, tipo, guid]
    );

    if (current.rowCount !== 1) {
      return await reject(
        404,
        "La línea no pertenece al documento indicado."
      );
    }

    const currentLine = current.rows[0];

    console.log(
      "📦 Línea antes del cambio:",
      currentLine
    );

    const sku = String(
      currentLine.erp_item_sku ?? ""
    )
      .trim()
      .toUpperCase();

    if (sku !== scannedCode) {
      return await reject(
        409,
        `El producto escaneado no corresponde a esta línea (${sku}).`
      );
    }

    // Comparación NUMERIC en PostgreSQL para respetar
    // exactamente los cuatro decimales.
    const maximumCheck = await client.query(
      `
        SELECT
          $1::numeric > $2::numeric
            AS exceeds_maximum
      `,
      [quantity, currentLine.erp_quantity]
    );

    if (
      currentLine.erp_quantity == null ||
      maximumCheck.rows[0].exceeds_maximum
    ) {
      return await reject(
        422,
        `La cantidad devuelta no puede superar ${currentLine.erp_quantity}.`
      );
    }

    // =====================================================
    // IMPEDIR REDUCIR UNA DEVOLUCIÓN YA DOCUMENTADA
    // =====================================================
    if (tipo === "FACTURA") {
      const noted = await client.query(
        `
          SELECT
            COALESCE(
              SUM(nl.note_quantity),
              0
            )::numeric AS documented_quantity,

            $3::numeric < COALESCE(
              SUM(nl.note_quantity),
              0
            )::numeric AS below_minimum

          FROM erp_return_note_lines nl

          JOIN erp_return_notes rn
            ON rn.id = nl.note_id

          WHERE rn.document_type = 'FACTURA'
            AND rn.erp_document_id = $1::uuid
            AND nl.erp_line_id = $2::uuid
        `,
        [
          guid,
          currentLine.erp_line_id,
          quantity
        ]
      );

      const {
        documented_quantity,
        below_minimum
      } = noted.rows[0];

      console.log(
        "📄 Total ya documentado en notas:",
        {
          erp_line_id:
            currentLine.erp_line_id,
          documented_quantity,
          requested_quantity:
            quantity
        }
      );

      if (below_minimum) {
        return await reject(
          409,
          `No puede confirmar ${quantity}. Esta línea ya tiene ${documented_quantity} unidades en notas de devolución; ingrese una cantidad igual o mayor.`
        );
      }
    }

    // La cantidad enviada reemplaza la anterior.
    // No se suma automáticamente.
    const updated = await client.query(
      `
        UPDATE erp_inspection_lines
        SET
          returned_quantity = $1::numeric,
          updated_at = NOW()
        WHERE id = $2::bigint
          AND document_type = $3
          AND erp_document_id = $4::uuid
        RETURNING
          id,
          erp_line_id,
          erp_item_id,
          erp_item_sku,
          erp_item_name,
          erp_quantity,
          completed_quantity,
          returned_quantity,
          inspection_status,
          erp_uom_name,
          erp_row_order
      `,
      [
        quantity,
        lineId,
        tipo,
        guid
      ]
    );

    if (updated.rowCount !== 1) {
      return await reject(
        409,
        "No se pudo actualizar la línea."
      );
    }

    console.log(
      "✅ Línea después del UPDATE:",
      updated.rows[0]
    );

    const result = await client.query(
      `
        SELECT
          COUNT(*)::integer AS total_lines,

          COUNT(*) FILTER (
            WHERE COALESCE(returned_quantity, 0) = 0
          )::integer AS zero_lines,

          COUNT(*) FILTER (
            WHERE COALESCE(returned_quantity, 0) > 0
          )::integer AS returned_lines,

          COUNT(*) FILTER (
            WHERE erp_quantity IS NOT NULL
              AND COALESCE(returned_quantity, 0) = erp_quantity
          )::integer AS completely_returned_lines,

          COUNT(*) FILTER (
            WHERE COALESCE(returned_quantity, 0) > 0
              AND (
                erp_quantity IS NULL
                OR returned_quantity <> erp_quantity
              )
          )::integer AS partially_returned_lines,

          COALESCE(
            SUM(erp_quantity),
            0
          )::numeric AS total_document_quantity,

          COALESCE(
            SUM(returned_quantity),
            0
          )::numeric AS total_returned_quantity

        FROM erp_inspection_lines
        WHERE document_type = $1
          AND erp_document_id = $2::uuid
      `,
      [tipo, guid]
    );

    const summary = result.rows[0];

    const total = Number(
      summary.total_lines
    );

    const zero = Number(
      summary.zero_lines
    );

    const complete = Number(
      summary.completely_returned_lines
    );

    const returnStatus =
      total === 0 || zero === total
        ? "DESPACHADO"
        : complete === total
          ? "COMPLETAMENTE DEVUELTO"
          : "PARCIALMENTE DEVUELTO";

    console.log("📊 Resumen:", summary);
    console.log(
      "🧮 Estado calculado:",
      returnStatus
    );

    const headerTable =
      tipo === "CONDUCE"
        ? "erp_dispatches"
        : "erp_invoices";

    const previousHeader = await client.query(
      `
        SELECT
          erp_id,
          return_status
        FROM ${headerTable}
        WHERE erp_id = $1::uuid
        FOR UPDATE
      `,
      [guid]
    );

    console.log(
      "🏷️ Estado anterior:",
      previousHeader.rows[0] ?? null
    );

    const header = await client.query(
      `
        UPDATE ${headerTable}
        SET
          return_status = $1,
          updated_at = NOW()
        WHERE erp_id = $2::uuid
        RETURNING
          erp_id,
          return_status
      `,
      [returnStatus, guid]
    );

    if (header.rowCount !== 1) {
      return await reject(
        404,
        "No se encontró el encabezado del documento."
      );
    }

    console.log(
      "✅ Encabezado después del UPDATE:",
      header.rows[0]
    );

    const row = updated.rows[0];

    const line = {
      ...row,
      id: String(row.id),
      sku: row.erp_item_sku,
      description: row.erp_item_name,
      quantity: Number(
        row.erp_quantity ?? 0
      ),
      completed_quantity: Number(
        row.completed_quantity ?? 0
      ),
      returned_quantity: Number(
        row.returned_quantity ?? 0
      )
    };

    await client.query("COMMIT");
    transactionStarted = false;

    console.log(
      "🟢 COMMIT: línea y encabezado guardados",
      {
        lineId: line.id,
        returned_quantity:
          line.returned_quantity,
        erp_id: guid,
        return_status:
          returnStatus
      }
    );

    return res.status(200).json({
      success: true,
      message:
        "Cantidad devuelta guardada correctamente.",
      warning: null,
      line,
      return_status: returnStatus,
      return_summary: {
        ...summary,
        return_status: returnStatus
      }
    });
  } catch (error) {
    if (client && transactionStarted) {
      try {
        await client.query("ROLLBACK");

        console.warn(
          "↩️ ROLLBACK ejecutado; no se guardaron cambios."
        );
      } catch (rollbackError) {
        console.error(
          "Error en ROLLBACK:",
          rollbackError
        );
      }
    }

    console.error(
      "❌ Error al guardar la devolución:",
      error
    );

    console.error(
      "📄 Contexto:",
      {
        tipo,
        guid,
        lineId,
        quantity
      }
    );

    return res.status(500).json({
      success: false,
      message:
        "No se pudo guardar la devolución."
    });
  } finally {
    client?.release();
  }
}



async function rollbackAndRespond(
  client,
  res,
  status,
  message
) {
  await client.query("ROLLBACK");

  console.warn(
    "↩️ ROLLBACK por validación:",
    {
      status,
      message
    }
  );

  return res.status(status).json({
    success: false,
    message
  });
}



// GET /api/inspection/search?q=texto
export async function searchInspectionDocuments(req, res) {
  console.log("");
  console.log("======================================================");
  console.log("🔎 SEARCH DOCUMENTS - RETURN STATUS");
  console.log("======================================================");

  try {
    const search = String(req.query.q ?? "").trim();

    console.log("🔎 SEARCH VALUE:", search);

    if (!search) {
      return res.status(400).json({
        success: false,
        message: "Debe proporcionar un valor de búsqueda."
      });
    }

    const searchValue = `%${search}%`;

    // ========================================================
    // CONDUCES
    // ========================================================
    const dispatchesResult = await db.query(
      `
        SELECT
          id,
          erp_id,
          erp_numero,
          erp_fecha,
          erp_cliente,
          erp_ubicacion,
          erp_referencia,
          return_status
        FROM erp_dispatches
        WHERE erp_numero ILIKE $1
           OR erp_referencia ILIKE $1
           OR erp_cliente ILIKE $1
        ORDER BY
          erp_fecha DESC NULLS LAST,
          id DESC
        LIMIT 10
      `,
      [searchValue]
    );

    console.log(
      "🚚 CONDUCES ENCONTRADOS:",
      dispatchesResult.rows.length
    );

    // ========================================================
    // FACTURAS
    // ========================================================
    const invoicesResult = await db.query(
      `
        SELECT
          id,
          erp_id,
          erp_numero,
          erp_fecha,
          erp_cliente,
          erp_ubicacion,
          erp_referencia,
          return_status
        FROM erp_invoices
        WHERE erp_numero ILIKE $1
           OR erp_referencia ILIKE $1
           OR erp_cliente ILIKE $1
        ORDER BY
          erp_fecha DESC NULLS LAST,
          id DESC
        LIMIT 10
      `,
      [searchValue]
    );

    console.log(
      "🧾 FACTURAS ENCONTRADAS:",
      invoicesResult.rows.length
    );

    // ========================================================
    // NORMALIZAR CONDUCES
    // ========================================================
    const dispatches = dispatchesResult.rows.map(row => ({
      id: row.id,
      erp_id: row.erp_id,
      tipo: "CONDUCE",
      numero: row.erp_numero || "-",
      fecha: row.erp_fecha || null,
      cliente: row.erp_cliente || "-",
      ubicacion: row.erp_ubicacion || "-",
      erp_referencia: row.erp_referencia || "-",
      return_status: row.return_status || "DESPACHADO"
    }));

    // ========================================================
    // NORMALIZAR FACTURAS
    // ========================================================
    const invoices = invoicesResult.rows.map(row => ({
      id: row.id,
      erp_id: row.erp_id,
      tipo: "FACTURA",
      numero: row.erp_numero || "-",
      fecha: row.erp_fecha || null,
      cliente: row.erp_cliente || "-",
      ubicacion: row.erp_ubicacion || "-",
      erp_referencia: row.erp_referencia || "-",
      return_status: row.return_status || "DESPACHADO"
    }));

    const documents = [
      ...dispatches,
      ...invoices
    ];

    console.log("📦 TOTAL RESULTADOS:", documents.length);
    console.log(
      "🏷️ ESTADOS DEVOLUCIÓN:",
      documents.map(document => ({
        tipo: document.tipo,
        numero: document.numero,
        return_status: document.return_status
      }))
    );

    return res.status(200).json({
      success: true,
      search,
      data: {
        dispatches,
        invoices,
        documents,
        totals: {
          dispatches: dispatches.length,
          invoices: invoices.length,
          documents: documents.length
        }
      }
    });
  } catch (error) {
    console.error(
      "❌ ERROR SEARCH DOCUMENTS:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "No se pudieron buscar los documentos.",
      error: error.message
    });
  }
}














const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const QUANTITY = /^\d+(?:\.\d{1,4})?$/;

const units = value => Math.round(Number(value) * 10000);

const unwrap = value =>
  value?.data?.Items
    ? value.data
    : value?.Items
      ? value
      : value?.data?.data?.Items
        ? value.data.data
        : null;

const guidFrom = value => {
  if (typeof value === "string" && UUID.test(value)) return value;

  for (const item of [
    value?.ID,
    value?.id,
    value?.data?.ID,
    value?.data?.id,
    value?.data
  ]) {
    if (typeof item === "string" && UUID.test(item)) return item;
  }

  return null;
};

const jsonError = (res, status, title, message) =>
  res.status(status).json({ success: false, title, message });

// PATCH /api/returns/:tipo/:guid/lines/:lineId/credit-note
export async function createInvoiceReturnCreditNoteController(req, res) {
  console.log("🧾 CREAR NOTA DE CRÉDITO", {
    url: req.originalUrl,
    params: req.params,
    body: req.body
  });

  const tipo = String(req.params.tipo ?? "").trim().toUpperCase();
  const guid = String(req.params.guid ?? "").trim().toLowerCase();
  const lineId = String(req.params.lineId ?? "").trim();
  const code = String(req.body?.scanned_code ?? "")
    .trim()
    .toUpperCase();
  const input = String(req.body?.returned_quantity ?? "").trim();

  if (tipo === "CONDUCE") {
    return jsonError(
      res,
      422,
      "Devolución de conduce no disponible",
      "Por ahora solo se procesan devoluciones de facturas."
    );
  }

  if (
    tipo !== "FACTURA" ||
    !UUID.test(guid) ||
    !/^[1-9]\d*$/.test(lineId)
  ) {
    return jsonError(
      res,
      400,
      "Solicitud inválida",
      "Tipo, GUID o ID de línea inválido."
    );
  }

  if (
    !code ||
    !QUANTITY.test(input) ||
    Number(input) > 99999999999999
  ) {
    return jsonError(
      res,
      400,
      "Solicitud inválida",
      "Debe confirmar el SKU y una cantidad válida de hasta cuatro decimales."
    );
  }

  let client;
  let tx = false;
  let operationId;
  let noteId;

  try {
    client = await db.connect();
    await client.query("BEGIN");
    tx = true;

    await client.query(
      `
        SELECT pg_advisory_xact_lock(
          hashtext('return_credit_note'),
          hashtext($1::text)
        )
      `,
      [guid]
    );

    const header = await client.query(
      `
        SELECT
          erp_id,
          erp_cliente_id,
          erp_ubicacion_id,
          erp_numero,
          erp_anulado,
          erp_raw_data
        FROM erp_invoices
        WHERE erp_id = $1::uuid
        FOR UPDATE
      `,
      [guid]
    );

    if (!header.rowCount || header.rows[0].erp_anulado) {
      await client.query("ROLLBACK");
      tx = false;

      return jsonError(
        res,
        404,
        "Factura no disponible",
        "La factura no existe o fue anulada."
      );
    }

    const rowResult = await client.query(
      `
        SELECT
          id,
          erp_line_id,
          erp_item_id,
          erp_item_sku,
          erp_quantity,
          returned_quantity
        FROM erp_inspection_lines
        WHERE id = $1::bigint
          AND document_type = 'FACTURA'
          AND erp_document_id = $2::uuid
        FOR UPDATE
      `,
      [lineId, guid]
    );

    if (!rowResult.rowCount) {
      await client.query("ROLLBACK");
      tx = false;

      return jsonError(
        res,
        404,
        "Línea no encontrada",
        "La línea no pertenece a esta factura."
      );
    }

    const row = rowResult.rows[0];

    if (
      String(row.erp_item_sku ?? "").trim().toUpperCase() !== code
    ) {
      await client.query("ROLLBACK");
      tx = false;

      return jsonError(
        res,
        409,
        "Producto incorrecto",
        "El SKU escaneado no coincide con la línea."
      );
    }

    const desired = units(input);
    const maximum = units(row.erp_quantity);

    if (
      !Number.isSafeInteger(desired) ||
      !Number.isSafeInteger(maximum) ||
      desired > maximum
    ) {
      await client.query("ROLLBACK");
      tx = false;

      return jsonError(
        res,
        422,
        "Cantidad inválida",
        `La cantidad devuelta no puede superar ${row.erp_quantity}.`
      );
    }

    const ledger = await client.query(
      `
        SELECT status, quantity
        FROM erp_return_completed_lines
        WHERE document_type = 'FACTURA'
          AND erp_document_id = $1::uuid
          AND inspection_line_id = $2::bigint
      `,
      [guid, lineId]
    );

    if (
      ledger.rows.some(
        item =>
          item.status === "PENDING" ||
          item.status === "UNCERTAIN"
      )
    ) {
      await client.query("ROLLBACK");
      tx = false;

      return jsonError(
        res,
        409,
        "Nota pendiente de verificación",
        "Hay una nota en proceso o con resultado incierto. Verifícala antes de reintentar."
      );
    }

    const credited = ledger.rows
      .filter(item => item.status === "CONFIRMED")
      .reduce(
        (total, item) => total + units(item.quantity),
        0
      );

    if (units(row.returned_quantity) !== desired) {
      await client.query("ROLLBACK");
      tx = false;

      return jsonError(
        res,
        409,
        "Historial sin conciliar",
        "La cantidad local no coincide con las notas confirmadas. Concilia la línea antes de crear otra nota."
      );
    }

    if (desired < credited) {
      await client.query("ROLLBACK");
      tx = false;

      return jsonError(
        res,
        409,
        "Cantidad menor que la acreditada",
        "No se puede reducir una nota de crédito ya emitida desde este endpoint."
      );
    }

    if (desired === credited) {
      await client.query("COMMIT");
      tx = false;

      return res.status(200).json({
        success: true,
        message: "Esta cantidad ya está acreditada.",
        new_quantity: 0,
        returned_quantity: credited / 10000
      });
    }

    if (
      !UUID.test(String(row.erp_line_id ?? "")) ||
      !UUID.test(String(row.erp_item_id ?? ""))
    ) {
      await client.query("ROLLBACK");
      tx = false;

      return jsonError(
        res,
        422,
        "Datos incompletos",
        "Falta el ID ERP de la línea o del artículo."
      );
    }

    const created = await client.query(
      `
        INSERT INTO erp_return_completed_lines (
          document_type,
          erp_document_id,
          inspection_line_id,
          erp_line_id,
          quantity,
          requested_total,
          status
        )
        VALUES (
          'FACTURA',
          $1::uuid,
          $2::bigint,
          $3::uuid,
          $4::numeric,
          $5::numeric,
          'PENDING'
        )
        RETURNING id
      `,
      [
        guid,
        lineId,
        row.erp_line_id,
        (desired - credited) / 10000,
        desired / 10000
      ]
    );

    operationId = created.rows[0].id;

    await client.query("COMMIT");
    tx = false;

    const remoteResponse = await admcloudClient.get(
      `/CreditInvoices/${guid}`
    );

    const remote = unwrap(remoteResponse.data);

    if (!remote || remote.Void === true) {
      throw new Error(
        "No se pudo consultar la factura original en AdmCloud."
      );
    }

    const matching = remote.Items.filter(
      item =>
        String(item.ID ?? "").toLowerCase() ===
        String(row.erp_line_id).toLowerCase()
    );

    if (
      matching.length !== 1 ||
      String(matching[0].ItemID ?? "").toLowerCase() !==
        String(row.erp_item_id).toLowerCase()
    ) {
      throw new Error(
        "La línea de la factura ERP no coincide exactamente con la línea local."
      );
    }

    const item = matching[0];

    if (
      item.Price == null ||
      !Number.isFinite(Number(item.Price)) ||
      !item.UOMID ||
      !remote.CurrencyID ||
      !remote.RelationshipID ||
      !remote.LocationID
    ) {
      throw new Error(
        "La factura ERP no tiene precio, unidad, moneda, cliente o ubicación para crear la nota."
      );
    }

    const reference = `WMS-CREDIT-${operationId}`;

    const dateParts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Santo_Domingo",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      })
        .formatToParts(new Date())
        .map(part => [part.type, part.value])
    );

    const payload = {
      DocDate:
        `${dateParts.year}-${dateParts.month}-${dateParts.day}`,
      Reference: reference,
      InvoiceID: guid,
      RelationshipID: remote.RelationshipID,
      LocationID: remote.LocationID,
      CurrencyID: remote.CurrencyID,
      ExchangeRate: Number(remote.ExchangeRate) || 1,
      Items: [
        {
          ItemID: item.ItemID,
          UOMID: item.UOMID,
          Quantity: (desired - credited) / 10000,
          Price: Number(item.Price),
          DiscountPercent: Number(
            item.DiscountPercent ?? 0
          ),
          ...(item.TaxScheduleID
            ? { TaxScheduleID: item.TaxScheduleID }
            : {}),
          SourceTransactionID: guid,
          SourceRowID: row.erp_line_id
        }
      ]
    };

    if (remote.SubsidiaryID) {
      payload.SubsidiaryID = remote.SubsidiaryID;
    }

    console.log("☁️ Creando nota de crédito:", {
      operationId,
      guid,
      lineId,
      quantity: payload.Items[0].Quantity,
      reference
    });

    const response = await admcloudClient.post(
      "/CustomerCreditNotes",
      payload
    );

    if (response.data?.success === false) {
      throw new Error(
        response.data.message ||
          "AdmCloud rechazó la nota."
      );
    }

    noteId = guidFrom(response.data);

    if (!noteId) {
      throw new Error(
        "AdmCloud respondió sin GUID de la nota de crédito."
      );
    }

    await client.query("BEGIN");
    tx = true;

    await client.query(
      `
        SELECT pg_advisory_xact_lock(
          hashtext('return_credit_note'),
          hashtext($1::text)
        )
      `,
      [guid]
    );

    const saved = await client.query(
      `
        UPDATE erp_return_completed_lines
        SET
          status = 'CONFIRMED',
          credit_note_erp_id = $2::uuid,
          reference = $3,
          updated_at = NOW()
        WHERE id = $1
          AND status = 'PENDING'
        RETURNING id
      `,
      [operationId, noteId, reference]
    );

    if (saved.rowCount !== 1) {
      throw new Error(
        "El registro local de la nota cambió inesperadamente."
      );
    }

    const updated = await client.query(
      `
        UPDATE erp_inspection_lines
        SET
          returned_quantity = $1::numeric,
          updated_at = NOW()
        WHERE id = $2::bigint
          AND document_type = 'FACTURA'
          AND erp_document_id = $3::uuid
        RETURNING *
      `,
      [desired / 10000, lineId, guid]
    );

    const stats = await client.query(
      `
        SELECT
          COUNT(*)::integer AS total,
          COUNT(*) FILTER (
            WHERE COALESCE(returned_quantity, 0) = 0
          )::integer AS zeros,
          COUNT(*) FILTER (
            WHERE returned_quantity = erp_quantity
          )::integer AS complete
        FROM erp_inspection_lines
        WHERE document_type = 'FACTURA'
          AND erp_document_id = $1::uuid
      `,
      [guid]
    );

    const { total, zeros, complete } = stats.rows[0];

    const returnStatus =
      zeros === total
        ? "DESPACHADO"
        : complete === total
          ? "COMPLETAMENTE DEVUELTO"
          : "PARCIALMENTE DEVUELTO";

    await client.query(
      `
        UPDATE erp_invoices
        SET
          return_status = $1,
          updated_at = NOW()
        WHERE erp_id = $2::uuid
      `,
      [returnStatus, guid]
    );

    await client.query("COMMIT");
    tx = false;

    const savedLine = updated.rows[0];

    const line = {
      ...savedLine,
      id: String(savedLine.id),
      sku: savedLine.erp_item_sku,
      description: savedLine.erp_item_name,
      quantity: Number(savedLine.erp_quantity ?? 0),
      completed_quantity: Number(
        savedLine.completed_quantity ?? 0
      ),
      returned_quantity: Number(
        savedLine.returned_quantity ?? 0
      )
    };

    return res.status(200).json({
      success: true,
      message:
        "Nota de crédito creada y devolución guardada.",
      credit_note_erp_id: noteId,
      credited_now: (desired - credited) / 10000,
      line,
      return_status: returnStatus
    });
  } catch (error) {
    if (tx) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("ROLLBACK:", rollbackError);
      }
    }

    if (operationId) {
      try {
        await client.query(
          `
            UPDATE erp_return_completed_lines
            SET
              status = 'UNCERTAIN',
              credit_note_erp_id = COALESCE(
                $2::uuid,
                credit_note_erp_id
              ),
              last_error = $3,
              updated_at = NOW()
            WHERE id = $1
              AND status = 'PENDING'
          `,
          [
            operationId,
            noteId,
            String(error.message).slice(0, 500)
          ]
        );
      } catch (trackingError) {
        console.error(
          "No se pudo registrar operación incierta:",
          trackingError
        );
      }
    }

    console.error("❌ Error devolución:", {
      guid,
      lineId,
      operationId,
      noteId,
      error
    });

    return jsonError(
      res,
      operationId ? 502 : 500,
      operationId
        ? "Nota pendiente de verificación"
        : "Error de devolución",
      operationId
        ? "No se confirmó el resultado en AdmCloud. Comprueba la nota antes de reintentar."
        : "No se pudo iniciar la devolución."
    );
  } finally {
    client?.release();
  }
}

// GET /api/returns/recent-notes
export async function getRecentReturnNotesController(req, res) {
  try {
    const result = await db.query(`
      WITH latest_note_per_document AS (
        SELECT DISTINCT ON (
          document_type,
          erp_document_id
        )
          id,
          document_type,
          erp_document_id,
          erp_document_number,
          customer_name,
          location_name,
          created_at,
          admcloud_adjustment_status
        FROM erp_return_notes
        WHERE document_type IN ('FACTURA', 'CONDUCE')
        ORDER BY
          document_type,
          erp_document_id,
          created_at DESC,
          id DESC
      ),

      recent_documents AS (
        SELECT *
        FROM latest_note_per_document
        ORDER BY
          created_at DESC,
          id DESC
        LIMIT 10
      )

      SELECT
        n.id::text AS id,
        n.id::text AS note_id,
        n.document_type AS tipo,
        n.erp_document_id::text AS erp_id,

        CASE
          WHEN n.document_type = 'FACTURA'
            THEN i.id::text
          ELSE d.id::text
        END AS document_db_id,

        COALESCE(
          CASE
            WHEN n.document_type = 'FACTURA'
              THEN i.erp_numero
            ELSE d.erp_numero
          END,
          n.erp_document_number,
          '-'
        ) AS numero,

        COALESCE(
          CASE
            WHEN n.document_type = 'FACTURA'
              THEN i.erp_fecha
            ELSE d.erp_fecha
          END,
          n.created_at::date
        )::text AS fecha,

        COALESCE(
          CASE
            WHEN n.document_type = 'FACTURA'
              THEN i.erp_cliente
            ELSE d.erp_cliente
          END,
          n.customer_name,
          '-'
        ) AS cliente,

        COALESCE(
          CASE
            WHEN n.document_type = 'FACTURA'
              THEN i.erp_ubicacion
            ELSE d.erp_ubicacion
          END,
          n.location_name,
          '-'
        ) AS ubicacion,

        COALESCE(
          CASE
            WHEN n.document_type = 'FACTURA'
              THEN i.erp_referencia
            ELSE d.erp_referencia
          END,
          '-'
        ) AS erp_referencia,

        CASE
          WHEN n.document_type = 'FACTURA'
            THEN i.return_status
          ELSE d.return_status
        END AS return_status,

        n.created_at AS note_created_at,
        n.admcloud_adjustment_status

      FROM recent_documents n

      LEFT JOIN erp_invoices i
        ON n.document_type = 'FACTURA'
       AND i.erp_id = n.erp_document_id

      LEFT JOIN erp_dispatches d
        ON n.document_type = 'CONDUCE'
       AND d.erp_id = n.erp_document_id

      ORDER BY
        n.created_at DESC,
        n.id DESC
    `);

    return res.status(200).json({
      success: true,
      data: {
        documents: result.rows,
        totals: {
          documents: result.rows.length,
        },
      },
    });
  } catch (error) {
    console.error(
      "❌ Error consultando últimas notas de devolución:",
      error
    );

    return res.status(500).json({
      success: false,
      message:
        "No se pudieron cargar las últimas notas de devolución.",
    });
  }
}