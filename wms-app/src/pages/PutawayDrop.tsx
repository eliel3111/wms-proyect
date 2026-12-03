import { useEffect, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import "../styles/Putaway.css";
import apiClient from "../services/apiClient";
import { useModal } from "../context/ModalContext";
import { LoadingScreen } from "../components/LoadingScreen.tsx";

/* =======================
   TYPES
======================= */

type Location = {
  id: number;
  code: string;
};

/*type ScannedProduct = {
  id: number;
  sku: string;
  description: string;
  uom?: string;
};

type ProductLocation = {
  location_id: number;
  location_code: string;
  qty_available: number;
};*/

type PendingPutawayLine = {
  id: string;
  sku: string;
  description: string;
  uom: string | null;
  picked_qty: string;
  put_qty: string;
  pending_qty: string;
  barcode: string | null;
};

/* =======================
   COMPONENT
======================= */

export default function PutawayPickPage() {
  const navigate = useNavigate();
  const { openModal } = useModal();
  const { closeModal } = useModal();

  const [loading, setLoading] = useState(true);

  // Bloqueo inmediato del segundo envío y estado visual del botón.
  const savingRef = useRef(false);
  const [isSaving, setIsSaving] = useState(false);

  const [pendingLines, setPendingLines] =
    useState<PendingPutawayLine[]>([]);
  const pendingLinesRef = useRef<PendingPutawayLine[]>([]);

  const [sessionId, setSessionId] = useState<number | null>(null);
  const [currentLine, setCurrentLine] =
    useState<PendingPutawayLine | null>(null);
  const [putLocation, setPutLocation] =
    useState<Location | null>(null);

  const putLocationRef = useRef<Location | null>(null);
  const qtyInputRef = useRef<HTMLInputElement | null>(null);
  const scanBuffer = useRef<string>("");
  const currentLineRef = useRef<PendingPutawayLine | null>(null);

  const [qty, setQty] = useState<string>("");
  const qtyRef = useRef<string>("");

  useEffect(() => {
    pendingLinesRef.current = pendingLines;
  }, [pendingLines]);

  useEffect(() => {
    currentLineRef.current = currentLine;
  }, [currentLine]);

  useEffect(() => {
    putLocationRef.current = putLocation;
  }, [putLocation]);

  useEffect(() => {
    qtyRef.current = qty;
  }, [qty]);

  /* =======================
     ACTIONS
  ======================= */

  useEffect(() => {
    loadPendingPutaway();
  }, []);

  // Escucha las lecturas del escáner.
  useEffect(() => {
    async function handleKeyDown(e: KeyboardEvent) {
      // Mientras se confirma el drop, no procesar nuevas lecturas.
      if (savingRef.current) {
        scanBuffer.current = "";
        return;
      }

      const target = e.target as HTMLElement;

      const isEndKey =
        e.key === "Enter" ||
        e.key === "NumpadEnter" ||
        e.key === "Tab";

      console.log("⌨️ SCANNER EVENT:", {
        key: e.key,
        target: target.tagName,
        inputFocused: target === qtyInputRef.current,
        buffer: scanBuffer.current,
        location: putLocationRef.current?.code ?? null,
        product: currentLineRef.current?.sku ?? null,
      });

      // Ignorar escritura manual en inputs.
      if (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable
      ) {
        console.log(
          "⚠️ SCANNER IGNORADO POR FOCO EN:",
          target.tagName
        );

        scanBuffer.current = "";
        return;
      }

      // Acumular caracteres escaneados.
      if (!isEndKey) {
        if (e.key.length === 1) {
          scanBuffer.current += e.key;
        }

        return;
      }

      e.preventDefault();

      const scannedValue = scanBuffer.current
        .replace(/[\r\n]+/g, "")
        .trim()
        .toUpperCase();

      scanBuffer.current = "";

      console.log("📡 CÓDIGO ESCANEADO:", scannedValue);

      if (!scannedValue) {
        console.log("⚠️ SCANNER BUFFER VACÍO");
        return;
      }

      try {
        // Buscar primero el producto entre las líneas pendientes.
        const foundLine = pendingLinesRef.current.find(
          (line) =>
            line.barcode?.trim().toUpperCase() ===
              scannedValue ||
            line.sku?.trim().toUpperCase() ===
              scannedValue
        );

        console.log(
          "\x1b[44m\x1b[37m 📦 VALIDANDO PRODUCTO PUTAWAY \x1b[0m"
        );

        console.log({
          scannedValue,
          foundLine: foundLine ?? null,
          currentLocation: putLocationRef.current,
          pendingLinesCount: pendingLinesRef.current.length,
          pendingProducts: pendingLinesRef.current.map(
            (line) => line.sku
          ),
        });

        if (foundLine) {
          console.log(
            "✅ PRODUCTO ENCONTRADO EN PUTAWAY:",
            foundLine
          );

          if (!putLocationRef.current) {
            openModal({
              title: "⚠️ UBICACIÓN REQUERIDA",
              message:
                "Primero debe escanear una ubicación de destino.",
              buttonText: "Entendido",
              titleColor: "#d97706",
            });

            return;
          }

          if (Number(foundLine.pending_qty) <= 0) {
            openModal({
              title: "⚠️ SIN CANTIDAD PENDIENTE",
              message:
                "Este producto no tiene unidades pendientes de ubicar.",
              buttonText: "Entendido",
              titleColor: "#d97706",
            });

            return;
          }

          setCurrentLine(foundLine);
          currentLineRef.current = foundLine;

          setQty("");
          qtyRef.current = "";

          qtyInputRef.current?.blur();
          return;
        }

        // Si no era un producto, verificar si es una ubicación.
        console.log(
          "🔍 NO COINCIDE CON PRODUCTO. VERIFICANDO UBICACIÓN:",
          scannedValue
        );

        let location = null;

        try {
          const result = await verifyPutawayLocation(
            scannedValue
          );

          console.log(
            "📍 RESPUESTA BACKEND LOCATION:",
            result
          );

          location = result?.location ?? null;
        } catch (locationError: any) {
          console.log(
            "⚠️ ERROR VERIFICANDO UBICACIÓN:",
            locationError?.response?.data ||
              locationError
          );

          const status =
            locationError?.response?.status;

          if (status !== 400 && status !== 404) {
            openModal({
              title: "❌ ERROR DE VERIFICACIÓN",
              message:
                "No se pudo verificar el código escaneado. Intente nuevamente.",
              buttonText: "Entendido",
              titleColor: "red",
            });

            return;
          }
        }

        if (location) {
          console.log(
            "✅ UBICACIÓN VÁLIDA:",
            location
          );

          setPutLocation(location);
          putLocationRef.current = location;

          setCurrentLine(null);
          currentLineRef.current = null;

          setQty("");
          qtyRef.current = "";

          closeModal();
          return;
        }

        console.log(
          "\x1b[43m\x1b[30m ⚠️ CÓDIGO NO ENCONTRADO EN PUTAWAY \x1b[0m"
        );

        console.log({
          scannedValue,
          productFound: false,
          validLocation: false,
          currentLocation:
            putLocationRef.current?.code ?? null,
        });

        openModal({
          title: "UBICACION O PRODUCTO NO VALIDO",
          message:
            "Este producto no está en el Putaway o el código no corresponde a una ubicación válida.",
          buttonText: "Entendido",
          titleColor: "warning",
        });

        return;
      } catch (error) {
        console.error(
          "❌ ERROR PROCESANDO SCANNER:",
          error
        );

        openModal({
          title: "❌ ERROR DE ESCANEO",
          message:
            "Ocurrió un error procesando el código escaneado.",
          buttonText: "Entendido",
          titleColor: "red",
        });
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  function onExit() {
    navigate("/putaway");
  }

  async function verifyPutawayLocation(
    scannedValue: string
  ) {
    console.log("Buscando location...");

    const response = await apiClient.post(
      "/putaway/scan-putaway-location",
      { code: scannedValue }
    );

    return response.data;
  }

  async function onSave() {
    // El ref bloquea otro clic antes del siguiente render.
    if (savingRef.current) return;

    if (!currentLine || !putLocation) return;

    const qtyNumber = Number(qty);

    if (
      !qty ||
      !Number.isInteger(qtyNumber) ||
      qtyNumber <= 0
    ) {
      openModal({
        title: "Cantidad inválida",
        message: "Ingrese una cantidad válida.",
      });

      return;
    }

    savingRef.current = true;
    setIsSaving(true);

    try {
      if (!sessionId) {
        throw new Error("No hay sesión activa");
      }

      if (!currentLine?.id) {
        throw new Error(
          "No hay producto seleccionado"
        );
      }

      if (!putLocation?.code) {
        throw new Error(
          "No hay ubicación seleccionada"
        );
      }

      const payload = {
        putaway_session_id: sessionId,
        product_id: currentLine.sku,
        to_location_code: putLocation.code,
        qty: qtyNumber,
      };

      const result = await dropPutaway(payload);

      console.log("PUTAWAY DROP OK:", result);

      setQty("");
      qtyRef.current = "";

      setCurrentLine(null);
      currentLineRef.current = null;

      setPutLocation(null);
      putLocationRef.current = null;

      await loadPendingPutaway();

      openModal({
        title: "PUTAWAY REGISTRADO",
        message:
          "El Putaway se registró correctamente.",
        buttonText: "Entendido",
        titleColor: "green",
      });
    } catch (error) {
      console.error(
        "❌ ERROR GUARDANDO PUTAWAY DROP:",
        error
      );

      openModal({
        title: "Error",
        message:
          "No se pudo guardar el putaway.",
      });
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  async function loadPendingPutaway() {
    try {
      setLoading(true);

      const response = await apiClient.get(
        "/putaway/pending"
      );

      const result = response.data;

      if (!result.success) {
        throw new Error(
          result.message ||
            "Error cargando pendientes"
        );
      }

      console.log(result.data);

      setPendingLines(result.data);
      setSessionId(Number(result.sessionId));
    } catch (err: any) {
      console.error(
        "Error cargando putaway pendientes:",
        err
      );
    } finally {
      setLoading(false);
    }
  }

  async function dropPutaway(payload: {
    putaway_session_id: number;
    product_id: string;
    to_location_code: string;
    qty: number;
  }) {
    const response = await apiClient.post(
      "/putaway/drop",
      payload
    );

    return response.data;
  }

  function onQtyChange(value: string) {
    if (value === "") {
      setQty("");
      return;
    }

    const num = Number(value);

    if (isNaN(num) || num < 0) return;

    console.log(currentLine);

    if (!currentLine || !putLocation) return;

    const qty_available = pendingLines
      .filter(
        (line) =>
          line.sku === currentLine.sku
      )
      .reduce((sum, line) => {
        return sum + Number(line.picked_qty);
      }, 0);

    if (num > qty_available) {
      setQty(
        String(Math.trunc(qty_available))
      );

      openModal({
        title:
          "Cantidad mayor que la recibida",
        message:
          "Está eligiendo una cantidad mayor que la disponible en recepción.",
      });
    } else {
      setQty(value);
    }
  }

  /* =======================
     UI
  ======================= */

  const showProductEmpty =
    putLocation && !currentLine;

  if (loading) return <LoadingScreen />;

  return (
    <div className="putaway-page">
      <div className="putaway-card">
        {/* UBICACIÓN DESTINO */}
        <section
          className={`block block-location ${
            !putLocation ? "empty" : ""
          }`}
        >
          {putLocation ? (
            <>
              <div className="block-title">
                Ubicación destino
              </div>

              <div className="pills">
                <button
                  type="button"
                  className="pill active"
                >
                  {putLocation.code}
                </button>
              </div>
            </>
          ) : (
            <div className="scan-product-hint">
              LEA UNA UBICACIÓN DE ALMACÉN
            </div>
          )}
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
              currentLine
                ? "has-product"
                : ""
            }
          `}
        >
          {showProductEmpty ? (
            <div className="scan-product-hint">
              LEA UN PRODUCTO
            </div>
          ) : (
            <>
              <div className="product-desc">
                {currentLine
                  ? currentLine.description
                  : ""}
              </div>

              <div className="product-top">
                <div className="product-meta">
                  <span className="label">
                    Código del producto:
                  </span>

                  <span className="value">
                    {currentLine?.sku ?? ""}
                  </span>
                </div>
              </div>
            </>
          )}
        </section>

        {/* CANTIDAD */}
        <section
          className={`block block-qty ${
            currentLine &&
            putLocation &&
            !qty
              ? "ready"
              : ""
          }`}
        >
          <div className="block-title">
            Cantidad
          </div>

          <div className="qty-row">
            <input
              ref={qtyInputRef}
              className="qty-input"
              type="number"
              inputMode="numeric"
              step="1"
              placeholder="0"
              value={qty}
              onChange={(e) =>
                onQtyChange(e.target.value)
              }
              onFocus={(e) => {
                scanBuffer.current = "";
                e.target.select();
              }}
            />
          </div>

          <div className="helper">
            Usa el teclado numérico para
            escribir rápido.
          </div>
        </section>

        {/* BOTONES */}
        <section className="block block-actions">
          <button
            type="button"
            className="btn btn-exit"
            onClick={onExit}
            disabled={isSaving}
          >
            Salir
          </button>

          {Number.isInteger(Number(qty)) &&
            Number(qty) > 0 && (
              <button
                type="button"
                className="btn btn-save pop-in"
                onClick={onSave}
                disabled={isSaving}
                aria-busy={isSaving}
                style={
                  isSaving
                    ? {
                        cursor: "wait",
                        opacity: 0.65,
                      }
                    : undefined
                }
              >
                {isSaving
                  ? "Guardando..."
                  : "Guardar"}
              </button>
            )}
        </section>

        {/* PRODUCTOS PENDIENTES */}
        {pendingLines.length > 0 && (
          <>
            <div className="putaway-subtitle">
              <div>
                Productos pendientes por ubicar
              </div>
            </div>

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
                  {pendingLines.map((line) => (
                    <tr key={line.id}>
                      <td>{line.sku}</td>
                      <td>{line.description}</td>
                      <td>
                        {Number(
                          line.pending_qty
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}