import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ComponentType } from "react";
import {
  ChevronDown,
  Circle,
  MapPin,
  Menu,
  Settings2,
  ShieldCheck,
  UsersRound,
  X,
} from "lucide-react";
import "../styles/SettingsSidebar.css";

/** Identificadores de las pantallas. Puedes conectarlos a React Router. */
export type SettingsPageId =
  | "users"
  | "roles"
  | "groups"
  | "security"
  | "locations"
  | "warehouses"
  | "zones";

type IconType = ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;

type SubmenuItem = {
  id: SettingsPageId;
  label: string;
};

type MenuItem = {
  id: string;
  label: string;
  icon: IconType;
  submenu: SubmenuItem[];
};

const navItems: MenuItem[] = [
  {
    id: "users-permissions",
    label: "Usuarios y Permisos",
    icon: UsersRound,
    submenu: [
      { id: "users", label: "Usuarios" },
      { id: "roles", label: "Roles y Permisos" },
      { id: "groups", label: "Grupos de Acceso" },
      { id: "security", label: "Seguridad" },
    ],
  },
  {
    id: "locations-group",
    label: "Ubicaciones",
    icon: MapPin,
    submenu: [
      { id: "locations", label: "Listado de ubicaciones" },
      { id: "warehouses", label: "Bodegas" },
      { id: "zones", label: "Zonas y niveles" },
    ],
  },
];

type NavItemProps = {
  item: MenuItem;
  isOpen: boolean;
  isActive: boolean;
  activePage: SettingsPageId;
  onToggle: () => void;
  onSelect: (id: SettingsPageId) => void;
};

function NavItem({
  item,
  isOpen,
  isActive,
  activePage,
  onToggle,
  onSelect,
}: NavItemProps) {
  const contentRef = useRef<HTMLUListElement>(null);
  const [height, setHeight] = useState(0);
  const Icon = item.icon;
  const submenuId = `sv-submenu-${item.id}`;

  // Animación basada en la altura REAL del submenú, como en tu referencia.
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;

    const calculateHeight = () => {
      setHeight(isOpen ? content.scrollHeight : 0);
    };

    calculateHeight();
    if (!isOpen) return;

    const observer = new ResizeObserver(calculateHeight);
    observer.observe(content);
    return () => observer.disconnect();
  }, [isOpen]);

  return (
    <li className="sv-settings-nav-item">
      <button
        className={`sv-settings-nav-button ${isOpen ? "is-open" : ""} ${isActive ? "has-active-child" : ""}`}
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        aria-controls={submenuId}
      >
        <Icon size={19} strokeWidth={1.9} className="sv-settings-nav-icon" />
        <span className="sv-settings-nav-label">{item.label}</span>
        <ChevronDown size={18} className="sv-settings-nav-chevron" />
      </button>

      <div
        className="sv-settings-submenu"
        id={submenuId}
        style={{ height: `${height}px` }}
        aria-hidden={!isOpen}
      >
        <ul className="sv-settings-submenu-list" ref={contentRef}>
          {item.submenu.map((subItem) => (
            <li key={subItem.id}>
              <button
                type="button"
                className={`sv-settings-submenu-button ${activePage === subItem.id ? "is-active" : ""}`}
                onClick={() => onSelect(subItem.id)}
                tabIndex={isOpen ? 0 : -1}
                aria-current={activePage === subItem.id ? "page" : undefined}
              >
                <Circle size={6} fill="currentColor" strokeWidth={0} />
                <span>{subItem.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </li>
  );
}

export type SettingsSidebarProps = {
  /** Pantalla seleccionada desde la página padre. */
  activePage?: SettingsPageId;
  /** Llama aquí a navigate(...) o actualiza el contenido de la página. */
  onNavigate?: (id: SettingsPageId) => void;
};

export default function SettingsSidebar({
  activePage,
  onNavigate,
}: SettingsSidebarProps) {
  const [selectedPage, setSelectedPage] = useState<SettingsPageId>(activePage ?? "users");
  const [openId, setOpenId] = useState<string | null>("users-permissions");
  const [mobileOpen, setMobileOpen] = useState(false);

  const currentPage = activePage ?? selectedPage;

  // Si el padre cambia de pantalla, abre automáticamente su grupo.
  useEffect(() => {
    if (!activePage) return;
    setSelectedPage(activePage);
    const parent = navItems.find((item) => item.submenu.some((sub) => sub.id === activePage));
    if (parent) setOpenId(parent.id);
  }, [activePage]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [mobileOpen]);

  const selectPage = (id: SettingsPageId) => {
    setSelectedPage(id);
    onNavigate?.(id);
    setMobileOpen(false);
  };

  return (
    <>
      {/* Se muestra solo en pantallas pequeñas. No altera tu header existente. */}
      <button
        type="button"
        className="sv-settings-mobile-trigger"
        onClick={() => setMobileOpen((prev) => !prev)}
        aria-label={mobileOpen ? "Cerrar menú de ajustes" : "Abrir menú de ajustes"}
        aria-expanded={mobileOpen}
        aria-controls="sv-settings-sidebar"
      >
        {mobileOpen ? <X size={20} /> : <Menu size={20} />}
      </button>

      {mobileOpen && (
        <button
          className="sv-settings-backdrop"
          type="button"
          aria-label="Cerrar menú de ajustes"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside
        id="sv-settings-sidebar"
        className={`sv-settings-sidebar ${mobileOpen ? "is-mobile-open" : ""}`}
        aria-label="Configuración del WMS"
      >
        <div className="sv-settings-sidebar-heading">
          <Settings2 size={20} strokeWidth={1.8} />
          <span>Ajustes</span>
        </div>

        <nav aria-label="Secciones de ajustes" className="sv-settings-nav">
          <ul className="sv-settings-nav-list">
            {navItems.map((item) => (
              <NavItem
                key={item.id}
                item={item}
                isOpen={openId === item.id}
                isActive={item.submenu.some((sub) => sub.id === currentPage)}
                activePage={currentPage}
                onToggle={() => {
                  setOpenId((previous) => (previous === item.id ? null : item.id));
                }}
                onSelect={selectPage}
              />
            ))}
          </ul>
        </nav>

        <div className="sv-settings-sidebar-footer">
          <ShieldCheck size={15} />
          <span>Administración WMS</span>
        </div>
      </aside>
    </>
  );
}
