// src/pages/ReturnsPage.tsx
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Search,
  SearchX,
  Truck,
} from "lucide-react";

import apiClient from "../services/apiClient.ts";
import "../styles/InspectionPage.css";

type ReturnStatus =
  | "DESPACHADO"
  | "DEVUELTO_PARCIALMENTE"
  | "DEVUELTO_COMPLETAMENTE";

type ReturnDocumentType = "CONDUCE" | "FACTURA";

interface ReturnDocument {
  id: string | number;
  note_id?: string;
  erp_id: string | number;
  tipo: ReturnDocumentType;
  numero: string;
  fecha: string | null;
  cliente: string;
  ubicacion: string;
  erp_referencia: string;
  devolucion_status: ReturnStatus;
}

interface BackendReturnDocument {
  id: string | number;
  note_id?: string;
  erp_id: string | number;
  tipo: ReturnDocumentType;
  numero: string;
  fecha: string | null;
  cliente: string;
  ubicacion: string;
  erp_referencia: string;
  devolucion_status?: string;
  return_status?: string;
  inspeccion_status?: string;
  status?: string;
}

interface RecentNotesResponse {
  success: boolean;
  message?: string;
  data?: {
    documents: BackendReturnDocument[];
  };
}

const PAGE_SIZE = 10;
const SEARCH_DELAY = 400;
const SCANNER_GAP_MS = 120;
const SCANNER_MIN_LENGTH = 4;

function getDocumentDateTime(
  fecha: string | null
): number {
  if (!fecha) {
    return Number.POSITIVE_INFINITY;
  }

  const cleanDate = fecha.trim();

  const ddMmYyyy = cleanDate.match(
    /^(\d{2})\/(\d{2})\/(\d{4})$/
  );

  if (ddMmYyyy) {
    const [, day, month, year] = ddMmYyyy;

    return new Date(
      Number(year),
      Number(month) - 1,
      Number(day)
    ).getTime();
  }

  const parsedDate = new Date(cleanDate).getTime();

  return Number.isNaN(parsedDate)
    ? Number.POSITIVE_INFINITY
    : parsedDate;
}

function sortDocuments(
  documents: ReturnDocument[]
): ReturnDocument[] {
  return [...documents].sort((a, b) => {
    const dateA = getDocumentDateTime(a.fecha);
    const dateB = getDocumentDateTime(b.fecha);

    if (dateA === dateB) {
      return Number(a.id) - Number(b.id);
    }

    return dateA - dateB;
  });
}

function normalizeReturnStatus(
  document: BackendReturnDocument
): ReturnStatus {
  const rawStatus = String(
    document.devolucion_status ??
      document.return_status ??
      document.inspeccion_status ??
      document.status ??
      ""
  )
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");

  if (rawStatus === "DESPACHADO") {
    return "DESPACHADO";
  }

  if (
    rawStatus === "DEVUELTO_PARCIALMENTE" ||
    rawStatus === "DEVUELTO_PARTIALMENTE" ||
    rawStatus === "PARCIALMENTE_DEVUELTO"
  ) {
    return "DEVUELTO_PARCIALMENTE";
  }

  if (
    rawStatus === "DEVUELTO_COMPLETAMENTE" ||
    rawStatus === "COMPLETAMENTE_DEVUELTO"
  ) {
    return "DEVUELTO_COMPLETAMENTE";
  }

  return "DESPACHADO";
}

function normalizeDocument(
  document: BackendReturnDocument
): ReturnDocument {
  return {
    id: document.id,
    note_id: document.note_id,
    erp_id: document.erp_id,
    tipo: document.tipo,
    numero: document.numero,
    fecha: document.fecha,
    cliente: document.cliente,
    ubicacion: document.ubicacion,
    erp_referencia: document.erp_referencia,
    devolucion_status: normalizeReturnStatus(document),
  };
}

function getStatusIcon(status: ReturnStatus) {
  if (status === "DESPACHADO") {
    return <Truck size={15} strokeWidth={2.3} />;
  }

  if (status === "DEVUELTO_PARCIALMENTE") {
    return <RotateCcw size={15} strokeWidth={2.3} />;
  }

  return <CheckCircle2 size={15} strokeWidth={2.3} />;
}

function formatStatus(status: ReturnStatus): string {
  if (status === "DESPACHADO") {
    return "Despachado";
  }

  if (status === "DEVUELTO_PARCIALMENTE") {
    return "Devuelto Parcialmente";
  }

  return "Devuelto Completamente";
}

function getStatusClass(status: ReturnStatus): string {
  if (status === "DESPACHADO") {
    return "inspection-status-despachado";
  }

  if (status === "DEVUELTO_PARCIALMENTE") {
    return "inspection-status-devuelto-parcialmente";
  }

  return "inspection-status-devuelto-completamente";
}

export default function ReturnsPage() {
  const navigate = useNavigate();

  const [searchValue, setSearchValue] = useState("");
  const [currentPage, setCurrentPage] = useState(1);

  const [documents, setDocuments] = useState<
    ReturnDocument[]
  >([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(
    null
  );

  const [recentDocuments, setRecentDocuments] =
    useState<ReturnDocument[]>([]);

  const [recentLoading, setRecentLoading] =
    useState(true);

  const [recentError, setRecentError] = useState<
    string | null
  >(null);

  const scannerBufferRef = useRef("");
  const scannerLastKeyRef = useRef(0);
  const scannerStartedAtRef = useRef(0);
  const scannerTimerRef = useRef<number | null>(
    null
  );

  // Carga las notas de devolución al abrir la página.
  useEffect(() => {
    const controller = new AbortController();

    async function loadRecentNotes() {
      setRecentLoading(true);
      setRecentError(null);

      try {
        const response =
          await apiClient.get<RecentNotesResponse>(
            "/returns/recent-notes",
            {
              signal: controller.signal,
            }
          );

        if (controller.signal.aborted) {
          return;
        }

        if (
          !response.data?.success ||
          !Array.isArray(
            response.data.data?.documents
          )
        ) {
          throw new Error(
            response.data?.message ||
              "Respuesta inválida del servidor."
          );
        }

        setRecentDocuments(
          response.data.data.documents.map(
            normalizeDocument
          )
        );
      } catch (caughtError: unknown) {
        if (controller.signal.aborted) {
          return;
        }

        console.error(
          "❌ Error cargando notas recientes:",
          caughtError
        );

        setRecentError(
          "No se pudieron cargar las últimas notas de devolución."
        );
      } finally {
        if (!controller.signal.aborted) {
          setRecentLoading(false);
        }
      }
    }

    void loadRecentNotes();

    return () => {
      controller.abort();
    };
  }, []);

  // Captura los escáneres que funcionan como teclado.
  useEffect(() => {
    const clearTimer = () => {
      if (scannerTimerRef.current !== null) {
        window.clearTimeout(
          scannerTimerRef.current
        );

        scannerTimerRef.current = null;
      }
    };

    const resetScanner = () => {
      clearTimer();
      scannerBufferRef.current = "";
      scannerLastKeyRef.current = 0;
      scannerStartedAtRef.current = 0;
    };

    const commitScanner = () => {
      const code =
        scannerBufferRef.current.trim();

      const firstKey =
        scannerStartedAtRef.current;

      const lastKey =
        scannerLastKeyRef.current;

      resetScanner();

      if (
        code.length < SCANNER_MIN_LENGTH ||
        !firstKey ||
        (lastKey - firstKey) /
          Math.max(code.length - 1, 1) >
          SCANNER_GAP_MS
      ) {
        return;
      }

      setSearchValue(code);
      setCurrentPage(1);
    };

    const handleScannerKeyDown = (
      event: KeyboardEvent
    ) => {
      if (
        event.key === "Shift" ||
        event.key === "CapsLock"
      ) {
        return;
      }

      if (
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.isComposing ||
        event.repeat
      ) {
        resetScanner();
        return;
      }

      const target =
        event.target as HTMLElement | null;

      const editable = target?.closest(
        'input, textarea, select, [contenteditable="true"], [role="textbox"]'
      );

      if (
        editable &&
        !target?.classList.contains(
          "inspection-search-input"
        )
      ) {
        resetScanner();
        return;
      }

      if (
        event.key === "Enter" ||
        event.key === "Tab"
      ) {
        const code =
          scannerBufferRef.current.trim();

        const firstKey =
          scannerStartedAtRef.current;

        const lastKey =
          scannerLastKeyRef.current;

        const looksLikeScan =
          code.length >= SCANNER_MIN_LENGTH &&
          firstKey > 0 &&
          (lastKey - firstKey) /
            Math.max(
              code.length - 1,
              1
            ) <=
            SCANNER_GAP_MS;

        if (looksLikeScan) {
          event.preventDefault();
          event.stopPropagation();
          commitScanner();
        } else {
          resetScanner();
        }

        return;
      }

      if (event.key.length !== 1) {
        resetScanner();
        return;
      }

      const now = performance.now();

      if (
        scannerLastKeyRef.current &&
        now - scannerLastKeyRef.current >
          SCANNER_GAP_MS
      ) {
        resetScanner();
      }

      if (!scannerBufferRef.current) {
        scannerStartedAtRef.current = now;
      }

      scannerBufferRef.current += event.key;
      scannerLastKeyRef.current = now;

      clearTimer();

      scannerTimerRef.current =
        window.setTimeout(
          commitScanner,
          SCANNER_GAP_MS
        );
    };

    window.addEventListener(
      "keydown",
      handleScannerKeyDown,
      true
    );

    return () => {
      window.removeEventListener(
        "keydown",
        handleScannerKeyDown,
        true
      );

      resetScanner();
    };
  }, []);

  // Busca facturas y conduces cuando cambia el input.
  useEffect(() => {
    const cleanSearch = searchValue.trim();

    if (!cleanSearch) {
      setDocuments([]);
      setCurrentPage(1);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();

    const timeout = window.setTimeout(
      async () => {
        try {
          console.log("");
          console.log(
            "========================================"
          );
          console.log(
            "🔄 BUSCANDO DOCUMENTO PARA DEVOLUCIÓN"
          );
          console.log(
            "SEARCH:",
            cleanSearch
          );
          console.log(
            "========================================"
          );

          setLoading(true);
          setError(null);

          const response =
            await apiClient.get(
              "/returns/search",
              {
                params: {
                  q: cleanSearch,
                },
                signal:
                  controller.signal,
              }
            );

          console.log(
            "📥 RETURN SEARCH RESPONSE:",
            response.data
          );

          if (!response.data?.success) {
            throw new Error(
              response.data?.message ||
                "No se pudo obtener el documento."
            );
          }

          const receivedDocuments =
            response.data?.data?.documents;

          if (
            !Array.isArray(
              receivedDocuments
            )
          ) {
            throw new Error(
              "El servidor devolvió documentos inválidos."
            );
          }

          const normalizedDocuments =
            receivedDocuments.map(
              (
                document:
                  BackendReturnDocument
              ) =>
                normalizeDocument(
                  document
                )
            );

          setDocuments(
            sortDocuments(
              normalizedDocuments
            )
          );

          setCurrentPage(1);
        } catch (caughtError: unknown) {
          const requestError =
            caughtError as {
              code?: string;
              name?: string;
              message?: string;
              response?: {
                data?: {
                  message?: string;
                };
              };
            };

          if (
            requestError.code ===
              "ERR_CANCELED" ||
            requestError.name ===
              "CanceledError" ||
            requestError.name ===
              "AbortError"
          ) {
            return;
          }

          console.error(
            "❌ ERROR BUSCANDO DEVOLUCIÓN:",
            caughtError
          );

          setDocuments([]);

          setError(
            requestError.response?.data
              ?.message ||
            requestError.message ||
            "No se pudo buscar la factura o conduce."
          );
        } finally {
          if (
            !controller.signal.aborted
          ) {
            setLoading(false);
          }
        }
      },
      SEARCH_DELAY
    );

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [searchValue]);

  const totalPages = Math.max(
    1,
    Math.ceil(
      documents.length / PAGE_SIZE
    )
  );

  const safeCurrentPage = Math.min(
    currentPage,
    totalPages
  );

  const startIndex =
    (safeCurrentPage - 1) *
    PAGE_SIZE;

  const endIndex =
    startIndex + PAGE_SIZE;

  const currentDocuments =
    documents.slice(
      startIndex,
      endIndex
    );

  const visibleStart =
    documents.length === 0
      ? 0
      : startIndex + 1;

  const visibleEnd = Math.min(
    endIndex,
    documents.length
  );

  const hasSearch =
    searchValue.trim().length > 0;

  const hasDocuments =
    documents.length > 0;

  const handleDocumentClick = (
    document: ReturnDocument
  ) => {
    const guid = String(
      document.erp_id
    ).trim();

    const tipo = document.tipo;

    console.log("");
    console.log(
      "========================================"
    );
    console.log(
      "🔄 DOCUMENTO PARA DEVOLUCIÓN"
    );
    console.log("GUID:", guid);
    console.log("TIPO:", tipo);
    console.log(
      "DOCUMENT:",
      document
    );
    console.log(
      "========================================"
    );

    navigate(
      `/returns/${tipo.toLowerCase()}/${guid}`,
      {
        state: {
          guid,
          tipo,
          document,
        },
      }
    );
  };

  const handleSearchChange = (
    value: string
  ) => {
    setSearchValue(value);
    setCurrentPage(1);
  };

  const handlePreviousPage = () => {
    setCurrentPage(previousPage =>
      Math.max(
        previousPage - 1,
        1
      )
    );
  };

  const handleNextPage = () => {
    setCurrentPage(previousPage =>
      Math.min(
        previousPage + 1,
        totalPages
      )
    );
  };

  return (
    <div className="inspection-page returns-page">
      <section className="inspection-toolbar">
        <div className="inspection-heading">
          <div className="inspection-heading-icon">
            <RotateCcw
              size={28}
              strokeWidth={2.1}
            />
          </div>

          <div className="inspection-heading-content">
            <h1 className="inspection-title">
              Devolución de Productos
            </h1>

            <p className="inspection-subtitle">
              Busque una factura o conduce
              para iniciar una devolución
            </p>
          </div>
        </div>

        <div className="inspection-search">
          <Search
            className="inspection-search-icon"
            size={20}
            strokeWidth={2}
          />

          <input
            type="text"
            value={searchValue}
            onChange={event =>
              handleSearchChange(
                event.target.value
              )
            }
            className="inspection-search-input"
            placeholder="Buscar número de factura o conduce..."
            autoComplete="off"
          />
        </div>

        {hasDocuments && (
          <div className="inspection-pagination">
            <button
              type="button"
              className="inspection-pagination-button"
              onClick={
                handlePreviousPage
              }
              disabled={
                safeCurrentPage === 1
              }
              aria-label="Página anterior"
            >
              <ChevronLeft size={20} />
            </button>

            <span className="inspection-pagination-counter">
              {visibleStart}
              {"–"}
              {visibleEnd}
              {" / "}
              {documents.length}
            </span>

            <button
              type="button"
              className="inspection-pagination-button"
              onClick={
                handleNextPage
              }
              disabled={
                safeCurrentPage ===
                totalPages
              }
              aria-label="Página siguiente"
            >
              <ChevronRight size={20} />
            </button>
          </div>
        )}
      </section>

      {/* La tabla de búsqueda aparece solo con input. */}
      {hasSearch && (
        <section className="inspection-table-card">
          {loading ? (
            <div className="returns-empty-state">
              <div className="returns-loading-circle">
                <RotateCcw
                  size={31}
                  strokeWidth={2}
                />
              </div>

              <h2 className="returns-empty-title">
                Buscando documento...
              </h2>

              <p className="returns-empty-description">
                Estamos consultando la
                factura o conduce solicitado.
              </p>
            </div>
          ) : error ? (
            <div className="returns-empty-state">
              <div className="returns-empty-icon-wrapper returns-empty-error">
                <SearchX
                  size={37}
                  strokeWidth={1.8}
                />
              </div>

              <h2 className="returns-empty-title">
                No se pudo realizar la
                búsqueda
              </h2>

              <p className="returns-empty-description">
                {error}
              </p>
            </div>
          ) : currentDocuments.length ===
            0 ? (
            <div className="returns-empty-state">
              <div className="returns-empty-icon-wrapper">
                <SearchX
                  size={38}
                  strokeWidth={1.7}
                />
              </div>

              <h2 className="returns-empty-title">
                Documento no encontrado
              </h2>

              <p className="returns-empty-description">
                No encontramos ninguna factura
                o conduce que coincida con{" "}
                <strong>
                  {searchValue.trim()}
                </strong>
                .
              </p>

              <span className="returns-empty-secondary">
                Verifique el número e
                inténtelo nuevamente.
              </span>
            </div>
          ) : (
            <div className="inspection-table-container">
              <table className="inspection-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Tipo</th>
                    <th>Número</th>
                    <th>Fecha</th>
                    <th>Cliente</th>
                    <th>Ubicación</th>
                    <th>
                      ERP Referencia
                    </th>
                    <th>Estatus</th>
                  </tr>
                </thead>

                <tbody>
                  {currentDocuments.map(
                    document => (
                      <tr
                        key={`${document.tipo}-${document.erp_id}`}
                        className="inspection-table-row"
                        onClick={() =>
                          handleDocumentClick(
                            document
                          )
                        }
                        onKeyDown={event => {
                          if (
                            event.key ===
                              "Enter" ||
                            event.key ===
                              " "
                          ) {
                            event.preventDefault();

                            handleDocumentClick(
                              document
                            );
                          }
                        }}
                        tabIndex={0}
                        role="button"
                        aria-label={`Abrir ${document.tipo.toLowerCase()} ${document.numero}`}
                      >
                        <td
                          data-label="ID"
                          className="inspection-id"
                        >
                          {document.id}
                        </td>

                        <td data-label="Tipo">
                          <span
                            className={`inspection-type-pill inspection-type-${document.tipo.toLowerCase()}`}
                          >
                            {document.tipo ===
                            "CONDUCE"
                              ? "Conduce"
                              : "Factura"}
                          </span>
                        </td>

                        <td
                          data-label="Número"
                          className="inspection-document-number"
                        >
                          {document.numero}
                        </td>

                        <td
                          data-label="Fecha"
                          className="inspection-date"
                        >
                          {document.fecha ||
                            "-"}
                        </td>

                        <td
                          data-label="Cliente"
                          className="inspection-client"
                        >
                          {document.cliente ||
                            "-"}
                        </td>

                        <td
                          data-label="Ubicación"
                          className="inspection-location"
                        >
                          {document.ubicacion ||
                            "-"}
                        </td>

                        <td
                          data-label="ERP Referencia"
                          className="inspection-reference"
                        >
                          {document.erp_referencia ||
                            "-"}
                        </td>

                        <td
                          data-label="Estatus"
                          className="inspection-status-cell"
                        >
                          <span
                            className={`inspection-status-pill ${getStatusClass(
                              document.devolucion_status
                            )}`}
                          >
                            {getStatusIcon(
                              document.devolucion_status
                            )}

                            <span>
                              {formatStatus(
                                document.devolucion_status
                              )}
                            </span>
                          </span>
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Las notas recientes permanecen visibles. */}
      <section
        className="inspection-table-card"
        style={{ marginTop: 20 }}
        aria-labelledby="returns-recent-title"
      >
        <div
          style={{
            display: "flex",
            justifyContent:
              "space-between",
            alignItems: "center",
            gap: 12,
            flexWrap: "wrap",
            padding:
              "20px 22px 14px",
          }}
        >
          <div>
            <h2
              id="returns-recent-title"
              style={{
                margin: 0,
                fontSize: 18,
                color: "#17212f",
              }}
            >
              Últimos documentos
            </h2>

            <p
              style={{
                margin: "5px 0 0",
                color: "#697586",
                fontSize: 13,
              }}
            >
              Conduces y facturas recientes
              con nota de devolución
            </p>
          </div>

          <span
            style={{
              color: "#697586",
              fontSize: 13,
            }}
          >
            {recentDocuments.length} de 10 notas
          </span>
        </div>

        <div className="inspection-table-container">
          <table className="inspection-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Tipo</th>
                <th>Número</th>
                <th>Fecha</th>
                <th>Cliente</th>
                <th>Ubicación</th>
                <th>ERP Referencia</th>
                <th>Estatus</th>
              </tr>
            </thead>

            <tbody>
              {recentLoading && (
                <tr>
                  <td
                    colSpan={8}
                    style={{
                      textAlign: "center",
                      padding: 24,
                    }}
                  >
                    Cargando notas de devolución...
                  </td>
                </tr>
              )}

              {!recentLoading && recentError && (
                <tr>
                  <td
                    colSpan={8}
                    role="alert"
                    style={{
                      textAlign: "center",
                      padding: 24,
                    }}
                  >
                    {recentError}
                  </td>
                </tr>
              )}

              {!recentLoading &&
                !recentError &&
                recentDocuments.length === 0 && (
                  <tr>
                    <td
                      colSpan={8}
                      style={{
                        textAlign: "center",
                        padding: 24,
                      }}
                    >
                      Aún no hay notas de devolución.
                    </td>
                  </tr>
                )}

              {!recentLoading &&
                !recentError &&
                recentDocuments.map(document => (
                  <tr
                    key={
                      document.note_id ??
                      document.id
                    }
                    className="inspection-table-row"
                    onClick={() =>
                      handleDocumentClick(
                        document
                      )
                    }
                    onKeyDown={event => {
                      if (
                        event.key === "Enter" ||
                        event.key === " "
                      ) {
                        event.preventDefault();

                        handleDocumentClick(
                          document
                        );
                      }
                    }}
                    tabIndex={0}
                    role="button"
                    aria-label={`Abrir ${document.tipo.toLowerCase()} ${document.numero}, nota ND-${document.note_id ?? document.id}`}
                  >
                    <td
                      data-label="ID"
                      className="inspection-id"
                    >
                      {document.id}
                    </td>

                    <td data-label="Tipo">
                      <span
                        className={`inspection-type-pill inspection-type-${document.tipo.toLowerCase()}`}
                      >
                        {document.tipo ===
                        "CONDUCE"
                          ? "Conduce"
                          : "Factura"}
                      </span>
                    </td>

                    <td
                      data-label="Número"
                      className="inspection-document-number"
                    >
                      {document.numero}
                    </td>

                    <td
                      data-label="Fecha"
                      className="inspection-date"
                    >
                      {document.fecha || "-"}
                    </td>

                    <td
                      data-label="Cliente"
                      className="inspection-client"
                    >
                      {document.cliente ||
                        "-"}
                    </td>

                    <td
                      data-label="Ubicación"
                      className="inspection-location"
                    >
                      {document.ubicacion ||
                        "-"}
                    </td>

                    <td
                      data-label="ERP Referencia"
                      className="inspection-reference"
                    >
                      {document.erp_referencia ||
                        "-"}
                    </td>

                    <td
                      data-label="Estatus"
                      className="inspection-status-cell"
                    >
                      <span
                        className={`inspection-status-pill ${getStatusClass(
                          document.devolucion_status
                        )}`}
                      >
                        {getStatusIcon(
                          document.devolucion_status
                        )}

                        <span>
                          {formatStatus(
                            document.devolucion_status
                          )}
                        </span>
                      </span>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}