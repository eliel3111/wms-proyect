
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";

import axios from "axios";

import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  UserRoundX,
  UsersRound,
  X,
} from "lucide-react";

import apiClient from "../services/apiClient";
import "../styles/SettingsUsers.css";

// =====================================================
// TYPES
// =====================================================

type UserStatus = "active" | "inactive";
type StatusFilter = "all" | UserStatus;
type TabId = "users" | "roles" | "groups";

type DialogId =
  | "create"
  | "edit"
  | "permissions"
  | "password"
  | "status"
  | "delete";

type AvatarColor =
  | "blue"
  | "purple"
  | "cyan"
  | "amber"
  | "pink";

type PermissionMap = Record<
  string,
  Record<string, boolean>
>;

type ApiUser = {
  id: number;
  full_name: string;
  email: string;
  role: string;
  phone: string | null;
  warehouse_id: number | null;
  is_active: boolean;
  last_login: string | null;
  created_at: string;
  permissions: PermissionMap;
};

type WmsUser = {
  id: number;
  name: string;
  email: string;
  role: string;
  phone: string | null;
  warehouseId: number | null;
  status: UserStatus;
  lastAccess: string;
  permissions: PermissionMap;
  initials: string;
  avatarColor: AvatarColor;
};

type Summary = {
  totalUsers: number;
  activeUsers: number;
  inactiveUsers: number;
  totalRoles: number;
  totalPermissions: number;
};

type PermissionEntry = {
  module: string;
  permission: string;
  code: string;
};

type Pagination = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

type UsersResponse = {
  success: boolean;
  message?: string;
  data: {
    summary: Summary;
    users: ApiUser[];
    roles: string[];
    permissionCatalog: PermissionEntry[];
    pagination: Pagination;
  };
};

type MutationResponse = {
  success: boolean;
  message?: string;
};

type UserForm = {
  name: string;
  email: string;
  role: string;
  phone: string;
  warehouseId: string;
  password: string;
};

export type SettingsUsersProps = {
  onOpenSettings?: () => void;
};

// =====================================================
// CONSTANTS
// =====================================================

const PAGE_SIZE = 5;

// CONTRASEÑA: MÍNIMO 4 CARACTERES
const MIN_PASSWORD_LENGTH = 4;

const COLORS: AvatarColor[] = [
  "blue",
  "purple",
  "cyan",
  "amber",
  "pink",
];

const INITIAL_SUMMARY: Summary = {
  totalUsers: 0,
  activeUsers: 0,
  inactiveUsers: 0,
  totalRoles: 0,
  totalPermissions: 0,
};

const EMPTY_FORM: UserForm = {
  name: "",
  email: "",
  role: "user",
  phone: "",
  warehouseId: "",
  password: "",
};

// =====================================================
// FORMAT HELPERS
// =====================================================

const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

const prettify = (value: string) =>
  value.replace(/_/g, " ");

const TIME_ZONE = "America/Santo_Domingo";

const dayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const hourFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

const longFormat = new Intl.DateTimeFormat("es-DO", {
  timeZone: TIME_ZONE,
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

function dayKey(date: Date): string {
  const parts = dayFormat.formatToParts(date);

  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";

  return `${value("year")}-${value("month")}-${value("day")}`;
}

function formatLastAccess(
  value: string | null
): string {
  if (!value) return "Nunca";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Sin registro";
  }

  const now = new Date();

  const yesterday = new Date(
    now.getTime() - 86400000
  );

  if (dayKey(date) === dayKey(now)) {
    return `Hoy, ${hourFormat.format(date)}`;
  }

  if (dayKey(date) === dayKey(yesterday)) {
    return `Ayer, ${hourFormat.format(date)}`;
  }

  return longFormat.format(date);
}

function toUser(record: ApiUser): WmsUser {
  return {
    id: record.id,
    name: record.full_name,
    email: record.email,
    role: record.role,
    phone: record.phone,
    warehouseId: record.warehouse_id,

    status: record.is_active
      ? "active"
      : "inactive",

    lastAccess: formatLastAccess(
      record.last_login
    ),

    permissions: record.permissions ?? {},

    initials: initialsOf(record.full_name),

    avatarColor:
      COLORS[Math.abs(record.id) % COLORS.length],
  };
}

function getErrorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as
      | { message?: string }
      | undefined;

    return (
      data?.message ??
      "No se pudo completar la solicitud. Revisa tu sesión y la conexión."
    );
  }

  return error instanceof Error
    ? error.message
    : "Ocurrió un error inesperado.";
}

// =====================================================
// COMPONENT
// =====================================================

export default function SettingsUsers({
  onOpenSettings,
}: SettingsUsersProps) {

  // ===================================================
  // DATA STATES
  // ===================================================

  const [users, setUsers] = useState<WmsUser[]>([]);

  const [summary, setSummary] =
    useState<Summary>(INITIAL_SUMMARY);

  const [roles, setRoles] = useState<string[]>([]);

  const [
    permissionCatalog,
    setPermissionCatalog,
  ] = useState<PermissionEntry[]>([]);

  const [pagination, setPagination] =
    useState<Pagination>({
      page: 1,
      limit: PAGE_SIZE,
      total: 0,
      totalPages: 1,
    });

  const [activeTab, setActiveTab] =
    useState<TabId>("users");

  const [search, setSearch] = useState("");

  const [debouncedSearch, setDebouncedSearch] =
    useState("");

  const [statusFilter, setStatusFilter] =
    useState<StatusFilter>("all");

  const [page, setPage] = useState(1);

  const [reloadKey, setReloadKey] = useState(0);

  const [loading, setLoading] = useState(true);

  const [error, setError] = useState("");

  const [notice, setNotice] = useState("");

  const [mutationError, setMutationError] =
    useState("");

  const [busy, setBusy] = useState(false);

  // ===================================================
  // ACTION STATES
  // ===================================================

  const [menuUserId, setMenuUserId] =
    useState<number | null>(null);

  const menuRef = useRef<HTMLDivElement | null>(null);

  const [dialog, setDialog] =
    useState<DialogId | null>(null);

  const [selectedUser, setSelectedUser] =
    useState<WmsUser | null>(null);

  const [form, setForm] =
    useState<UserForm>(EMPTY_FORM);

  // Este estado se usa para cambiar contraseñas.
  // Nuevo usuario utiliza form.password.

  const [password, setPassword] = useState("");

  const [permissionDraft, setPermissionDraft] =
    useState<Record<string, boolean>>({});

  // ===================================================
  // AGRUPAR PERMISOS POR MÓDULO
  // ===================================================

  const permissionGroups = useMemo(() => {
    const groups = new Map<
      string,
      PermissionEntry[]
    >();

    permissionCatalog.forEach((item) => {
      if (!groups.has(item.module)) {
        groups.set(item.module, []);
      }

      groups.get(item.module)!.push(item);
    });

    return Array.from(
      groups,
      ([module, permissions]) => ({
        module,
        permissions,
      })
    );
  }, [permissionCatalog]);

  // ===================================================
  // SEARCH DEBOUNCE
  // ===================================================

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedSearch(search.trim()),
      350
    );

    return () => window.clearTimeout(timer);
  }, [search]);

  // ===================================================
  // GET - USERS
  // ===================================================

  useEffect(() => {
    const controller = new AbortController();

    async function loadUsers() {
      setLoading(true);
      setError("");

      try {
        const response =
          await apiClient.get<UsersResponse>(
            "/settings/users",
            {
              params: {
                page,
                limit: PAGE_SIZE,
                status: statusFilter,
                search: debouncedSearch,
              },

              signal: controller.signal,
            }
          );

        if (!response.data.success) {
          throw new Error(
            response.data.message ??
              "No se pudieron cargar los usuarios."
          );
        }

        if (controller.signal.aborted) {
          return;
        }

        const payload = response.data.data;

        if (page > payload.pagination.totalPages) {
          setPage(
            Math.max(
              1,
              payload.pagination.totalPages
            )
          );

          return;
        }

        setUsers(payload.users.map(toUser));

        setSummary(payload.summary);

        setRoles(payload.roles);

        setPermissionCatalog(
          payload.permissionCatalog
        );

        setPagination(payload.pagination);
      } catch (err) {
        if (
          controller.signal.aborted ||
          axios.isCancel(err)
        ) {
          return;
        }

        console.error(
          "❌ GET /settings/users:",
          err
        );

        setError(getErrorMessage(err));
        setUsers([]);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void loadUsers();

    return () => controller.abort();
  }, [
    page,
    statusFilter,
    debouncedSearch,
    reloadKey,
  ]);

  // ===================================================
  // REFRESH
  // ===================================================

  const refresh = () => {
    setReloadKey((key) => key + 1);
  };

  // ===================================================
  // CLOSE MENU OUTSIDE
  // ===================================================

  useEffect(() => {
    if (menuUserId === null) return;

    const outside = (event: PointerEvent) => {
      if (
        !menuRef.current?.contains(
          event.target as Node
        )
      ) {
        setMenuUserId(null);
      }
    };

    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuUserId(null);
      }
    };

    document.addEventListener(
      "pointerdown",
      outside
    );

    document.addEventListener(
      "keydown",
      escape
    );

    return () => {
      document.removeEventListener(
        "pointerdown",
        outside
      );

      document.removeEventListener(
        "keydown",
        escape
      );
    };
  }, [menuUserId]);

  // ===================================================
  // CLOSE MODAL ESCAPE
  // ===================================================

  useEffect(() => {
    if (!dialog) return;

    const escape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !busy
      ) {
        setDialog(null);
      }
    };

    document.addEventListener(
      "keydown",
      escape
    );

    return () =>
      document.removeEventListener(
        "keydown",
        escape
      );
  }, [dialog, busy]);

  // ===================================================
  // OPEN DIALOG
  // ===================================================

  const openDialog = (
    kind: DialogId,
    user?: WmsUser
  ) => {
    if (busy) return;

    setMenuUserId(null);
    setMutationError("");

    setSelectedUser(user ?? null);

    setForm({
      name: user?.name ?? "",

      email: user?.email ?? "",

      role:
        user?.role ??
        (
          roles.includes("user")
            ? "user"
            : roles[0] ?? "user"
        ),

      phone: user?.phone ?? "",

      warehouseId:
        user?.warehouseId == null
          ? ""
          : String(user.warehouseId),

      password: "",
    });

    setPassword("");

    const draft: Record<string, boolean> = {};

    permissionCatalog.forEach((item) => {
      draft[item.code] =
        user?.permissions?.[item.module]?.[
          item.permission
        ] === true;
    });

    setPermissionDraft(draft);

    setDialog(kind);
  };

  // ===================================================
  // MUTATIONS
  // ===================================================

  async function runMutation(
    request: () => Promise<{
      data: MutationResponse;
    }>,
    fallbackSuccess: string,
    onSuccess?: () => void
  ) {
    if (busy) return;

    setBusy(true);
    setMutationError("");
    setNotice("");

    try {
      const { data } = await request();

      if (!data.success) {
        throw new Error(
          data.message ??
            "El servidor rechazó la operación."
        );
      }

      setDialog(null);
      setSelectedUser(null);
      setPassword("");

      setNotice(
        data.message ?? fallbackSuccess
      );

      onSuccess?.();

      refresh();
    } catch (err) {
      console.error(
        "❌ SettingsUsers:",
        err
      );

      setMutationError(
        getErrorMessage(err)
      );
    } finally {
      setBusy(false);
    }
  }

  // ===================================================
  // POST / PUT - CREATE OR EDIT USER
  // ===================================================

  const saveUser = async (
    event: FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();

    const name = form.name.trim();

    const email =
      form.email.trim().toLowerCase();

    const role = form.role.trim();

    const phone =
      form.phone.trim() || null;

    const warehouseId =
      form.warehouseId.trim()
        ? Number(form.warehouseId)
        : null;

    if (!name || !email || !role) {
      setMutationError(
        "Completa el nombre, correo y rol."
      );

      return;
    }

    if (
      warehouseId !== null &&
      (
        !Number.isSafeInteger(warehouseId) ||
        warehouseId <= 0
      )
    ) {
      setMutationError(
        "La bodega debe tener un ID entero positivo."
      );

      return;
    }

    const payload = {
      name,
      email,
      role,
      phone,
      warehouse_id: warehouseId,
    };

    // ===============================================
    // CREATE USER
    // ===============================================

    if (dialog === "create") {

      // MÍNIMO 4 CARACTERES
      // NO HAY VALIDACIÓN DE BYTES EN ESTE FRONTEND

      if (
        form.password.length <
        MIN_PASSWORD_LENGTH
      ) {
        setMutationError(
          "La contraseña debe tener al menos 4 caracteres."
        );

        return;
      }

      await runMutation(
        () =>
          apiClient.post<MutationResponse>(
            "/settings/users",
            {
              ...payload,
              password: form.password,
            }
          ),

        "Usuario creado correctamente.",

        () => {
          setSearch("");
          setDebouncedSearch("");
          setStatusFilter("all");
          setPage(1);
        }
      );

    }

    // ===============================================
    // UPDATE USER
    // ===============================================

    else if (
      dialog === "edit" &&
      selectedUser
    ) {
      await runMutation(
        () =>
          apiClient.put<MutationResponse>(
            `/settings/users/${selectedUser.id}`,
            payload
          ),

        "Usuario actualizado correctamente."
      );
    }
  };

  // ===================================================
  // PUT - SAVE PERMISSIONS
  // ===================================================

  const savePermissions = async () => {
    if (!selectedUser) return;

    const permissions: PermissionMap = {};

    Object.keys(
      selectedUser.permissions ?? {}
    ).forEach((module) => {
      permissions[module] = {
        ...selectedUser.permissions[module],
      };
    });

    permissionCatalog.forEach((item) => {
      permissions[item.module] ??= {};

      permissions[item.module][
        item.permission
      ] =
        permissionDraft[item.code] === true;
    });

    await runMutation(
      () =>
        apiClient.put<MutationResponse>(
          `/settings/users/${selectedUser.id}/permissions`,
          { permissions }
        ),

      "Permisos actualizados correctamente."
    );
  };

  // ===================================================
  // PATCH - CHANGE PASSWORD
  // ===================================================

  const submitPassword = async (
    event: FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();

    if (!selectedUser) return;

    // ===============================================
    // VALIDACIÓN DE CONTRASEÑA
    // MÍNIMO 4 CARACTERES
    // ===============================================

    if (
      password.length <
      MIN_PASSWORD_LENGTH
    ) {
      setMutationError(
        "La contraseña debe tener al menos 4 caracteres."
      );

      return;
    }

    // ===============================================
    // PATCH BACKEND
    // ===============================================

    await runMutation(
      () =>
        apiClient.patch<MutationResponse>(
          `/settings/users/${selectedUser.id}/password`,
          {
            password,
          }
        ),

      "Contraseña actualizada correctamente."
    );
  };

  // ===================================================
  // PATCH - CHANGE STATUS
  // ===================================================

  const changeStatus = async () => {
    if (!selectedUser) return;

    const isActive =
      selectedUser.status !== "active";

    await runMutation(
      () =>
        apiClient.patch<MutationResponse>(
          `/settings/users/${selectedUser.id}/status`,
          {
            is_active: isActive,
          }
        ),

      isActive
        ? "Usuario activado correctamente."
        : "Usuario desactivado correctamente."
    );
  };

  // ===================================================
  // DELETE USER
  // ===================================================

  const deleteUser = async () => {
    if (!selectedUser) return;

    await runMutation(
      () =>
        apiClient.delete<MutationResponse>(
          `/settings/users/${selectedUser.id}`
        ),

      "Usuario eliminado correctamente."
    );
  };

  // ===================================================
  // PAGINATION
  // ===================================================

  const firstIndex = pagination.total
    ? (pagination.page - 1) *
        PAGE_SIZE + 1
    : 0;

  const lastIndex = Math.min(
    pagination.page * PAGE_SIZE,
    pagination.total
  );

  const pages = useMemo(() => {
    const count = pagination.totalPages;

    const start = Math.max(
      1,
      Math.min(
        pagination.page - 2,
        count - 4
      )
    );

    return Array.from(
      { length: Math.min(5, count) },
      (_, i) => start + i
    );
  }, [pagination]);

  // ===================================================
  // RENDER
  // ===================================================

  return (
    <section
      className="wms-users"
      aria-label="Administración de usuarios"
    >

      {/* BREADCRUMB */}

      <nav
        className="wms-users-breadcrumb"
        aria-label="Ruta de navegación"
      >
        <button
          type="button"
          disabled={!onOpenSettings}
          onClick={onOpenSettings}
        >
          Configuración
        </button>

        <ChevronRight aria-hidden="true" />

        <span>Usuarios y Permisos</span>

        <ChevronRight aria-hidden="true" />

        <strong>Usuarios</strong>
      </nav>

      {/* HEADER */}

      <header className="wms-users-heading">
        <div className="wms-users-heading-icon">
          <UsersRound aria-hidden="true" />
        </div>

        <div>
          <h1>Usuarios</h1>

          <p>
            Gestiona los usuarios del sistema,
            sus permisos y acceso.
          </p>
        </div>
      </header>

      {/* KPI CARDS */}

      <div
        className="wms-users-kpis"
        aria-label="Resumen de usuarios"
      >
        <article className="wms-users-kpi">
          <span className="wms-users-kpi-icon wms-users-kpi-icon--blue">
            <UsersRound aria-hidden="true" />
          </span>

          <span>
            <strong>{summary.activeUsers}</strong>
            <small>Usuarios Activos</small>
          </span>
        </article>

        <article className="wms-users-kpi">
          <span className="wms-users-kpi-icon wms-users-kpi-icon--gray">
            <UserRoundX aria-hidden="true" />
          </span>

          <span>
            <strong>{summary.inactiveUsers}</strong>
            <small>Usuarios Inactivos</small>
          </span>
        </article>

        <article className="wms-users-kpi wms-users-kpi--secondary">
          <span className="wms-users-kpi-icon wms-users-kpi-icon--cyan">
            <ShieldCheck aria-hidden="true" />
          </span>

          <span>
            <strong>{summary.totalRoles}</strong>
            <small>Roles / Perfiles</small>
          </span>
        </article>

        <article className="wms-users-kpi wms-users-kpi--secondary">
          <span className="wms-users-kpi-icon wms-users-kpi-icon--amber">
            <KeyRound aria-hidden="true" />
          </span>

          <span>
            <strong>{summary.totalPermissions}</strong>
            <small>Permisos Configurados</small>
          </span>
        </article>
      </div>

      {/* TABS */}

      <div
        className="wms-users-tabs"
        role="tablist"
        aria-label="Secciones de administración"
      >
        {(
          [
            ["users", "Usuarios"],
            ["roles", "Roles y Permisos"],
            ["groups", "Grupos de Acceso"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={activeTab === key}
            className={
              activeTab === key ? "is-active" : ""
            }
            onClick={() => setActiveTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* USERS TAB */}

      {activeTab === "users" ? (
        <>
          {/* SEARCH AND FILTERS */}

          <div className="wms-users-toolbar">
            <label className="wms-users-search">
              <Search aria-hidden="true" />

              <span className="wms-users-visually-hidden">
                Buscar usuario
              </span>

              <input
                type="search"
                value={search}
                placeholder="Buscar usuario (nombre o correo electrónico)..."
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
              />
            </label>

            <label className="wms-users-filter">
              <SlidersHorizontal aria-hidden="true" />

              <span className="wms-users-visually-hidden">
                Filtrar por estado
              </span>

              <select
                value={statusFilter}
                onChange={(event) => {
                  setStatusFilter(
                    event.target.value as StatusFilter
                  );

                  setPage(1);
                }}
              >
                <option value="all">
                  Estado: Todos
                </option>

                <option value="active">
                  Activos
                </option>

                <option value="inactive">
                  Inactivos
                </option>
              </select>

              <ChevronDown
                className="wms-users-select-arrow"
                aria-hidden="true"
              />
            </label>

            <button
              type="button"
              className="wms-users-new-button"
              onClick={() => openDialog("create")}
            >
              <Plus aria-hidden="true" />
              Nuevo Usuario
            </button>
          </div>

          {/* NOTICES */}

          {notice && (
            <div
              role="status"
              className="wms-users-notice"
            >
              {notice}

              <button
                type="button"
                onClick={() => setNotice("")}
                aria-label="Cerrar aviso"
              >
                <X />
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="wms-users-notice"
            >
              {error}

              <button
                type="button"
                onClick={refresh}
              >
                Reintentar
              </button>
            </div>
          )}

          {/* TABLE */}

          <div
            className="wms-users-table-box"
            aria-busy={loading}
          >
            <table className="wms-users-table">
              <thead>
                <tr>
                  <th>Nombre</th>
                  <th>Correo electrónico</th>
                  <th>Estado</th>
                  <th>Último Acceso</th>
                  <th>Acciones</th>
                </tr>
              </thead>

              <tbody>
                {loading ? (
                  <tr>
                    <td
                      className="wms-users-empty"
                      colSpan={5}
                    >
                      Cargando usuarios...
                    </td>
                  </tr>
                ) : users.length ? (
                  users.map((user) => (
                    <tr key={user.id}>

                      {/* NAME */}

                      <td className="wms-users-cell-name">
                        <span
                          className={`wms-users-avatar wms-users-avatar--${user.avatarColor}`}
                        >
                          {user.initials}
                        </span>

                        <span className="wms-users-full-name">
                          {user.name}
                        </span>
                      </td>

                      {/* EMAIL */}

                      <td className="wms-users-cell-email">
                        {user.email}
                      </td>

                      {/* STATUS */}

                      <td className="wms-users-cell-status">
                        <span
                          className={`wms-users-status wms-users-status--${user.status}`}
                        >
                          <span
                            className="wms-users-status-dot"
                            aria-hidden="true"
                          />

                          {user.status === "active"
                            ? "Activo"
                            : "Inactivo"}
                        </span>
                      </td>

                      {/* LAST ACCESS */}

                      <td className="wms-users-cell-access">
                        {user.lastAccess}
                      </td>

                      {/* ACTIONS */}

                      <td className="wms-users-cell-actions">
                        <div
                          className="wms-users-actions"
                          ref={
                            menuUserId === user.id
                              ? menuRef
                              : undefined
                          }
                        >
                          <button
                            type="button"
                            className="wms-users-icon-button"
                            aria-label={`Editar ${user.name}`}
                            title="Editar usuario"
                            onClick={() =>
                              openDialog("edit", user)
                            }
                          >
                            <Pencil />
                          </button>

                          <button
                            type="button"
                            className="wms-users-icon-button"
                            aria-label={`Cambiar contraseña de ${user.name}`}
                            title="Cambiar contraseña"
                            onClick={() =>
                              openDialog("password", user)
                            }
                          >
                            <KeyRound />
                          </button>

                          <button
                            type="button"
                            className="wms-users-icon-button wms-users-more"
                            aria-label={`Más acciones para ${user.name}`}
                            title="Más acciones"
                            aria-haspopup="menu"
                            aria-expanded={
                              menuUserId === user.id
                            }
                            onClick={() =>
                              setMenuUserId((id) =>
                                id === user.id
                                  ? null
                                  : user.id
                              )
                            }
                          >
                            <MoreVertical />
                          </button>

                          {/* DROPDOWN */}

                          {menuUserId === user.id && (
                            <div
                              className="wms-users-dropdown"
                              role="menu"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() =>
                                  openDialog("edit", user)
                                }
                              >
                                <Pencil />
                                Editar usuario
                              </button>

                              <button
                                type="button"
                                role="menuitem"
                                onClick={() =>
                                  openDialog(
                                    "permissions",
                                    user
                                  )
                                }
                              >
                                <ShieldCheck />
                                Gestionar permisos
                              </button>

                              <button
                                type="button"
                                role="menuitem"
                                onClick={() =>
                                  openDialog(
                                    "password",
                                    user
                                  )
                                }
                              >
                                <KeyRound />
                                Cambiar contraseña
                              </button>

                              <button
                                type="button"
                                role="menuitem"
                                onClick={() =>
                                  openDialog("status", user)
                                }
                              >
                                {user.status === "active"
                                  ? <UserRoundX />
                                  : <UserCheck />}

                                {user.status === "active"
                                  ? "Desactivar usuario"
                                  : "Activar usuario"}
                              </button>

                              <span
                                className="wms-users-dropdown-divider"
                                role="separator"
                              />

                              <button
                                type="button"
                                role="menuitem"
                                className="is-danger"
                                onClick={() =>
                                  openDialog("delete", user)
                                }
                              >
                                <Trash2 />
                                Eliminar usuario
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      className="wms-users-empty"
                      colSpan={5}
                    >
                      No se encontraron usuarios
                      con esos filtros.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* PAGINATION */}

          <footer className="wms-users-pagination">
            <p>
              Mostrando {firstIndex} – {lastIndex} de{" "}
              {pagination.total} usuarios
            </p>

            <div
              className="wms-users-pages"
              aria-label="Paginación"
            >
              <button
                type="button"
                aria-label="Página anterior"
                disabled={page <= 1 || loading}
                onClick={() =>
                  setPage((p) =>
                    Math.max(1, p - 1)
                  )
                }
              >
                <ChevronLeft />
              </button>

              {pages.map((number) => (
                <button
                  key={number}
                  type="button"
                  aria-label={`Página ${number}`}
                  aria-current={
                    number === page
                      ? "page"
                      : undefined
                  }
                  className={
                    number === page
                      ? "is-current"
                      : ""
                  }
                  disabled={loading}
                  onClick={() => setPage(number)}
                >
                  {number}
                </button>
              ))}

              <button
                type="button"
                aria-label="Página siguiente"
                disabled={
                  page >= pagination.totalPages ||
                  loading
                }
                onClick={() =>
                  setPage((p) =>
                    Math.min(
                      pagination.totalPages,
                      p + 1
                    )
                  )
                }
              >
                <ChevronRight />
              </button>
            </div>
          </footer>
        </>
      ) : (
        /* ROLES / GROUPS */

        <div
          className="wms-users-other-panel"
          role="tabpanel"
        >
          <h2>
            {activeTab === "roles"
              ? "Roles y Permisos"
              : "Grupos de Acceso"}
          </h2>

          <p>
            {activeTab === "roles"
              ? "Roles reales detectados en public.users.role."
              : "Actualmente no existe una tabla de grupos de acceso; esta sección queda pendiente."}
          </p>

          {activeTab === "roles" && (
            <div className="wms-users-other-list">
              {roles.map((role) => (
                <div key={role}>
                  <ShieldCheck
                    size={18}
                    aria-hidden="true"
                  />

                  <div>
                    <strong>{role}</strong>

                    <small>
                      Rol registrado en el WMS
                    </small>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MODALS */}

      {dialog && (
        <div
          className="wms-users-modal-overlay"
          onMouseDown={(event) => {
            if (
              event.target === event.currentTarget &&
              !busy
            ) {
              setDialog(null);
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="wms-user-dialog-title"
            className={`wms-users-modal ${
              dialog === "permissions"
                ? "wms-users-modal--permissions"
                : ""
            }`}
          >
            {/* MODAL HEADER */}

            <header className="wms-users-modal-header">
              <h2 id="wms-user-dialog-title">
                {{
                  create: "Nuevo usuario",
                  edit: "Editar usuario",
                  permissions: "Gestionar permisos",
                  password: "Cambiar contraseña",
                  status: "Cambiar estado",
                  delete: "Eliminar usuario",
                }[dialog]}
              </h2>

              <button
                type="button"
                aria-label="Cerrar"
                disabled={busy}
                onClick={() => setDialog(null)}
              >
                <X />
              </button>
            </header>

            {/* ERROR */}

            {mutationError && (
              <p
                role="alert"
                className="wms-users-modal-help wms-users-modal-error"
              >
                {mutationError}
              </p>
            )}

            {/* CREATE / EDIT */}

            {(dialog === "create" ||
              dialog === "edit") && (
              <form
                className="wms-users-modal-form"
                onSubmit={(event) =>
                  void saveUser(event)
                }
              >
                <label>
                  Nombre completo

                  <input
                    autoFocus
                    required
                    disabled={busy}
                    maxLength={120}
                    value={form.name}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        name: event.target.value,
                      })
                    }
                  />
                </label>

                <label>
                  Correo electrónico

                  <input
                    type="email"
                    required
                    disabled={busy}
                    maxLength={160}
                    value={form.email}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        email: event.target.value,
                      })
                    }
                  />
                </label>

                <label>
                  Rol / Perfil

                  <select
                    disabled={busy}
                    value={form.role}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        role: event.target.value,
                      })
                    }
                  >
                    {(
                      roles.includes(form.role)
                        ? roles
                        : [form.role, ...roles]
                    ).map((role) => (
                      <option
                        key={role}
                        value={role}
                      >
                        {role}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  Teléfono (opcional)

                  <input
                    type="tel"
                    maxLength={30}
                    disabled={busy}
                    value={form.phone}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        phone: event.target.value,
                      })
                    }
                  />
                </label>

                <label>
                  ID de bodega (opcional)

                  <input
                    type="number"
                    min={1}
                    step={1}
                    disabled={busy}
                    value={form.warehouseId}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        warehouseId: event.target.value,
                      })
                    }
                  />
                </label>

                {/* CREATE PASSWORD */}

                {dialog === "create" && (
                  <>
                    <label>
                      Contraseña inicial

                      <input
                        type="password"
                        autoComplete="new-password"
                        minLength={MIN_PASSWORD_LENGTH}
                        required
                        disabled={busy}
                        value={form.password}
                        onChange={(event) =>
                          setForm({
                            ...form,
                            password: event.target.value,
                          })
                        }
                      />
                    </label>

                    <p className="wms-users-modal-help">
                      El usuario se crea sin permisos.
                      Asígnalos después desde
                      «Gestionar permisos».
                    </p>
                  </>
                )}

                <div className="wms-users-modal-actions">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setDialog(null)}
                  >
                    Cancelar
                  </button>

                  <button
                    type="submit"
                    className="is-primary"
                    disabled={
                      busy ||
                      (
                        dialog === "create" &&
                        form.password.length <
                          MIN_PASSWORD_LENGTH
                      )
                    }
                  >
                    {busy
                      ? "Guardando..."
                      : "Guardar"}
                  </button>
                </div>
              </form>
            )}

            {/* PERMISSIONS BY MODULE */}

            {dialog === "permissions" &&
              selectedUser && (
              <div className="wms-users-modal-form wms-users-permissions-form">
                <p>
                  Permisos de{" "}
                  <strong>
                    {selectedUser.name}
                  </strong>
                  . Organizados por módulo del WMS.
                </p>

                <div className="wms-users-permission-groups">
                  {permissionGroups.map(
                    ({ module, permissions }) => {
                      const active =
                        permissions.filter(
                          (item) =>
                            permissionDraft[
                              item.code
                            ] === true
                        ).length;

                      return (
                        <section
                          key={module}
                          className="wms-users-permission-group"
                          aria-label={`Permisos de ${prettify(module)}`}
                        >
                          <div className="wms-users-permission-group-heading">
                            <span className="wms-users-permission-group-title">
                              {prettify(module)}
                            </span>

                            <span className="wms-users-permission-count">
                              {active} de{" "}
                              {permissions.length} activos
                            </span>
                          </div>

                          <div className="wms-users-permission-list">
                            {permissions.map(
                              (item) => (
                                <label
                                  key={item.code}
                                  className="wms-users-permission-option"
                                >
                                  <input
                                    type="checkbox"
                                    disabled={busy}
                                    checked={
                                      permissionDraft[
                                        item.code
                                      ] === true
                                    }
                                    onChange={(event) =>
                                      setPermissionDraft(
                                        (old) => ({
                                          ...old,

                                          [item.code]:
                                            event.target
                                              .checked,
                                        })
                                      )
                                    }
                                  />

                                  <span>
                                    {prettify(
                                      item.permission
                                    )}
                                  </span>
                                </label>
                              )
                            )}
                          </div>
                        </section>
                      );
                    }
                  )}
                </div>

                <div className="wms-users-modal-actions">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setDialog(null)}
                  >
                    Cancelar
                  </button>

                  <button
                    type="button"
                    className="is-primary"
                    disabled={
                      busy ||
                      permissionGroups.length === 0
                    }
                    onClick={() =>
                      void savePermissions()
                    }
                  >
                    {busy
                      ? "Guardando..."
                      : "Guardar permisos"}
                  </button>
                </div>
              </div>
            )}

            {/* CHANGE PASSWORD */}

            {dialog === "password" &&
              selectedUser && (
              <form
                className="wms-users-modal-form"
                onSubmit={(event) =>
                  void submitPassword(event)
                }
              >
                <p>
                  Usuario:{" "}
                  <strong>
                    {selectedUser.name}
                  </strong>
                </p>

                <label>
                  Nueva contraseña

                  <input
                    type="password"
                    autoComplete="new-password"
                    minLength={MIN_PASSWORD_LENGTH}
                    required
                    disabled={busy}
                    value={password}
                    onChange={(event) =>
                      setPassword(
                        event.target.value
                      )
                    }
                  />
                </label>

                <div className="wms-users-modal-actions">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setDialog(null)}
                  >
                    Cancelar
                  </button>

                  <button
                    type="submit"
                    className="is-primary"
                    disabled={
                      busy ||
                      password.length <
                        MIN_PASSWORD_LENGTH
                    }
                  >
                    {busy
                      ? "Guardando..."
                      : "Cambiar contraseña"}
                  </button>
                </div>
              </form>
            )}

            {/* ACTIVATE / DEACTIVATE */}

            {dialog === "status" &&
              selectedUser && (
              <div className="wms-users-modal-form">
                <p>
                  ¿Deseas{" "}
                  <strong>
                    {selectedUser.status === "active"
                      ? "desactivar"
                      : "activar"}
                  </strong>{" "}
                  a{" "}
                  <strong>
                    {selectedUser.name}
                  </strong>
                  ?
                </p>

                {selectedUser.status ===
                  "active" && (
                  <p className="wms-users-modal-help">
                    La autenticación debe comprobar
                    el estado del usuario para impedir
                    nuevos accesos.
                  </p>
                )}

                <div className="wms-users-modal-actions">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setDialog(null)}
                  >
                    Cancelar
                  </button>

                  <button
                    type="button"
                    className="is-primary"
                    disabled={busy}
                    onClick={() =>
                      void changeStatus()
                    }
                  >
                    {busy
                      ? "Guardando..."
                      : selectedUser.status === "active"
                        ? "Desactivar"
                        : "Activar"}
                  </button>
                </div>
              </div>
            )}

            {/* DELETE */}

            {dialog === "delete" &&
              selectedUser && (
              <div className="wms-users-modal-form">
                <p>
                  ¿Eliminar a{" "}
                  <strong>
                    {selectedUser.name}
                  </strong>
                  ? Esta operación es irreversible.
                </p>

                <p className="wms-users-modal-help">
                  Si tiene historial, el backend
                  impedirá eliminarlo. En ese caso,
                  utiliza «Desactivar usuario».
                </p>

                <div className="wms-users-modal-actions">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setDialog(null)}
                  >
                    Cancelar
                  </button>

                  <button
                    type="button"
                    className="is-danger"
                    disabled={busy}
                    onClick={() =>
                      void deleteUser()
                    }
                  >
                    {busy
                      ? "Eliminando..."
                      : "Eliminar usuario"}
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
