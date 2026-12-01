import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  ClipboardList,
  RefreshCw,
  Search,
  UserRound,
  Warehouse,
} from "lucide-react";

import apiClient from "../services/apiClient";
import "../styles/PedidosAsignadosMonitor.css";

export interface AssignedOrder {
  id: number;
  assignmentId: number;
  pickerId: number;
  erpOrderNumber: string;
  customer: string;
  pickerName: string;
  status: "active";
  createdAt: string | null;
}

interface PickerStat {
  pickerId: number;
  pickerName: string;
  total: number;
}

interface MonitorResponse {
  success: boolean;
  message?: string;
  data?: {
    orders: AssignedOrder[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    };
    summary: {
      totalAssigned: number;
      pickers: PickerStat[];
    };
  };
}

interface Props {
  onViewOrder?: (order: AssignedOrder) => void;
}

type PageItem =
  | number
  | "left-dots"
  | "right-dots";

const MONTHS = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
];

function formatDate(value: string | null) {
  if (!value) {
    return "Sin fecha";
  }

  const [year, month, day] = value
    .slice(0, 10)
    .split("-")
    .map(Number);

  if (
    !year ||
    !month ||
    !day ||
    !MONTHS[month - 1]
  ) {
    return value;
  }

  return `${day} ${MONTHS[month - 1]} de ${year}`;
}

function paginationItems(
  page: number,
  totalPages: number
): PageItem[] {
  if (totalPages <= 4) {
    return Array.from(
      { length: totalPages },
      (_, index) => index + 1
    );
  }

  if (totalPages === 5) {
    return [1, 2, 3, 4, 5];
  }

  if (page <= 2) {
    return [
      1,
      2,
      3,
      "right-dots",
      totalPages,
    ];
  }

  if (page >= totalPages - 1) {
    return [
      1,
      "left-dots",
      totalPages - 2,
      totalPages - 1,
      totalPages,
    ];
  }

  return [
    1,
    "left-dots",
    page - 1,
    page,
    page + 1,
    "right-dots",
    totalPages,
  ];
}

export default function PedidosAsignadosMonitor({
  onViewOrder,
}: Props) {
  const navigate = useNavigate();
  const requestToken = useRef(0);

  const [orders, setOrders] =
    useState<AssignedOrder[]>([]);

  const [pickerStats, setPickerStats] =
    useState<PickerStat[]>([]);

  // null: el backend todavía no ha respondido.
  const [
    totalAssigned,
    setTotalAssigned,
  ] = useState<number | null>(null);

  const [
    totalFiltered,
    setTotalFiltered,
  ] = useState(0);

  const [
    totalPagesFromApi,
    setTotalPagesFromApi,
  ] = useState(0);

  const [pickerId, setPickerId] =
    useState("");

  const [searchText, setSearchText] =
    useState("");

  const [
    debouncedSearch,
    setDebouncedSearch,
  ] = useState("");

  const [pageSize, setPageSize] =
    useState(10);

  const [page, setPage] =
    useState(1);

  const [loading, setLoading] =
    useState(true);

  const [refreshing, setRefreshing] =
    useState(false);

  const [
    errorMessage,
    setErrorMessage,
  ] = useState("");

  useEffect(() => {
    const timeout = window.setTimeout(
      () => {
        setDebouncedSearch(
          searchText.trim()
        );
      },
      300
    );

    return () => {
      window.clearTimeout(timeout);
    };
  }, [searchText]);

  const loadOrders = useCallback(
    async (manual = false) => {
      const token =
        ++requestToken.current;

      setErrorMessage("");
      setTotalAssigned(null);

      if (manual) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      try {
        const response =
          await apiClient.get<MonitorResponse>(
            "/picking/assigned-orders-monitor",
            {
              params: {
                page,
                limit: pageSize,
                ...(pickerId
                  ? {
                      pickerId:
                        Number(pickerId),
                    }
                  : {}),
                ...(debouncedSearch
                  ? {
                      search:
                        debouncedSearch,
                    }
                  : {}),
              },
            }
          );

        const payload =
          response.data?.data;

        if (
          !response.data?.success ||
          !payload ||
          !Array.isArray(
            payload.orders
          ) ||
          !payload.pagination ||
          !payload.summary
        ) {
          throw new Error(
            response.data?.message ||
              "Respuesta inválida del servidor"
          );
        }

        if (
          token !== requestToken.current
        ) {
          return;
        }

        const receivedTotal = Number(
          payload.summary.totalAssigned
        );

        if (
          payload.summary
            .totalAssigned == null ||
          !Number.isSafeInteger(
            receivedTotal
          ) ||
          receivedTotal < 0
        ) {
          throw new Error(
            "El total de pedidos asignados recibido es inválido."
          );
        }

        setOrders(payload.orders);

        setTotalFiltered(
          payload.pagination.total
        );

        setTotalPagesFromApi(
          payload.pagination.totalPages
        );

        setPickerStats(
          payload.summary.pickers
        );

        setTotalAssigned(
          receivedTotal
        );

        if (
          payload.pagination
            .totalPages > 0 &&
          page >
            payload.pagination
              .totalPages
        ) {
          setPage(
            payload.pagination
              .totalPages
          );
        }
      } catch (error) {
        if (
          token === requestToken.current
        ) {
          setErrorMessage(
            error instanceof Error
              ? error.message
              : "No se pudieron cargar los pedidos asignados"
          );

          setTotalAssigned(null);
        }
      } finally {
        if (
          token === requestToken.current
        ) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [
      page,
      pageSize,
      pickerId,
      debouncedSearch,
    ]
  );

  useEffect(() => {
    void loadOrders();

    return () => {
      requestToken.current += 1;
    };
  }, [loadOrders]);

  // Lo utilizan el número de pedido y el botón Ver más.
  const viewOrder = (
    order: AssignedOrder
  ) => {
    const pickingId = Number(
      order.id
    );

    if (
      !Number.isSafeInteger(
        pickingId
      ) ||
      pickingId <= 0
    ) {
      setErrorMessage(
        "Este pedido no tiene un ID de picking válido."
      );
      return;
    }

    if (onViewOrder) {
      onViewOrder(order);
    }

    navigate(
      `/picking/${pickingId}`
    );
  };

  const totalPages = Math.max(
    1,
    totalPagesFromApi
  );

  const firstVisible =
    totalFiltered === 0
      ? 0
      : (page - 1) *
          pageSize +
        1;

  const lastVisible = Math.min(
    page * pageSize,
    totalFiltered
  );

  const largestCount = Math.max(
    1,
    ...pickerStats.map(
      picker => picker.total
    )
  );

  return (
    <section
      className="pdm-monitor"
      aria-label="Monitor de pedidos asignados"
    >
      <header className="pdm-hero">
        <div>
          <span className="pdm-hero-eyebrow">
            Pantalla Monitor
          </span>

          <h1>
            Pedidos Asignados
          </h1>
        </div>

        <button
          className="pdm-refresh"
          type="button"
          onClick={() =>
            void loadOrders(true)
          }
          disabled={
            refreshing || loading
          }
        >
          <RefreshCw
            size={22}
            strokeWidth={1.9}
            className={
              refreshing
                ? "pdm-spinning"
                : ""
            }
          />

          <span>
            {refreshing
              ? "Actualizando..."
              : "Actualizar"}
          </span>
        </button>
      </header>

      {errorMessage && (
        <p
          className="pdm-error"
          role="alert"
        >
          {errorMessage}
        </p>
      )}

      <div className="pdm-toolbar">
        <p aria-live="polite">
          Mostrando{" "}
          {firstVisible}–
          {lastVisible} de{" "}
          {totalFiltered} pedidos
        </p>

        <div className="pdm-page-tools">
          <div className="pdm-select-wrap pdm-page-size">
            <select
              aria-label="Pedidos por página"
              value={pageSize}
              onChange={event => {
                setPageSize(
                  Number(
                    event.target.value
                  )
                );
                setPage(1);
              }}
            >
              <option value={10}>
                10 por página
              </option>

              <option value={20}>
                20 por página
              </option>

              <option value={50}>
                50 por página
              </option>
            </select>

            <ChevronDown
              size={17}
              aria-hidden="true"
            />
          </div>

          <nav
            className="pdm-pagination"
            aria-label="Páginas de pedidos"
          >
            <button
              type="button"
              aria-label="Página anterior"
              disabled={
                loading ||
                page === 1
              }
              onClick={() =>
                setPage(
                  current =>
                    current - 1
                )
              }
            >
              <ChevronLeft
                size={19}
              />
            </button>

            {paginationItems(
              page,
              totalPages
            ).map(item =>
              typeof item ===
              "number" ? (
                <button
                  type="button"
                  key={item}
                  aria-label={`Página ${item}`}
                  aria-current={
                    item === page
                      ? "page"
                      : undefined
                  }
                  className={
                    item === page
                      ? "pdm-page-active"
                      : ""
                  }
                  disabled={loading}
                  onClick={() =>
                    setPage(item)
                  }
                >
                  {item}
                </button>
              ) : (
                <span
                  className="pdm-dots"
                  key={item}
                  aria-hidden="true"
                >
                  ···
                </span>
              )
            )}

            <button
              type="button"
              aria-label="Página siguiente"
              disabled={
                loading ||
                page >= totalPages
              }
              onClick={() =>
                setPage(
                  current =>
                    current + 1
                )
              }
            >
              <ChevronRight
                size={19}
              />
            </button>
          </nav>
        </div>
      </div>

      <div className="pdm-filters">
        <label
          className="pdm-filter-field"
          htmlFor="pdm-picker-filter"
        >
          <span>
            Filtrar por picker
          </span>

          <span className="pdm-select-wrap">
            <select
              id="pdm-picker-filter"
              value={pickerId}
              onChange={event => {
                setPickerId(
                  event.target.value
                );
                setPage(1);
              }}
            >
              <option value="">
                Todos los usuarios
              </option>

              {pickerStats.map(
                picker => (
                  <option
                    key={
                      picker.pickerId
                    }
                    value={
                      picker.pickerId
                    }
                  >
                    {
                      picker.pickerName
                    }
                  </option>
                )
              )}
            </select>

            <ChevronDown
              size={17}
              aria-hidden="true"
            />
          </span>
        </label>

        <label
          className="pdm-filter-field"
          htmlFor="pdm-order-search"
        >
          <span>
            Número de pedido ERP
          </span>

          <span className="pdm-search-wrap">
            <Search
              size={20}
              aria-hidden="true"
            />

            <input
              id="pdm-order-search"
              type="search"
              maxLength={100}
              placeholder="Buscar pedido ERP..."
              value={searchText}
              onChange={event => {
                setSearchText(
                  event.target.value
                );
                setPage(1);
              }}
            />
          </span>
        </label>

        <button
          className="pdm-clear"
          type="button"
          onClick={() => {
            setPickerId("");
            setSearchText("");
            setDebouncedSearch(
              ""
            );
            setPage(1);
          }}
        >
          Limpiar filtros
        </button>
      </div>

      <div className="pdm-content">
        <div className="pdm-table-card">
          <div className="pdm-table-scroll">
            <table className="pdm-table">
              <thead>
                <tr>
                  <th scope="col">
                    Pedido
                  </th>

                  <th scope="col">
                    Cliente
                  </th>

                  <th scope="col">
                    Picker
                  </th>

                  <th scope="col">
                    Estado
                  </th>

                  <th scope="col">
                    Acción
                  </th>
                </tr>
              </thead>

              <tbody>
                {!loading &&
                  orders.map(order => (
                    <tr
                      key={
                        order.assignmentId
                      }
                    >
                      <td>
                        <div className="pdm-order-value">
                          <span className="pdm-order-icon">
                            <ClipboardList
                              size={18}
                              strokeWidth={
                                1.8
                              }
                            />
                          </span>

                          <span className="pdm-order-text">
                            <button
                              type="button"
                              className="pdm-order-link"
                              onClick={() =>
                                viewOrder(
                                  order
                                )
                              }
                            >
                              {
                                order.erpOrderNumber
                              }
                            </button>

                            <small>
                              {formatDate(
                                order.createdAt
                              )}
                            </small>
                          </span>
                        </div>
                      </td>

                      <td>
                        <span className="pdm-cell-value">
                          <Warehouse
                            size={17}
                            strokeWidth={
                              1.8
                            }
                          />

                          {
                            order.customer
                          }
                        </span>
                      </td>

                      <td>
                        <span className="pdm-cell-value">
                          <UserRound
                            size={17}
                            strokeWidth={
                              1.8
                            }
                          />

                          {
                            order.pickerName
                          }
                        </span>
                      </td>

                      <td>
                        <span className="pdm-status pdm-status-active">
                          <CircleCheck
                            size={15}
                          />

                          Activo
                        </span>
                      </td>

                      <td>
                        <button
                          className="pdm-view"
                          type="button"
                          onClick={() =>
                            viewOrder(
                              order
                            )
                          }
                        >
                          Ver más

                          <ArrowRight
                            size={16}
                            aria-hidden="true"
                          />
                        </button>
                      </td>
                    </tr>
                  ))}

                {(loading ||
                  orders.length ===
                    0) && (
                  <tr>
                    <td
                      colSpan={5}
                      className="pdm-empty"
                    >
                      {loading
                        ? "Cargando pedidos..."
                        : "No se encontraron pedidos con estos filtros."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <aside
          className="pdm-stats-card"
          aria-label="Pedidos por picker"
        >
          <h2>
            Pedidos por picker
          </h2>

          <p>
            Total de pedidos
            asignados
          </p>

          {totalAssigned ===
          null ? (
            <strong
              className="pdm-grand-total pdm-grand-total--waiting"
              aria-hidden="true"
            >
              &nbsp;
            </strong>
          ) : (
            <strong
              key={
                totalAssigned
              }
              className="pdm-grand-total"
              aria-live="polite"
            >
              {
                totalAssigned
              }
            </strong>
          )}

          <div className="pdm-stats-list">
            {pickerStats.map(
              picker => (
                <button
                  type="button"
                  key={
                    picker.pickerId
                  }
                  className={`pdm-stat-row ${
                    pickerId ===
                    String(
                      picker.pickerId
                    )
                      ? "pdm-stat-selected"
                      : ""
                  }`}
                  aria-label={`Filtrar por ${picker.pickerName}: ${picker.total} pedidos`}
                  onClick={() => {
                    setPickerId(
                      current =>
                        current ===
                        String(
                          picker.pickerId
                        )
                          ? ""
                          : String(
                              picker.pickerId
                            )
                    );
                    setPage(1);
                  }}
                >
                  <UserRound
                    size={18}
                    strokeWidth={
                      1.7
                    }
                    aria-hidden="true"
                  />

                  <span className="pdm-stat-main">
                    <span className="pdm-stat-name">
                      {
                        picker.pickerName
                      }
                    </span>

                    <span
                      className="pdm-stat-track"
                      aria-hidden="true"
                    >
                      <span
                        className="pdm-stat-fill"
                        style={{
                          width: `${
                            (picker.total /
                              largestCount) *
                            100
                          }%`,
                        }}
                      />
                    </span>
                  </span>

                  <span className="pdm-stat-count">
                    {
                      picker.total
                    }
                  </span>
                </button>
              )
            )}

            {!loading &&
              pickerStats.length ===
                0 && (
                <p className="pdm-no-stats">
                  No hay pedidos
                  asignados.
                </p>
              )}
          </div>
        </aside>
      </div>
    </section>
  );
}