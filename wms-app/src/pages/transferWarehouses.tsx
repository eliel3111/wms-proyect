import { useEffect, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import "../styles/Transfer.css";
import "../styles/warehouseTransfer.css";
import apiClient from "../services/apiClient";
import { useModal } from "../context/ModalContext";
import { LoadingScreen } from "../components/LoadingScreen";
import ScanModal from "../components/ScanModal.tsx";

type Location = {
    id: number;
    code: string;
};

type LocationType = {
    id: number | string;
    name: string;
    code?: string;
};

type ScannedProduct = {
    id: number;
    sku: string;
    description: string;
    uom?: string;
};

export type WarehouseTransferPendingLine = {
    id: number | string;
    product_id: number | string;
    product_qty: number | string;
    sku: string;
    description: string;
    state: string;
    uom: string;
};

export default function TransferWarehouse() {
    const navigate = useNavigate();
    const { openModal } = useModal();

    const [loading, setLoading] = useState(true);

    const [currentLine, setCurrentLine] =
        useState<ScannedProduct | null>(null);

    const currentLineRef = useRef<ScannedProduct | null>(null);

    const [fromLocation, setFromLocation] =
        useState<Location | null>(null);

    const fromLocationRef = useRef<Location | null>(null);

    const [pickingId, setPickingId] =
        useState<number | null>(null);

    const [activeLocations, setActiveLocations] =
        useState<LocationType[]>([]);

    const [locationOrigen, setLocationOrigen] =
        useState<LocationType | null>(null);

    const [locationDestino, setLocationDestino] =
        useState<LocationType | null>(null);

    const locationOrigenRef =
        useRef<LocationType | null>(null);

    const locationDestinoRef =
        useRef<LocationType | null>(null);

    const [isModalOpen, setIsModalOpen] =
        useState(false);

    const [editLocation, setEditLocation] =
        useState<boolean>(false);

    const [pendingLines, setPendingLines] =
        useState<WarehouseTransferPendingLine[]>([]);

    const [qty, setQty] = useState<string>("");

    const scanBuffer = useRef<string>("");

    const qtyInputRef =
        useRef<HTMLInputElement | null>(null);

    const activeLocationsRef =
        useRef<LocationType[]>([]);

    const [deleteLineId, setDeleteLineId] =
        useState<number | null>(null);

    const [showDeleteModal, setShowDeleteModal] =
        useState(false);

    /* =======================
       MODALES CON COLORES
    ======================= */
    function showError(title: string, message: string) {
        openModal({
            title,
            message,
            buttonText: "Entendido",
            titleColor: "red"
        });
    }

    function showWarning(title: string, message: string) {
        openModal({
            title,
            message,
            buttonText: "Entendido",
            titleColor: "#ca8a04"
        });
    }

    function showSuccess(title: string, message: string) {
        openModal({
            title,
            message,
            buttonText: "Entendido",
            titleColor: "green"
        });
    }

    /* =======================
       SINCRONIZAR REFS
    ======================= */
    useEffect(() => {
        locationOrigenRef.current = locationOrigen;

        console.log(
            "📍 ORIGEN REF:",
            locationOrigenRef.current
        );
    }, [locationOrigen]);

    useEffect(() => {
        locationDestinoRef.current = locationDestino;

        console.log(
            "📦 DESTINO REF:",
            locationDestinoRef.current
        );
    }, [locationDestino]);

    useEffect(() => {
        currentLineRef.current = currentLine;
    }, [currentLine]);

    useEffect(() => {
        fromLocationRef.current = fromLocation;
    }, [fromLocation]);

    useEffect(() => {
        activeLocationsRef.current = activeLocations;
    }, [activeLocations]);

    useEffect(() => {
        const origenValido =
            locationOrigen &&
            locationOrigen.id !== 0 &&
            locationOrigen.id !== "0";

        const destinoValido =
            locationDestino &&
            locationDestino.id !== 0 &&
            locationDestino.id !== "0";

        setEditLocation(
            Boolean(origenValido && destinoValido)
        );
    }, [locationOrigen, locationDestino]);

    /* =======================
       CARGAR SESIÓN Y ALMACENES
    ======================= */
    useEffect(() => {
        authorizeSession();
    }, []);

    async function authorizeSession() {
        try {
            setLoading(true);

            const res = await apiClient.get(
                "/warehouse-transfers/init"
            );

            const data = res.data;

            if (!data.success) {
                throw new Error(
                    data.message ||
                    "No se pudo consultar la sesión de traslado."
                );
            }

            console.log("SESSION RESPONSE:", data);

            if (data.status === "INACTIVE") {
                showWarning(
                    "Transferencias no disponibles",
                    data.message ||
                    "No hay una sesión de traslado activa."
                );
                return;
            }

            if (data.status === "ACTIVE") {
                setPickingId(
                    Number(data.picking.pickingId)
                );

                setActiveLocations(
                    data.warehouses || []
                );

                if (data.picking.location_id) {
                    const origen = data.warehouses.find(
                        (w: LocationType) =>
                            Number(w.id) ===
                            Number(data.picking.location_id)
                    );

                    if (origen) {
                        setLocationOrigen(origen);
                    }
                }

                if (data.picking.location_dest_id) {
                    const destino = data.warehouses.find(
                        (w: LocationType) =>
                            Number(w.id) ===
                            Number(data.picking.location_dest_id)
                    );

                    if (destino) {
                        setLocationDestino(destino);
                    }
                }

                if (data.pendingLines) {
                    setPendingLines(
                        data.pendingLines
                    );
                }
            }
        } catch (err: any) {
            console.error(err);

            showError(
                "Error",
                err?.response?.data?.message ||
                err?.message ||
                "No se pudo iniciar la sesión de traslado."
            );
        } finally {
            setLoading(false);
        }
    }

    /* =======================
       SCANNER LISTENER
    ======================= */
    useEffect(() => {
        async function handleKeyDown(e: KeyboardEvent) {
            const isEndKey =
                e.key === "Enter" ||
                e.key === "Tab";

            if (isEndKey) {
                const scanned = scanBuffer.current
                    .replace(/[\r\n]+/g, "")
                    .trim()
                    .toUpperCase();

                scanBuffer.current = "";

                if (!scanned) return;

                console.log(
                    "📡 SCAN RECIBIDO:",
                    scanned
                );

                try {
                    const res = await apiClient.post(
                        "/transfer/scan-product",
                        {
                            code: scanned,

                            // Ubicación física escaneada.
                            current_location_id:
                                fromLocationRef.current?.id ??
                                null,

                            // Almacén de origen.
                            warehouse_id:
                                locationOrigenRef.current?.id ??
                                null,

                            warehouse_name:
                                locationOrigenRef.current?.name ??
                                null,

                            // Almacén de destino.
                            warehouse_dest_id:
                                locationDestinoRef.current?.id ??
                                null,

                            warehouse_dest_name:
                                locationDestinoRef.current?.name ??
                                null
                        }
                    );

                    const data = res.data;

                    if (
                        data.success &&
                        data.type === "location"
                    ) {
                        console.log(
                            "📍 UBICACIÓN DETECTADA:",
                            data.location
                        );

                        handleScanLocation(
                            data.location
                        );
                    }

                    else if (
                        data.success &&
                        data.type === "product"
                    ) {
                        handleScanProduct(
                            data.product
                        );
                    }

                    else if (
                        !data.success &&
                        data.code ===
                        "LOCATION_NOT_IN_ORIGIN_WAREHOUSE"
                    ) {
                        showError(
                            "Ubicación de otro almacén",
                            data.message ||
                            "Esta ubicación no pertenece al almacén de origen."
                        );
                    }

                    else if (
                        !data.success &&
                        data.code ===
                        "INVALID_ORIGIN_WAREHOUSE"
                    ) {
                        showError(
                            "Almacén de origen no disponible",
                            data.message ||
                            "El almacén de origen no existe o no está activo."
                        );
                    }

                    else if (
                        !data.success &&
                        data.code ===
                        "NO_ORIGIN_WAREHOUSE"
                    ) {
                        showWarning(
                            "Seleccione el almacén de origen",
                            data.message ||
                            "Primero seleccione el almacén de origen."
                        );
                    }

                    else if (
                        !data.success &&
                        data.code ===
                        "LOCATION_NOT_AVAILABLE"
                    ) {
                        showWarning(
                            "Ubicación no disponible",
                            data.message ||
                            "Esta ubicación no está disponible para el traslado."
                        );
                    }

                    else if (
                        !data.success &&
                        data.code === "NOT_FOUND"
                    ) {
                        console.log(
                            "❌ CÓDIGO NO VÁLIDO:",
                            data.message
                        );

                        if (!fromLocationRef.current) {
                            showWarning(
                                "Escanee una ubicación",
                                "Primero debe escanear una ubicación válida antes de escanear un producto."
                            );
                            return;
                        }

                        if (!currentLineRef.current) {
                            showError(
                                "Escanee un producto válido",
                                "El código leído no corresponde a un producto válido. Intente nuevamente."
                            );
                            return;
                        }

                        showError(
                            "Código no válido",
                            "El código escaneado no corresponde a una ubicación ni a un producto."
                        );
                    }

                    else if (
                        !data.success &&
                        data.code === "NO_LOCATION"
                    ) {
                        showWarning(
                            "Primero escanee una ubicación",
                            data.message ||
                            "Primero debe escanear una ubicación válida antes de escanear un producto."
                        );
                    }

                    else if (
                        !data.success &&
                        data.code ===
                        "NO_STOCK_IN_LOCATION"
                    ) {
                        showWarning(
                            "Verifique el producto",
                            data.message ||
                            "El producto no existe en esa ubicación o no tiene cantidad disponible."
                        );
                    }

                    else if (
                        !data.success &&
                        data.code ===
                        "INVALID_CODE"
                    ) {
                        showError(
                            "Código no válido",
                            data.message ||
                            "El código no corresponde a una ubicación ni a un producto."
                        );
                    }

                    else if (!data.success) {
                        showError(
                            "No se pudo leer el código",
                            data.message ||
                            "Ocurrió un error al procesar el código."
                        );
                    }

                    else {
                        console.log(
                            "⚠️ RESPUESTA DESCONOCIDA:",
                            data
                        );
                    }
                } catch (error: any) {
                    console.error(
                        "🔥 Error llamando /transfer/scan-product:",
                        error
                    );

                    showError(
                        "Error al escanear",
                        error?.response?.data?.message ||
                        "No se pudo procesar el código escaneado."
                    );
                }
            } else if (e.key.length === 1) {
                scanBuffer.current += e.key;
            }
        }

        window.addEventListener(
            "keydown",
            handleKeyDown
        );

        return () => {
            window.removeEventListener(
                "keydown",
                handleKeyDown
            );
        };
    }, []);

    /* =======================
       SAVE TRANSFER DROP
    ======================= */
    async function onSave() {
        if (
            !pickingId ||
            !currentLine ||
            !fromLocation ||
            !locationOrigen ||
            !locationDestino
        ) {
            showWarning(
                "Faltan datos del traslado",
                "Seleccione ambos almacenes, escanee la ubicación y el producto antes de guardar."
            );
            return;
        }

        const parsedQty = Number(qty);

        if (
            !Number.isFinite(parsedQty) ||
            parsedQty <= 0
        ) {
            showWarning(
                "Cantidad inválida",
                "Introduzca una cantidad mayor que cero."
            );
            return;
        }

        const payload = {
            picking_id: Number(pickingId),
            product_id: Number(currentLine.id),
            qty: parsedQty,

            // Ubicación física de origen.
            location_id: Number(fromLocation.id),

            // Almacén de origen: ID y nombre.
            warehouse_id: Number(
                locationOrigen.id
            ),
            warehouse_name:
                locationOrigen.name,

            // Almacén de destino: ID y nombre.
            warehouse_dest_id: Number(
                locationDestino.id
            ),
            warehouse_dest_name:
                locationDestino.name
        };

        console.log(
            "📤 ENVIANDO TRASLADO:",
            payload
        );

        try {
            const res = await apiClient.post(
                "/warehouse-transfers/save-picking",
                payload
            );

            console.log(
                "✅ RESPUESTA:",
                res.data
            );

            if (res.data?.success === false) {
                throw new Error(
                    res.data.message ||
                    "No se pudo agregar el producto al traslado."
                );
            }

            await authorizeSession();

            setCurrentLine(null);
            setQty("");

            showSuccess(
                "Producto agregado",
                res.data?.message ||
                "Producto agregado al traslado correctamente."
            );
        } catch (err: any) {
            console.error(
                "🔥 ERROR GUARDANDO:",
                err?.response?.data || err
            );

            showError(
                err?.response?.data?.title ||
                "Error al guardar el producto",

                err?.response?.data?.message ||
                err?.message ||
                "No se pudo agregar el producto al traslado."
            );
        }
    }

    /* =======================
       CLOSE WAREHOUSE TRANSFER
    ======================= */
    async function onSaveWarehouse() {
        if (!pickingId) {
            showWarning(
                "Sin sesión activa",
                "No hay sesión de traslado activa."
            );
            return;
        }

        if (pendingLines.length === 0) {
            showWarning(
                "Sin productos",
                "Debe agregar al menos un producto al traslado antes de cerrarlo."
            );
            return;
        }

        try {
            setLoading(true);

            showWarning(
                "Procesando traslado",
                "Cerrando y generando documento..."
            );

            const res = await apiClient.post(
                "/warehouse-transfers/validar-traslado",
                {
                    picking_id: Number(pickingId)
                }
            );

            console.log(
                "✅ CLOSE RESPONSE:",
                res.data
            );

            if (!res.data.success) {
                throw new Error(
                    res.data.message ||
                    "No se pudo cerrar el traslado."
                );
            }

            showSuccess(
                "Traslado cerrado",
                res.data.message ||
                "El traslado fue enviado correctamente."
            );
        } catch (err: any) {
            console.error(
                "🔥 ERROR CLOSE:",
                err?.response?.data ||
                err
            );

            showError(
                err?.response?.data?.title ||
                "Error al cerrar el traslado",

                err?.response?.data?.message ||
                err?.message ||
                "No se pudo cerrar el traslado."
            );
        } finally {
            setLoading(false);
        }
    }

    /* =======================
       SCANNED LOCATION
    ======================= */
    function handleScanLocation(location: {
        id: string;
        code: string;
    }) {
        if (!location?.id || !location?.code) {
            return;
        }

        if (!confirmWarehousesSelected()) {
            return;
        }

        const parsedLocation = {
            id: Number(location.id),
            code: location.code
        };

        if (
            !Number.isInteger(
                parsedLocation.id
            )
        ) {
            console.error(
                "❌ ID de ubicación inválido:",
                location.id
            );

            showError(
                "Ubicación inválida",
                "La ubicación escaneada tiene un ID inválido."
            );
            return;
        }

        console.log(
            "📍 UBICACIÓN ESCANEADA:",
            parsedLocation
        );

        setFromLocation(
            parsedLocation
        );

        setCurrentLine(null);
        setQty("");
        setIsModalOpen(true);
    }

    function confirmWarehousesSelected(): boolean {
        if (
            !locationOrigenRef.current ||
            !locationDestinoRef.current
        ) {
            showWarning(
                "Seleccione los almacenes primero",
                "Primero debe seleccionar el almacén de origen y el almacén de destino."
            );

            setEditLocation(false);
            return false;
        }

        return true;
    }

    /* =======================
       SCANNED PRODUCT
    ======================= */
    function handleScanProduct(product: {
        id: number | string;
        sku: string;
        description: string;
        uom?: string;
    }) {
        if (!fromLocationRef.current) {
            showWarning(
                "Escanee una ubicación",
                "Primero debe escanear la ubicación y luego el producto."
            );
            return;
        }

        const parsedProduct: ScannedProduct = {
            id: Number(product.id),
            sku: product.sku,
            description: product.description,
            uom: product.uom
        };

        if (
            !Number.isInteger(
                parsedProduct.id
            )
        ) {
            console.error(
                "❌ ID de producto inválido:",
                product.id
            );

            showError(
                "Error de producto",
                "El producto tiene un ID inválido."
            );
            return;
        }

        console.log(
            "✅ PRODUCTO PARSEADO:",
            parsedProduct
        );

        console.log(
            "📍 UBICACIÓN ACTUAL:",
            fromLocationRef.current
        );

        setCurrentLine(
            parsedProduct
        );

        setQty("");
        focusQtyInput();
    }

    function focusQtyInput() {
        requestAnimationFrame(() => {
            qtyInputRef.current?.focus();
            qtyInputRef.current?.select();
        });
    }

    function closeModal() {
        setIsModalOpen(false);
        setFromLocation(null);
        setCurrentLine(null);
        setQty("");
    }

    /* =======================
       SELECT ORIGIN WAREHOUSE
    ======================= */
    async function handleSelectOrigen(
        locationId: string
    ) {
        const locations =
            activeLocationsRef.current.length
                ? activeLocationsRef.current
                : activeLocations;

        const selected = locations.find(
            (l) =>
                String(l.id) === locationId
        );

        if (!selected) return;

        setLocationOrigen(selected);

        console.log(
            "📦 ORIGEN SELECCIONADO:",
            selected
        );

        try {
            const res = await apiClient.post(
                "/warehouse-transfers/location-origen",
                {
                    picking_id: pickingId,
                    warehouse_id: selected.id
                }
            );

            if (!res.data.success) {
                throw new Error(
                    res.data.message ||
                    "Error guardando el almacén de origen."
                );
            }

            console.log(
                "✅ Origen guardado en picking"
            );
        } catch (err: any) {
            console.error(
                "❌ Error guardando origen:",
                err
            );

            setLocationOrigen(null);

            showError(
                "Error guardando origen",
                err?.response?.data?.message ||
                err?.message ||
                "La sesión de traslado no está activa."
            );
        }
    }

    /* =======================
       SELECT DESTINATION WAREHOUSE
    ======================= */
    async function handleSelectDestino(
        locationId: string
    ) {
        const locations =
            activeLocationsRef.current.length
                ? activeLocationsRef.current
                : activeLocations;

        const selected = locations.find(
            (l) =>
                String(l.id) === locationId
        );

        if (!selected) return;

        setLocationDestino(selected);

        console.log(
            "📦 DESTINO SELECCIONADO:",
            selected
        );

        try {
            const res = await apiClient.post(
                "/warehouse-transfers/location-destino",
                {
                    picking_id: pickingId,
                    warehouse_id: selected.id
                }
            );

            if (!res.data.success) {
                throw new Error(
                    res.data.message ||
                    "Error guardando el almacén de destino."
                );
            }

            console.log(
                "✅ Destino guardado en picking"
            );
        } catch (err: any) {
            console.error(
                "❌ Error guardando destino:",
                err
            );

            setLocationDestino(null);

            showError(
                "Error guardando destino",
                err?.response?.data?.message ||
                err?.message ||
                "La sesión de traslado no está activa."
            );
        }
    }

    /* =======================
       CLEAR WAREHOUSES
    ======================= */
    async function clearWarehouses() {
        try {
            const res = await apiClient.post(
                "/warehouse-transfers/clear-locations",
                {
                    picking_id: pickingId
                }
            );

            if (!res.data.success) {
                throw new Error(
                    res.data.message ||
                    "No se pudieron limpiar los almacenes."
                );
            }

            console.log(
                "🧹 Almacenes limpiados"
            );

            setLocationOrigen(null);
            setLocationDestino(null);
            setEditLocation(false);
        } catch (err: any) {
            console.error(
                "❌ Error limpiando:",
                err
            );

            showError(
                "Error al cambiar almacenes",
                err?.response?.data?.message ||
                err?.message ||
                "No se pudieron limpiar los almacenes."
            );
        }
    }

    /* =======================
       DELETE TRANSFER LINE
    ======================= */
    function askDeleteLine(id: number) {
        console.log(
            "🗑 eliminar línea:",
            id
        );

        setDeleteLineId(id);
        setShowDeleteModal(true);
    }

    async function confirmDeleteLine() {
        if (!deleteLineId) return;

        console.log(
            "🔥 ELIMINAR LÍNEA:",
            deleteLineId
        );

        try {
            const res = await apiClient.post(
                "/warehouse-transfers/delete-line",
                {
                    deleteLineId
                }
            );

           if (!res.data.success) {
    openModal({
        title:
            res.data.title ||
            "No se puede eliminar la línea",
        message:
            res.data.message ||
            "No se pudo eliminar la línea.",
        titleColor: "red"
    });

    return;
}

            await authorizeSession();

            showSuccess(
                "Línea eliminada",
                res.data.message ||
                "El producto fue eliminado del traslado."
            );
        } catch (err: any) {
            console.error(
                "🔥 ERROR:",
                err?.response?.data ||
                err
            );

            showError(
                err?.response?.data?.title ||
                "Error al eliminar línea",

                err?.response?.data?.message ||
                err?.message ||
                "No se pudo eliminar la línea."
            );
        } finally {
            setShowDeleteModal(false);
            setDeleteLineId(null);
        }
    }

    const showProductEmpty =
        fromLocation &&
        !currentLine;

    const showProductData =
        !!currentLine;

    if (loading) {
        return <LoadingScreen />;
    }

    return (
        <div className="transfer-page">
            <div className="transfer-card">
                {/* ALMACENES ELEGIDOS */}
                {editLocation && (
                    <div className="transferSelectedBar">
                        <div className="transferSelectedInfo">
                            <div className="transferCodes">
                                <span className="code">
                                    {locationOrigen?.code}
                                </span>

                                <svg
                                    className="arrowIcon"
                                    viewBox="0 0 480.026 480.026"
                                >
                                    <path d="M475.922,229.325l-144-160c-3.072-3.392-7.36-5.312-11.904-5.312h-96c-6.304 0-12.032 3.712-14.624 9.472-2.56 5.792-1.504 12.544 2.72 17.216l134.368 149.312-134.368 149.28c-4.224 4.704-5.312 11.456-2.72 17.216 2.592 5.792 8.32 9.504 14.624 9.504h96c4.544 0 8.832-1.952 11.904-5.28l144-160C481.394 244.653 481.394 235.373 475.922 229.325z" />

                                    <path d="M267.922,229.325l-144-160c-3.072-3.392-7.36-5.312-11.904-5.312h-96c-6.304 0-12.032 3.712-14.624 9.472-2.56 5.792-1.504 12.544 2.72 17.216l134.368 149.312L4.114 389.293c-4.224 4.704-5.312 11.456-2.72 17.216 2.592 5.792 8.32 9.504 14.624 9.504h96c4.544 0 8.832-1.952 11.904-5.28l144-160C273.394 244.653 273.394 235.373 267.922 229.325z" />
                                </svg>

                                <span className="code">
                                    {locationDestino?.code}
                                </span>
                            </div>
                        </div>

                        <div className="transferSelectedActions">
                            <button
                                className="btnChange"
                                onClick={clearWarehouses}
                            >
                                Cambiar
                            </button>
                        </div>
                    </div>
                )}

                {/* SELECCIONAR ALMACENES */}
                {!editLocation && (
                    <div className="transferContent">
                        <div className="transferTitle">
                            Traslado de almacén
                        </div>

                        {/* ORIGEN */}
                        <div className="fieldBlock">
                            <label>Origen</label>

                            <div className="selectBigWrapper">
                                <select
                                    className="selectBigInput"
                                    value={
                                        locationOrigen?.id ||
                                        ""
                                    }
                                    onChange={(e) =>
                                        handleSelectOrigen(
                                            e.target.value
                                        )
                                    }
                                >
                                    <option value="">
                                        Seleccionar origen
                                    </option>

                                    {(activeLocationsRef.current.length
                                        ? activeLocationsRef.current
                                        : activeLocations
                                    ).map((loc) => (
                                        <option
                                            key={loc.id}
                                            value={loc.id}
                                        >
                                            {loc.code} - {loc.name}
                                        </option>
                                    ))}
                                </select>

                                <div className="selectChevron"></div>
                            </div>
                        </div>

                        {/* DESTINO */}
                        <div className="fieldBlock">
                            <label>Destino</label>

                            <div className="selectBigWrapper">
                                <select
                                    className="selectBigInput"
                                    value={
                                        locationDestino?.id ||
                                        ""
                                    }
                                    onChange={(e) =>
                                        handleSelectDestino(
                                            e.target.value
                                        )
                                    }
                                >
                                    <option value="">
                                        Seleccionar destino
                                    </option>

                                    {(activeLocationsRef.current.length
                                        ? activeLocationsRef.current
                                        : activeLocations
                                    ).map((loc) => (
                                        <option
                                            key={loc.id}
                                            value={loc.id}
                                        >
                                            {loc.code} - {loc.name}
                                        </option>
                                    ))}
                                </select>

                                <div className="selectChevron"></div>
                            </div>
                        </div>
                    </div>
                )}

                {editLocation && (
                    <div className="warehouse-front-container">
                        {/* UBICACIÓN ORIGEN */}
                        <section
                            className={`block block-location ${
                                !fromLocation
                                    ? "empty"
                                    : ""
                            }`}
                        >
                            {fromLocation ? (
                                <>
                                    <div className="block-title">
                                        Ubicación Origen
                                    </div>

                                    <div className="pills">
                                        <button
                                            type="button"
                                            className="pill active"
                                        >
                                            {fromLocation.code}
                                        </button>
                                    </div>
                                </>
                            ) : (
                                <div className="transfer-product-hint">
                                    LEA UNA UBICACIÓN DE ORIGEN
                                </div>
                            )}
                        </section>

                        {/* PRODUCTOS CARGADOS */}
                        <section
                            className={`block block-product
                                ${
                                    showProductEmpty
                                        ? "empty"
                                        : ""
                                }
                                ${
                                    showProductData
                                        ? "has-product"
                                        : ""
                                }
                            `}
                        >
                            Productos Cargados por el Usuario:
                        </section>

                        <div className="putaway-table-wrapper">
                            <table className="putaway-table">
                                <thead>
                                    <tr>
                                        <th>SKU</th>
                                        <th>Descripción</th>
                                        <th>Cantidad</th>
                                    </tr>
                                </thead>

                                <tbody>
                                    {pendingLines.map(
                                        (line) => (
                                            <tr key={line.id}>
                                                <td>
                                                    {line.sku}
                                                </td>

                                                <td>
                                                    {line.description}
                                                </td>

                                                <td>
                                                    <div
                                                        style={{
                                                            display:
                                                                "flex",
                                                            alignItems:
                                                                "center",
                                                            gap:
                                                                "8px",
                                                            justifyContent:
                                                                "center"
                                                        }}
                                                    >
                                                        {Number(
                                                            line.product_qty
                                                        )}

                                                        <svg
                                                            width="18"
                                                            height="18"
                                                            viewBox="0 0 512 512"
                                                            xmlns="http://www.w3.org/2000/svg"
                                                            style={{
                                                                cursor:
                                                                    "pointer"
                                                            }}
                                                            onClick={() =>
                                                                askDeleteLine(
                                                                    Number(
                                                                        line.id
                                                                    )
                                                                )
                                                            }
                                                        >
                                                            <path
                                                                clipRule="evenodd"
                                                                d="m256 512c140.997 0 256-115.003 256-256s-115.003-256-256-256-256 115.003-256 256 115.003 256 256 256z"
                                                                fill="#f34235"
                                                                fillRule="evenodd"
                                                            />

                                                            <path
                                                                d="m366.313 171.409h-220.626c-1.246 0-2.434.513-3.291 1.415-.863.909-1.311 2.123-1.246 3.369l11.593 223.69c.513 9.951 8.718 17.747 18.688 17.747h169.137c9.971 0 18.176-7.796 18.688-17.747l11.593-223.69c.065-1.246-.383-2.46-1.246-3.369-.856-.902-2.044-1.415-3.29-1.415zm-182.334 45.095c-.084-3.044 1.026-5.946 3.129-8.166s4.94-3.492 7.984-3.583c6.335-.13 11.593 4.842 11.775 11.126l4.213 157.024c.091 3.038-1.019 5.946-3.129 8.173-2.103 2.214-4.946 3.486-7.997 3.577h-.337c-2.928 0-5.7-1.11-7.848-3.148-2.213-2.103-3.486-4.94-3.57-7.978zm60.577 156.537v-157.044c0-6.316 5.135-11.451 11.444-11.451s11.444 5.135 11.444 11.451v157.044c0 6.322-5.135 11.464-11.444 11.464s-11.444-5.141-11.444-11.464zm79.245.474c-.084 3.051-1.357 5.888-3.57 7.991-2.148 2.038-4.92 3.148-7.848 3.148h-.357c-3.044-.091-5.881-1.363-7.978-3.583-2.11-2.226-3.22-5.128-3.129-8.179l4.213-156.998c.182-6.29 5.401-11.295 11.697-11.139h.078c3.044.091 5.881 1.363 7.984 3.583s3.213 5.122 3.129 8.166zm65.199-237.101v12.048h-266v-12.048c0-6.647 5.407-12.054 12.054-12.054h87.496c2.317 0 4.265-1.746 4.518-4.051 1.617-14.787 14.054-25.939 28.932-25.939s27.315 11.152 28.932 25.939c.253 2.304 2.2 4.051 4.518 4.051h87.496c6.647 0 12.054 5.407 12.054 12.054z"
                                                                fill="#fff"
                                                            />
                                                        </svg>
                                                    </div>
                                                </td>
                                            </tr>
                                        )
                                    )}
                                </tbody>
                            </table>
                        </div>

                        <section className="block-actions">
                            <button
                                className="btn btn-exit"
                                onClick={() =>
                                    navigate("/menu")
                                }
                            >
                                Salir
                            </button>

                            <button
                                className="btn btn-save pop-in"
                                onClick={onSaveWarehouse}
                            >
                                Confirmar
                            </button>
                        </section>
                    </div>
                )}
            </div>

            <ScanModal
                open={isModalOpen}
                title={
                    fromLocation
                        ? "Producto encontrado"
                        : "No existe"
                }
                onClose={closeModal}
            >
                {fromLocation ? (
                    <div className="modal-transfer-card">
                        {/* UBICACIÓN ORIGEN */}
                        <section
                            className={`block block-location ${
                                !fromLocation
                                    ? "empty"
                                    : ""
                            }`}
                        >
                            <div className="block-title">
                                Ubicación Origen
                            </div>

                            <div className="pills">
                                <button
                                    type="button"
                                    className="pill active"
                                >
                                    {fromLocation.code}
                                </button>
                            </div>
                        </section>

                        {/* PRODUCTO */}
                        <section
                            className={`block block-product
                                ${
                                    showProductEmpty
                                        ? "empty"
                                        : ""
                                }
                                ${
                                    showProductData
                                        ? "has-product"
                                        : ""
                                }
                            `}
                        >
                            {showProductData ? (
                                <>
                                    <div className="product-desc">
                                        {
                                            currentLine.description
                                        }
                                    </div>

                                    <div className="product-top">
                                        <div className="product-meta">
                                            <span className="label">
                                                Código del producto:
                                            </span>

                                            <span className="value">
                                                {
                                                    currentLine.sku
                                                }
                                            </span>
                                        </div>
                                    </div>
                                </>
                            ) : showProductEmpty ? (
                                <div className="scan-product-hint">
                                    LEA UN PRODUCTO
                                </div>
                            ) : (
                                <>
                                    <div className="product-desc"></div>

                                    <div className="product-top">
                                        <div className="product-meta">
                                            <span className="label">
                                                Código del producto:
                                            </span>

                                            <span className="value"></span>
                                        </div>
                                    </div>
                                </>
                            )}
                        </section>

                        {/* CANTIDAD */}
                        <section
                            className={`block ${
                                currentLine && !qty
                                    ? "ready"
                                    : ""
                            }`}
                        >
                            <div className="block-title">
                                Cantidad
                            </div>

                            <input
                                ref={qtyInputRef}
                                className="qty-input"
                                type="number"
                                value={qty}
                                onChange={(e) =>
                                    setQty(
                                        e.target.value
                                    )
                                }
                            />
                        </section>

                        <section className="block-actions">
                            <button
                                className="btn btn-exit"
                                onClick={closeModal}
                            >
                                Salir
                            </button>

                            {Number(qty) > 0 && (
                                <button
                                    className="btn btn-save pop-in"
                                    onClick={onSave}
                                >
                                    Guardar
                                </button>
                            )}
                        </section>
                    </div>
                ) : (
                    <div>
                        Producto no existe
                    </div>
                )}
            </ScanModal>

            {showDeleteModal && (
                <div className="wtDeleteModalOverlay">
                    <div className="wtDeleteModalBox">
                        <h3 className="wtDeleteModalTitle">
                            Eliminar línea
                        </h3>

                        <p className="wtDeleteModalText">
                            ¿Desea eliminar esta línea del traslado?
                        </p>

                        <div className="wtDeleteModalActions">
                            <button
                                className="wtDeleteBtnCancel"
                                onClick={() => {
                                    setShowDeleteModal(false);
                                    setDeleteLineId(null);
                                }}
                            >
                                Cerrar
                            </button>

                            <button
                                className="wtDeleteBtnConfirm"
                                onClick={confirmDeleteLine}
                            >
                                Confirmar
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}