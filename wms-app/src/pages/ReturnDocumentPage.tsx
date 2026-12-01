import {
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  Package,
  ScanLine
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState
} from "react";
import {
  useLocation,
  useNavigate,
  useParams
} from "react-router-dom";
import apiClient from "../services/apiClient";
import ScanModal from "../components/ScanModal.tsx";
import { useModal } from "../context/ModalContext";
import "../styles/InspectionDocumentPage.css";

type DocumentType = "CONDUCE" | "FACTURA";

type ReturnStatus =
  | "DESPACHADO"
  | "PARCIALMENTE DEVUELTO"
  | "COMPLETAMENTE DEVUELTO";

interface ReturnDocument {
  erp_id: string | number;
  tipo: DocumentType;
  numero: string;
  fecha: string | null;
  cliente: string;
  ubicacion: string;
  erp_referencia: string;
  return_status?: ReturnStatus;
}

interface ReturnLine {
  id: string;
  sku: string;
  description: string;
  quantity: number;
  returned_quantity: number;
  erp_uom_name: string | null;
}

interface LinesResponse {
  success: boolean;
  message?: string;
  document?: Partial<ReturnDocument>;
  lines: ReturnLine[];
}

interface ScanResponse {
  success: boolean;
  message?: string;
  data?: {
    sku: string;
    erp_sku: string;
  };
}

interface SaveResponse {
  success: boolean;
  message?: string;
  warning?: string | null;
  line?: ReturnLine;
  return_status?: ReturnStatus;
  return_summary?: {
    return_status: ReturnStatus;
  };
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

const normalizeCode = (value: unknown) =>
  String(value ?? "")
    .replace(/[\r\n]/g, "")
    .trim()
    .toUpperCase();

const getReturnVisualState = (
  returned: number,
  documentQuantity: number
) => {
  if (Number(returned) <= 0) {
    return "neutral";
  }

  return Number(returned) === Number(documentQuantity)
    ? "complete"
    : "partial";
};

const errorMessage = (
  error: unknown,
  fallback: string
) => {
  const err = error as {
    message?: string;
    response?: {
      data?: {
        message?: string;
      };
    };
  };

  return (
    err.response?.data?.message ??
    err.message ??
    fallback
  );
};

export default function ReturnDocumentPage() {
  const navigate = useNavigate();
  const location = useLocation();

  const {
    tipo: routeTipo,
    erpId: routeErpId
  } = useParams<{
    tipo: string;
    erpId: string;
  }>();

  const { openModal } = useModal();

  const navigationState = location.state as {
    guid?: string;
    tipo?: DocumentType;
    document?: ReturnDocument;
  } | null;

  const selectedDocument =
    navigationState?.document;

  const documentGuid = String(
    routeErpId ??
      navigationState?.guid ??
      selectedDocument?.erp_id ??
      ""
  ).trim();

  const documentType = String(
    routeTipo ??
      navigationState?.tipo ??
      selectedDocument?.tipo ??
      ""
  )
    .trim()
    .toUpperCase() as DocumentType;

  const [returnLines, setReturnLines] =
    useState<ReturnLine[]>([]);

  const [
    fetchedDocument,
    setFetchedDocument
  ] = useState<Partial<ReturnDocument> | null>(
    null
  );

  const [isLoading, setIsLoading] =
    useState(true);

  const [loadError, setLoadError] =
    useState<string | null>(null);

  const [retryKey, setRetryKey] =
    useState(0);

  const [selectedLine, setSelectedLine] =
    useState<ReturnLine | null>(null);

  const [
    isScanModalOpen,
    setIsScanModalOpen
  ] = useState(false);

  const [
    productConfirmed,
    setProductConfirmed
  ] = useState(false);

  const [
    confirmedErpSku,
    setConfirmedErpSku
  ] = useState("");

  const [manualCode, setManualCode] =
    useState("");

  const [qty, setQty] =
    useState("");

  const [scanError, setScanError] =
    useState<string | null>(null);

  const [isScanning, setIsScanning] =
    useState(false);

  const [isSaving, setIsSaving] =
    useState(false);

  const [
    isGeneratingReturnNote,
    setIsGeneratingReturnNote
  ] = useState(false);

  const scanBufferRef = useRef("");
  const lastScannerKeyTimeRef = useRef(0);
  const scanRequestBusyRef = useRef(false);
  const returnNoteBusyRef = useRef(false);

  const qtyInputRef =
    useRef<HTMLInputElement | null>(null);

  const productInputRef =
    useRef<HTMLInputElement | null>(null);

  const resetScannerBuffer = useCallback(
    () => {
      scanBufferRef.current = "";
      lastScannerKeyTimeRef.current = 0;
    },
    []
  );

  const showRedError = useCallback(
    (
      message: string,
      title = "❌ ERROR EN LA OPERACIÓN"
    ) => {
      openModal({
        title,
        message,
        buttonText: "Entendido",
        titleColor: "red"
      });
    },
    [openModal]
  );

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    async function fetchDocumentLines() {
      setIsLoading(true);
      setLoadError(null);
      setReturnLines([]);
      setFetchedDocument(null);
      setIsScanModalOpen(false);
      setSelectedLine(null);
      resetScannerBuffer();

      if (
        !UUID_PATTERN.test(documentGuid) ||
        !["CONDUCE", "FACTURA"].includes(documentType)
      ) {
        setLoadError(
          "El GUID o el tipo del documento no es válido."
        );
        setIsLoading(false);
        return;
      }

      try {
        const response =
          await apiClient.post<LinesResponse>(
            `/returns/${documentType.toLowerCase()}/${documentGuid}/lines/sync`,
            {},
            {
              signal: controller.signal
            }
          );

        if (cancelled) return;

        if (
          !response.data.success ||
          !Array.isArray(response.data.lines)
        ) {
          throw new Error(
            response.data.message ||
              "Respuesta inválida del backend."
          );
        }

        setReturnLines(response.data.lines);
        setFetchedDocument(
          response.data.document ?? null
        );
      } catch (error: unknown) {
        if (
          cancelled ||
          (error as { code?: string }).code ===
            "ERR_CANCELED"
        ) {
          return;
        }

        setLoadError(
          errorMessage(
            error,
            "No se pudieron cargar los productos para la devolución."
          )
        );
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void fetchDocumentLines();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    documentGuid,
    documentType,
    retryKey,
    resetScannerBuffer
  ]);

  const openLineModal = useCallback(
    (
      line: ReturnLine,
      verifiedErpSku = ""
    ) => {
      if (returnNoteBusyRef.current) {
        return;
      }

      setSelectedLine(line);
      setIsScanModalOpen(true);
      setProductConfirmed(
        Boolean(verifiedErpSku)
      );
      setConfirmedErpSku(
        verifiedErpSku
      );
      setManualCode("");
      setQty(
        String(line.returned_quantity ?? 0)
      );
      setScanError(null);
      resetScannerBuffer();
    },
    [resetScannerBuffer]
  );

  function closeScanModal() {
    if (isSaving || isScanning) {
      return;
    }

    setIsScanModalOpen(false);
    setSelectedLine(null);
    setProductConfirmed(false);
    setConfirmedErpSku("");
    setManualCode("");
    setQty("");
    setScanError(null);
    resetScannerBuffer();
  }

  const handleScannedCode = useCallback(
    async (rawCode: string) => {
      const scannedCode =
        normalizeCode(rawCode);

      if (
        !scannedCode ||
        scanRequestBusyRef.current ||
        isSaving ||
        returnNoteBusyRef.current
      ) {
        return;
      }

      scanRequestBusyRef.current = true;
      setIsScanning(true);
      setScanError(null);
      resetScannerBuffer();

      try {
        const response =
          await apiClient.post<ScanResponse>(
            "/inspection/scan",
            {
              code: scannedCode
            }
          );

        const result = response.data;

        if (
          !result.success ||
          !result.data?.erp_sku
        ) {
          setProductConfirmed(false);
          setConfirmedErpSku("");

          showRedError(
            result.message ||
              `No se encontró ningún producto para ${scannedCode}.`
          );

          return;
        }

        const erpSku = normalizeCode(
          result.data.erp_sku
        );

        const matches = returnLines.filter(
          line =>
            normalizeCode(line.sku) ===
            erpSku
        );

        if (!matches.length) {
          setProductConfirmed(false);
          setConfirmedErpSku("");

          showRedError(
            `Se encontró el producto ${result.data.sku} (${erpSku}), pero no existe en este documento.`
          );

          return;
        }

        if (
          isScanModalOpen &&
          selectedLine
        ) {
          if (
            !matches.some(
              line =>
                String(line.id) ===
                String(selectedLine.id)
            )
          ) {
            setProductConfirmed(false);
            setConfirmedErpSku("");

            showRedError(
              `El producto ${erpSku} no corresponde a la línea seleccionada (${selectedLine.sku}).`
            );

            return;
          }

          setProductConfirmed(true);
          setConfirmedErpSku(erpSku);
          setManualCode("");
          return;
        }

        if (matches.length > 1) {
          showRedError(
            `El producto ${erpSku} aparece en ${matches.length} líneas. Seleccione la línea y escanee de nuevo.`,
            "⚠️ PRODUCTO REPETIDO"
          );

          return;
        }

        openLineModal(
          matches[0],
          erpSku
        );
      } catch (error: unknown) {
        setProductConfirmed(false);
        setConfirmedErpSku("");

        showRedError(
          errorMessage(
            error,
            "No se pudo validar el producto."
          )
        );
      } finally {
        scanRequestBusyRef.current = false;
        setIsScanning(false);
      }
    },
    [
      returnLines,
      isScanModalOpen,
      selectedLine,
      isSaving,
      openLineModal,
      showRedError,
      resetScannerBuffer
    ]
  );

  useEffect(() => {
    if (isLoading || loadError) {
      return;
    }

    const handleKeyDown = (
      event: KeyboardEvent
    ) => {
      if (
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.isComposing
      ) {
        return;
      }

      const target =
        event.target as HTMLElement | null;

      if (
        target?.closest(
          'input, textarea, select, [contenteditable="true"], [role="textbox"]'
        )
      ) {
        resetScannerBuffer();
        return;
      }

      if (
        event.key === "Enter" ||
        event.key === "Tab"
      ) {
        const code =
          scanBufferRef.current;

        resetScannerBuffer();

        if (code.trim()) {
          event.preventDefault();
          void handleScannedCode(code);
        }

        return;
      }

      if (event.key.length === 1) {
        const now = Date.now();

        if (
          lastScannerKeyTimeRef.current &&
          now -
            lastScannerKeyTimeRef.current >
            300
        ) {
          scanBufferRef.current = "";
        }

        scanBufferRef.current +=
          event.key;

        lastScannerKeyTimeRef.current =
          now;
      }
    };

    window.addEventListener(
      "keydown",
      handleKeyDown
    );

    return () =>
      window.removeEventListener(
        "keydown",
        handleKeyDown
      );
  }, [
    isLoading,
    loadError,
    handleScannedCode,
    resetScannerBuffer
  ]);

  useEffect(() => {
    if (!isScanModalOpen) {
      return;
    }

    if (productConfirmed) {
      qtyInputRef.current?.focus();
      qtyInputRef.current?.select();
    } else {
      productInputRef.current?.focus();
    }
  }, [
    isScanModalOpen,
    productConfirmed
  ]);

  async function confirmReturnLine() {
    if (
      isSaving ||
      isScanning ||
      returnNoteBusyRef.current
    ) {
      return;
    }

    if (
      !selectedLine ||
      !productConfirmed ||
      !confirmedErpSku
    ) {
      setScanError(
        "Primero debe escanear y confirmar el producto devuelto."
      );
      return;
    }

    const quantity = qty.trim();

    if (
      !/^\d+(?:\.\d{1,4})?$/.test(
        quantity
      ) ||
      Number(quantity) >
        99999999999999
    ) {
      setScanError(
        "La cantidad debe ser mayor o igual a cero y tener hasta 4 decimales."
      );
      return;
    }

    if (
      Number(quantity) >
      Number(selectedLine.quantity)
    ) {
      openModal({
        title:
          "❌ CANTIDAD DEVUELTA INVÁLIDA",
        message:
          `La cantidad devuelta (${quantity}) no puede ser mayor que la cantidad del documento (${selectedLine.quantity}).`,
        buttonText: "Entendido",
        titleColor: "red"
      });
      return;
    }

    setIsSaving(true);
    setScanError(null);

    try {
      const response =
        await apiClient.patch<SaveResponse>(
          `/returns/${documentType.toLowerCase()}/${documentGuid}/lines/${selectedLine.id}`,
          {
            scanned_code:
              confirmedErpSku,
            returned_quantity:
              quantity
          }
        );

      if (
        !response.data.success ||
        !response.data.line
      ) {
        throw new Error(
          response.data.message ||
            "No se pudo guardar la devolución."
        );
      }

      const updatedLine =
        response.data.line;

      setReturnLines(
        previous =>
          previous.map(
            line =>
              String(line.id) ===
              String(updatedLine.id)
                ? {
                    ...line,
                    ...updatedLine
                  }
                : line
          )
      );

      const returnStatus =
        response.data.return_status ??
        response.data.return_summary
          ?.return_status;

      if (returnStatus) {
        setFetchedDocument(
          previous => ({
            ...(previous ?? {}),
            return_status:
              returnStatus
          })
        );
      }

      if (response.data.warning) {
        console.warn(
          response.data.warning
        );
      }

      setIsScanModalOpen(false);
      setSelectedLine(null);
      setProductConfirmed(false);
      setConfirmedErpSku("");
      setManualCode("");
      setQty("");
      resetScannerBuffer();
    } catch (error: unknown) {
      setScanError(
        errorMessage(
          error,
          "No se pudo guardar la cantidad devuelta."
        )
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function generateReturnNotePdf() {
    if (
      returnNoteBusyRef.current ||
      isSaving ||
      isScanning
    ) {
      return;
    }

    if (
      !returnLines.some(
        line =>
          Number(
            line.returned_quantity
          ) > 0
      )
    ) {
      openModal({
        title: "⚠️ SIN DEVOLUCIONES",
        message:
          "Confirma primero la cantidad devuelta de al menos un producto.",
        buttonText: "Entendido"
      });
      return;
    }

    returnNoteBusyRef.current = true;
    setIsGeneratingReturnNote(true);

    try {
      const response =
        await apiClient.post<Blob>(
          `/returns/${documentType.toLowerCase()}/${documentGuid}/notes`,
          {},
          {
            responseType: "blob"
          }
        );

      const pdf = new Blob(
        [response.data],
        {
          type: "application/pdf"
        }
      );

      const url =
        window.URL.createObjectURL(pdf);

      const link =
        document.createElement("a");

      const noteId =
        response.headers?.[
          "x-return-note-id"
        ];

      link.href = url;
      link.download =
        `nota_devolucion_${noteId || documentGuid}.pdf`;

      document.body.appendChild(link);
      link.click();
      link.remove();

      window.setTimeout(
        () => {
          window.URL.revokeObjectURL(
            url
          );
        },
        1000
      );

      openModal({
        title:
          "NOTA DE DEVOLUCIÓN GENERADA",
        message:
          `La nota ${noteId ? `ND-${noteId}` : ""} se descargó en PDF.`,
        buttonText: "Entendido",
        titleColor: "green"
      });
    } catch (error: unknown) {
      let message = errorMessage(
        error,
        "No se pudo generar la nota de devolución."
      );

      const responseData = (
        error as {
          response?: {
            data?: unknown;
          };
        }
      ).response?.data;

      // Con responseType "blob", Axios también entrega
      // los errores JSON como Blob.
      if (responseData instanceof Blob) {
        try {
          const parsed = JSON.parse(
            await responseData.text()
          ) as {
            message?: string;
          };

          message =
            parsed.message ||
            message;
        } catch {
          // Conservar el mensaje original.
        }
      }

      openModal({
        title:
          "❌ ERROR GENERANDO NOTA",
        message,
        buttonText: "Entendido",
        titleColor: "red"
      });
    } finally {
      returnNoteBusyRef.current =
        false;

      setIsGeneratingReturnNote(
        false
      );
    }
  }

  const doc = {
    ...selectedDocument,
    ...fetchedDocument
  };

  const documentStatus:
    ReturnStatus =
    doc.return_status ??
    "DESPACHADO";

  const documentNumber =
    doc.numero ||
    `Documento ${documentGuid}`;

  const documentDate =
    doc.fecha
      ? String(doc.fecha).slice(
          0,
          10
        )
      : "-";

  const statusClass =
    documentStatus ===
    "COMPLETAMENTE DEVUELTO"
      ? "aprobado"
      : "pendiente";

  if (isLoading) {
    return (
      <div className="inspection-document-page return-document-page">
        <section
          className="inspection-document-table-card"
          style={{
            padding: 28
          }}
        >
          <h2>
            Cargando productos del documento...
          </h2>
          <p>
            Consultando Adm Cloud y sincronizando
            los productos disponibles para devolución.
          </p>
        </section>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="inspection-document-page return-document-page">
        <section
          className="inspection-document-table-card"
          style={{
            padding: 28
          }}
        >
          <h2>
            No se pudo cargar la devolución
          </h2>
          <p role="alert">
            {loadError}
          </p>
          <div
            style={{
              display: "flex",
              gap: 10,
              marginTop: 16
            }}
          >
            <button
              type="button"
              className="inspection-document-back-button"
              onClick={() =>
                setRetryKey(
                  value =>
                    value + 1
                )
              }
            >
              Reintentar
            </button>
            <button
              type="button"
              className="inspection-document-back-button"
              onClick={() =>
                navigate(
                  "/returns"
                )
              }
            >
              Volver
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="inspection-document-page return-document-page">
      <style>
        {`
          .inspection-document-table-row.inspection-document-row-partial > td {
            background-color: #fff7d6 !important;
          }

          .inspection-document-row-partial
          .inspection-document-inspected-value {
            color: #92400e;
            font-weight: 700;
          }
        `}
      </style>

      <section className="inspection-document-toolbar">
        <div className="inspection-document-heading">
          <div className="inspection-document-heading-icon">
            <ClipboardCheck
              size={27}
              strokeWidth={2}
            />
          </div>
          <div className="inspection-document-heading-content">
            <h1 className="inspection-document-title">
              {documentNumber}
            </h1>
            <p className="inspection-document-subtitle">
              {doc.cliente ||
                "Cliente no disponible"}
            </p>
          </div>
        </div>

        <div className="inspection-document-summary">
          <div className="inspection-document-summary-item">
            <span className="inspection-document-summary-label">
              Tipo
            </span>
            <span
              className={`inspection-document-type-pill inspection-document-type-${documentType.toLowerCase()}`}
            >
              {documentType ===
              "CONDUCE"
                ? "Conduce"
                : "Factura"}
            </span>
          </div>

          <div className="inspection-document-summary-item">
            <span className="inspection-document-summary-label">
              Referencia
            </span>
            <span className="inspection-document-summary-value inspection-document-summary-mono">
              {doc.erp_referencia ||
                "-"}
            </span>
          </div>

          <div className="inspection-document-summary-item">
            <span className="inspection-document-summary-label">
              Fecha
            </span>
            <span className="inspection-document-summary-value">
              {documentDate}
            </span>
          </div>

          <div className="inspection-document-summary-item">
            <span className="inspection-document-summary-label">
              Ubicación
            </span>
            <span className="inspection-document-summary-value">
              {doc.ubicacion ||
                "-"}
            </span>
          </div>

          <div className="inspection-document-summary-item">
            <span className="inspection-document-summary-label">
              Estado de devolución
            </span>
            <span
              className={`inspection-document-status-pill inspection-document-status-${statusClass}`}
            >
              {documentStatus ===
              "COMPLETAMENTE DEVUELTO" ? (
                <CheckCircle2
                  size={14}
                />
              ) : documentStatus ===
                "PARCIALMENTE DEVUELTO" ? (
                <Clock3
                  size={14}
                />
              ) : (
                <Package
                  size={14}
                />
              )}
              <span>
                {documentStatus.charAt(
                  0
                ) +
                  documentStatus
                    .slice(1)
                    .toLowerCase()}
              </span>
            </span>
          </div>
        </div>

        <div className="inspection-document-actions">
          <button
            type="button"
            className="inspection-document-back-button"
            onClick={() =>
              navigate(
                "/returns"
              )
            }
          >
            <ArrowLeft
              size={18}
              strokeWidth={2.2}
            />
            <span>
              Volver
            </span>
          </button>
        </div>
      </section>

      <section className="inspection-document-table-card">
        <div className="inspection-document-table-header">
          <div>
            <h2 className="inspection-document-table-title">
              Productos
            </h2>
            <p className="inspection-document-table-subtitle">
              Escanee el producto devuelto o seleccione
              una línea para registrar la cantidad devuelta.
            </p>
          </div>

          <div className="inspection-document-line-count">
            {returnLines.length}{" "}
            {returnLines.length === 1
              ? "línea"
              : "líneas"}
          </div>
        </div>

        <div className="inspection-document-table-container">
          <table className="inspection-document-table">
            <thead>
              <tr>
                <th>No.</th>
                <th>Código</th>
                <th>Descripción</th>
                <th>Cantidad</th>
                <th>Devuelta</th>
              </tr>
            </thead>
            <tbody>
              {returnLines.length === 0 && (
                <tr>
                  <td
                    colSpan={5}
                    style={{
                      textAlign: "center",
                      padding: 24
                    }}
                  >
                    Este documento no tiene productos disponibles.
                  </td>
                </tr>
              )}

              {returnLines.map(
                (
                  line,
                  index
                ) => {
                  const visualState =
                    getReturnVisualState(
                      line.returned_quantity,
                      line.quantity
                    );

                  return (
                    <tr
                      key={line.id}
                      className={`inspection-document-table-row inspection-document-row-${visualState}`}
                      tabIndex={0}
                      role="button"
                      aria-label={`Devolver producto ${line.sku}`}
                      onClick={() =>
                        openLineModal(
                          line
                        )
                      }
                      onKeyDown={event => {
                        if (
                          (event.key ===
                            "Enter" ||
                            event.key ===
                              " ") &&
                          !scanBufferRef.current.trim()
                        ) {
                          event.preventDefault();
                          openLineModal(
                            line
                          );
                        }
                      }}
                    >
                      <td
                        data-label="No."
                        className="inspection-document-line-number"
                      >
                        {index + 1}
                      </td>
                      <td
                        data-label="Código"
                        className="inspection-document-product-code"
                      >
                        <div className="inspection-document-product-code-wrapper">
                          <Package
                            size={15}
                            strokeWidth={2}
                          />
                          <span className="inspection-document-product-code-wrapper-sku">
                            {line.sku}
                          </span>
                        </div>
                      </td>
                      <td
                        data-label="Descripción"
                        className="inspection-document-description"
                      >
                        {line.description}
                      </td>
                      <td
                        data-label="Cantidad"
                        className="inspection-document-quantity"
                      >
                        {line.quantity}
                      </td>
                      <td
                        data-label="Devuelta"
                        className={`inspection-document-quantity inspection-document-quantity-${visualState}`}
                      >
                        <span className="inspection-document-inspected-value">
                          {visualState ===
                            "complete" && (
                            <CheckCircle2
                              size={16}
                              strokeWidth={2.5}
                              aria-hidden="true"
                            />
                          )}
                          {line.returned_quantity}
                        </span>
                      </td>
                    </tr>
                  );
                }
              )}
            </tbody>
          </table>
        </div>
      </section>

      {!isScanModalOpen && (
        <div className="return-document-bottom-action">
          <button
            type="button"
            className="return-document-bottom-button"
            disabled={
              isGeneratingReturnNote ||
              isSaving ||
              isScanning
            }
            onClick={() =>
              void generateReturnNotePdf()
            }
          >
            <CheckCircle2
              size={22}
              strokeWidth={2.25}
              aria-hidden="true"
            />
            <span>
              {isGeneratingReturnNote
                ? "Generando nota de devolución..."
                : "Generar nota de devolución"}
            </span>
          </button>
        </div>
      )}

      <ScanModal
        open={
          isScanModalOpen
        }
        onClose={
          closeScanModal
        }
      >
        {selectedLine && (
          <div className="inspection-scan-modal">
            <div className="inspection-scan-modal-title">
              <ScanLine
                size={24}
              />
              <div>
                <h2>
                  Confirmar devolución
                </h2>
                <p>
                  Lea el producto y confirme la cantidad
                  que está devolviendo el cliente.
                </p>
              </div>
            </div>

            <section
              className={`inspection-scan-yellow-panel ${
                productConfirmed
                  ? "inspection-scan-green-panel"
                  : ""
              }`}
            >
              <span className="inspection-scan-label">
                {productConfirmed
                  ? "✅ Producto confirmado"
                  : "📡 Lea el producto devuelto"}
              </span>

              <div className="inspection-scan-product-name">
                {selectedLine.description}
              </div>

              <div className="inspection-scan-product-sku">
                ERP SKU:{" "}
                {selectedLine.sku}
              </div>

              <div className="inspection-scan-confirm-state">
                {productConfirmed
                  ? "Producto devuelto verificado correctamente"
                  : "Pendiente de confirmar con el escáner"}
              </div>

              {!productConfirmed && (
                <div className="inspection-scan-manual-row">
                  <input
                    ref={
                      productInputRef
                    }
                    type="text"
                    value={
                      manualCode
                    }
                    placeholder="Escanee SKU WMS o código de barras"
                    aria-label="Código del producto devuelto"
                    disabled={
                      isSaving ||
                      isScanning
                    }
                    onChange={
                      event =>
                        setManualCode(
                          event.target.value
                        )
                    }
                    onFocus={
                      resetScannerBuffer
                    }
                    onKeyDown={
                      event => {
                        if (
                          (event.key ===
                            "Enter" ||
                            event.key ===
                              "Tab") &&
                          event.currentTarget.value.trim()
                        ) {
                          event.preventDefault();
                          void handleScannedCode(
                            event.currentTarget.value
                          );
                        }
                      }
                    }
                  />

                  <button
                    type="button"
                    disabled={
                      isSaving ||
                      isScanning ||
                      !manualCode.trim()
                    }
                    onClick={() =>
                      void handleScannedCode(
                        manualCode
                      )
                    }
                  >
                    {isScanning
                      ? "Buscando..."
                      : "Validar"}
                  </button>
                </div>
              )}
            </section>

            <section
              className={`inspection-scan-yellow-panel ${
                getReturnVisualState(
                  Number(qty),
                  selectedLine.quantity
                ) === "complete"
                  ? "inspection-scan-qty-complete"
                  : ""
              }`}
            >
              <span className="inspection-scan-label">
                {getReturnVisualState(
                  Number(qty),
                  selectedLine.quantity
                ) === "complete"
                  ? "✅ Cantidad completa"
                  : "🔢 Ingrese la cantidad devuelta"}
              </span>

              <div className="inspection-scan-qty-row">
                <input
                  ref={
                    qtyInputRef
                  }
                  type="number"
                  min="0"
                  step="0.0001"
                  value={qty}
                  disabled={
                    !productConfirmed ||
                    isSaving ||
                    isScanning
                  }
                  aria-label="Cantidad devuelta"
                  onChange={
                    event => {
                      const nextValue =
                        event.target.value;

                      if (
                        nextValue === ""
                      ) {
                        setQty("");
                        setScanError(null);
                        return;
                      }

                      const nextNumber =
                        Number(nextValue);

                      if (
                        !Number.isFinite(
                          nextNumber
                        ) ||
                        nextNumber < 0
                      ) {
                        return;
                      }

                      setQty(nextValue);
                      setScanError(null);
                    }
                  }
                  onFocus={
                    resetScannerBuffer
                  }
                  onKeyDown={
                    event => {
                      if (
                        event.key ===
                          "Enter" &&
                        productConfirmed
                      ) {
                        event.preventDefault();
                        void confirmReturnLine();
                      }
                    }
                  }
                />

                <div className="inspection-scan-expected">
                  <span>
                    Cantidad del documento
                  </span>
                  <strong>
                    {selectedLine.quantity}
                  </strong>
                  <small>
                    {selectedLine.erp_uom_name ??
                      "unidades"}
                  </small>
                </div>
              </div>

              {getReturnVisualState(
                Number(qty),
                selectedLine.quantity
              ) === "complete" && (
                <p className="inspection-scan-qty-success">
                  <CheckCircle2
                    size={16}
                    aria-hidden="true"
                  />{" "}
                  Cantidad devuelta lista para confirmar.
                </p>
              )}

              <p className="inspection-scan-helper">
                Puede devolver una cantidad menor
                a la cantidad original del documento.
              </p>
            </section>

            {scanError && (
              <p
                className="inspection-scan-error"
                role="alert"
              >
                {scanError}
              </p>
            )}

            <div className="inspection-scan-actions">
              <button
                type="button"
                className="inspection-scan-cancel"
                disabled={
                  isSaving ||
                  isScanning
                }
                onClick={
                  closeScanModal
                }
              >
                Salir
              </button>

              <button
                type="button"
                className="inspection-scan-save"
                disabled={
                  isSaving ||
                  isScanning ||
                  !productConfirmed ||
                  qty.trim() === ""
                }
                onClick={() =>
                  void confirmReturnLine()
                }
              >
                {isSaving
                  ? "Guardando devolución..."
                  : "Confirmar devolución"}
              </button>
            </div>
          </div>
        )}
      </ScanModal>
    </div>
  );
}