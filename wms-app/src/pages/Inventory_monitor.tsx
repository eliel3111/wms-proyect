
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { ComponentType } from "react";

import {
  Activity,
  BarChart3,
  ChevronDown,
  Circle,
  Clipboard,
  ClipboardList,
  History,
  Menu,
  Monitor,
  Package,
  PackageOpen,
  ShieldCheck,
  Truck,
  X,
} from "lucide-react";

// =====================================================
// COMPONENTES - PICKING
// =====================================================

import PickingProcess
  from "../components/PickingProcess.tsx";

import PickingActive
  from "../components/PickingActive.tsx";

import ConduceDispatches
  from "../components/ConduceDispatches.tsx";

import PedidosAsignadosMonitor
  from "../components/PedidosAsignadosMonitor.tsx";

// =====================================================
// COMPONENTES - INVENTARIO
// =====================================================

import InventoryLive
  from "../components/InventoryLive.tsx";

import InventorySession
  from "../components/InventorySession.tsx";

import InventoryReport
  from "../components/InventoryReport";

import InventoryHistory
  from "../components/InventoryHistory.tsx";

import MobileBlocker
  from "../components/MobileBlocker.tsx";

// =====================================================
// ESTILOS
// =====================================================

import "../styles/picking.css";
import "../styles/SettingsSidebar.css";
import "../styles/InventoryMonitor.css";


// =====================================================
// 1. TIPOS DE PANTALLAS
// =====================================================

type MonitorView =

  // PICKING

  | "picking-process"
  | "pickers-active"
  | "assigned-orders"
  | "dispatches"

  // INVENTARIO

  | "inventory-session"
  | "inventory-posted"
  | "inventory-report"
  | "inventory-history";


// =====================================================
// 2. TIPOS DE NAVEGACIÓN
// =====================================================

type IconType = ComponentType<{
  size?: number;
  strokeWidth?: number;
  className?: string;
}>;


type SubmenuItem = {
  id: MonitorView;
  label: string;
  icon: IconType;
};


type MonitorNavGroup = {
  id: string;
  label: string;
  icon: IconType;
  submenu: SubmenuItem[];
};


// =====================================================
// 3. GRUPOS DEL SIDEBAR
// =====================================================

// Picking aparece primero.
// Inventario aparece segundo.

const monitorNavItems: MonitorNavGroup[] = [

  // ===================================================
  // PICKING
  // ===================================================

  {
    id: "picking",

    label: "Picking",

    icon: Package,

    submenu: [

      {
        id: "picking-process",
        label: "Proceso de Picking",
        icon: Activity,
      },

      {
        id: "pickers-active",
        label: "Pickers",
        icon: Package,
      },

      {
        id: "assigned-orders",
        label: "Pedidos Asignados",
        icon: ClipboardList,
      },

      {
        id: "dispatches",
        label: "Conduce de Despachos",
        icon: Truck,
      },

    ],

  },

  // ===================================================
  // INVENTARIO
  // ===================================================

  {
    id: "inventory",

    label: "Inventario",

    icon: PackageOpen,

    submenu: [

      {
        id: "inventory-session",
        label: "Método Inventario",
        icon: BarChart3,
      },

      {
        id: "inventory-posted",
        label: "Pantalla Monitor",
        icon: Monitor,
      },

      {
        id: "inventory-report",
        label: "Reportes Finales",
        icon: Clipboard,
      },

      {
        id: "inventory-history",
        label: "Historial de Inventarios",
        icon: History,
      },

    ],

  },

];


// =====================================================
// 4. PROPIEDADES DEL GRUPO DESPLEGABLE
// =====================================================

type MonitorNavItemProps = {
  item: MonitorNavGroup;
  isOpen: boolean;
  activeView: MonitorView;
  onToggle: () => void;
  onSelect: (view: MonitorView) => void;
};


// =====================================================
// 5. COMPONENTE DEL GRUPO DESPLEGABLE
// =====================================================

function MonitorNavItem({

  item,
  isOpen,
  activeView,
  onToggle,
  onSelect,

}: MonitorNavItemProps) {

  // ===================================================
  // REFERENCIA DEL SUBMENÚ
  // ===================================================

  const contentRef =
    useRef<HTMLUListElement>(null);


  // ===================================================
  // ALTURA PARA ANIMACIÓN
  // ===================================================

  const [height, setHeight] =
    useState(0);


  // ===================================================
  // ÍCONO DEL GRUPO
  // ===================================================

  const Icon = item.icon;


  // ===================================================
  // ID ÚNICO DEL SUBMENÚ
  // ===================================================

  const submenuId =
    `sv-monitor-submenu-${item.id}`;


  // ===================================================
  // VERIFICAR SI CONTIENE LA VISTA ACTIVA
  // ===================================================

  const hasActiveChild =
    item.submenu.some(
      (subItem) =>
        subItem.id === activeView
    );


  // ===================================================
  // 6. ANIMAR APERTURA Y CIERRE
  // ===================================================

  useLayoutEffect(() => {

    const content = contentRef.current;

    if (!content) {
      return;
    }


    const calculateHeight = () => {

      setHeight(

        isOpen
          ? content.scrollHeight
          : 0

      );

    };


    // Calcular la altura inicial.

    calculateHeight();


    if (!isOpen) {
      return;
    }


    // Actualizar altura si cambia el contenido.

    if (
      typeof ResizeObserver === "undefined"
    ) {
      return;
    }


    const observer =
      new ResizeObserver(calculateHeight);


    observer.observe(content);


    return () => {

      observer.disconnect();

    };

  }, [isOpen, item.submenu]);


  // ===================================================
  // 7. RENDER DEL GRUPO
  // ===================================================

  return (

    <li className="sv-settings-nav-item">

      {/* ==============================================
          BOTÓN PRINCIPAL DEL GRUPO
      ============================================== */}

      <button

        type="button"

        className={`sv-settings-nav-button ${
          isOpen ? "is-open" : ""
        } ${
          hasActiveChild
            ? "has-active-child"
            : ""
        }`}

        onClick={onToggle}

        aria-expanded={isOpen}

        aria-controls={submenuId}

      >

        <Icon

          size={19}

          strokeWidth={1.9}

          className="sv-settings-nav-icon"

        />


        <span className="sv-settings-nav-label">

          {item.label}

        </span>


        <ChevronDown

          size={18}

          className="sv-settings-nav-chevron"

        />

      </button>


      {/* ==============================================
          CONTENEDOR DEL SUBMENÚ
      ============================================== */}

      <div

        className="sv-settings-submenu"

        id={submenuId}

        style={{

          height: `${height}px`

        }}

        aria-hidden={!isOpen}

      >

        <ul

          className="sv-settings-submenu-list"

          ref={contentRef}

        >

          {item.submenu.map((subItem) => {

            const SubIcon = subItem.icon;

            const isActive =
              activeView === subItem.id;


            return (

              <li key={subItem.id}>

                <button

                  type="button"

                  className={`sv-settings-submenu-button ${
                    isActive
                      ? "is-active"
                      : ""
                  }`}

                  onClick={() =>
                    onSelect(subItem.id)
                  }

                  tabIndex={
                    isOpen ? 0 : -1
                  }

                  aria-current={
                    isActive
                      ? "page"
                      : undefined
                  }

                >

                  {/* CÍRCULO DE NAVEGACIÓN */}

                  <Circle

                    size={6}

                    fill="currentColor"

                    strokeWidth={0}

                  />


                  {/* ÍCONO DE LA OPCIÓN */}

                  <SubIcon

                    size={16}

                    strokeWidth={1.8}

                  />


                  {/* TÍTULO */}

                  <span>

                    {subItem.label}

                  </span>

                </button>

              </li>

            );

          })}

        </ul>

      </div>

    </li>

  );

}


// =====================================================
// 8. PÁGINA PRINCIPAL
// =====================================================

export default function MonitorInventory() {

  // ===================================================
  // ESTADO MOBILE
  // ===================================================

  const [isMobile, setIsMobile] = useState(

    () =>

      typeof window !== "undefined"

        ? window.matchMedia(
            "(max-width: 768px)"
          ).matches

        : false

  );


  // ===================================================
  // MENÚ MOBILE
  // ===================================================

  const [
    mobileMenuOpen,
    setMobileMenuOpen
  ] = useState(false);


  // ===================================================
  // 9. VISTA INICIAL
  // ===================================================

  // El sistema abre directamente:
  // Proceso de Picking.

  const [view, setView] =
    useState<MonitorView>(
      "picking-process"
    );


  // ===================================================
  // 10. GRUPO INICIAL
  // ===================================================

  // Picking estará abierto desde el primer render.
  // Inventario estará cerrado inicialmente.

  const [openId, setOpenId] =
    useState<string | null>(
      "picking"
    );


  // ===================================================
  // 11. DETECTAR CAMBIO DE PANTALLA
  // ===================================================

  useEffect(() => {

    const mq = window.matchMedia(
      "(max-width: 768px)"
    );


    const apply = () => {

      setIsMobile(mq.matches);


      if (mq.matches) {

        setMobileMenuOpen(false);

      }

    };


    apply();


    if (mq.addEventListener) {

      mq.addEventListener(
        "change",
        apply
      );

    } else {

      mq.addListener(apply);

    }


    return () => {

      if (mq.removeEventListener) {

        mq.removeEventListener(
          "change",
          apply
        );

      } else {

        mq.removeListener(apply);

      }

    };

  }, []);


  // ===================================================
  // 12. CERRAR MENÚ MÓVIL CON ESCAPE
  // ===================================================

  useEffect(() => {

    if (!mobileMenuOpen) {
      return;
    }


    const onEscape = (
      event: KeyboardEvent
    ) => {

      if (event.key === "Escape") {

        setMobileMenuOpen(false);

      }

    };


    window.addEventListener(
      "keydown",
      onEscape
    );


    return () => {

      window.removeEventListener(
        "keydown",
        onEscape
      );

    };

  }, [mobileMenuOpen]);


  // ===================================================
  // 13. CAMBIAR DE VISTA
  // ===================================================

  const selectView = (
    nextView: MonitorView
  ) => {

    // Seleccionar pantalla.

    setView(nextView);


    // Encontrar el grupo al que pertenece.

    const group = monitorNavItems.find(

      (item) =>

        item.submenu.some(
          (subItem) =>
            subItem.id === nextView
        )

    );


    // Abrir automáticamente su grupo.

    if (group) {

      setOpenId(group.id);

    }


    // Cerrar menú móvil.

    setMobileMenuOpen(false);

  };


  // ===================================================
  // 14. CAMBIAR GRUPO DESPLEGABLE
  // ===================================================

  const toggleGroup = (
    groupId: string
  ) => {

    setOpenId(

      (previous) =>

        previous === groupId
          ? null
          : groupId

    );

  };


  // ===================================================
  // 15. BLOQUEADOR MOBILE ORIGINAL
  // ===================================================

  // Mantiene el comportamiento que ya utilizaba
  // esta página en pantallas de hasta 768px.

  if (isMobile) {

    return (

      <MobileBlocker
        isMobile={isMobile}
      />

    );

  }


  // ===================================================
  // 16. RENDER PRINCIPAL
  // ===================================================

  return (

    <div className="wms-inventory-page">

      {/* ==============================================
          BOTÓN DEL MENÚ MÓVIL
      ============================================== */}

      <button

        type="button"

        className="sv-settings-mobile-trigger"

        aria-label={

          mobileMenuOpen

            ? "Cerrar menú de Pantalla Monitor"

            : "Abrir menú de Pantalla Monitor"

        }

        aria-expanded={mobileMenuOpen}

        aria-controls="sv-inventory-sidebar"

        onClick={() =>

          setMobileMenuOpen(

            (previous) => !previous

          )

        }

      >

        {mobileMenuOpen

          ? <X size={20} />

          : <Menu size={20} />

        }

      </button>


      {/* ==============================================
          FONDO DEL MENÚ MOBILE
      ============================================== */}

      {mobileMenuOpen && (

        <button

          type="button"

          className="sv-settings-backdrop"

          aria-label="Cerrar menú de Pantalla Monitor"

          onClick={() =>
            setMobileMenuOpen(false)
          }

        />

      )}


      {/* ==============================================
          SIDEBAR PRINCIPAL
      ============================================== */}

      <aside

        id="sv-inventory-sidebar"

        className={`sv-settings-sidebar ${
          mobileMenuOpen
            ? "is-mobile-open"
            : ""
        }`}

        aria-label="Pantalla Monitor"

      >

        {/* ==========================================
            ENCABEZADO
        ========================================== */}

        <div className="sv-settings-sidebar-heading">

          <Monitor

            size={20}

            strokeWidth={1.8}

          />

          <span>

            Pantalla Monitor

          </span>

        </div>


        {/* ==========================================
            NAVEGACIÓN
            1. PICKING
            2. INVENTARIO
        ========================================== */}

        <nav

          aria-label="Secciones del monitor WMS"

          className="sv-settings-nav"

        >

          <ul className="sv-settings-nav-list">

            {monitorNavItems.map((item) => (

              <MonitorNavItem

                key={item.id}

                item={item}

                isOpen={
                  openId === item.id
                }

                activeView={view}

                onToggle={() =>
                  toggleGroup(item.id)
                }

                onSelect={selectView}

              />

            ))}

          </ul>

        </nav>


        {/* ==========================================
            FOOTER
        ========================================== */}

        <div className="sv-settings-sidebar-footer">

          <ShieldCheck size={15} />

          <span>

            Monitoreo WMS

          </span>

        </div>

      </aside>


      {/* ==============================================
          CONTENIDO PRINCIPAL
      ============================================== */}

      <main

        className="sv-settings-page-content wms-inventory-page-content"

        aria-label="Contenido principal del monitor"

      >

        {/* ==========================================
            PICKING - PROCESO
        ========================================== */}

        {view === "picking-process" && (

          <PickingProcess />

        )}


        {/* ==========================================
            PICKING - PICKERS
        ========================================== */}

        {view === "pickers-active" && (

          <PickingActive />

        )}


        {/* ==========================================
            PICKING - PEDIDOS ASIGNADOS
        ========================================== */}

        {view === "assigned-orders" && (

          <PedidosAsignadosMonitor />

        )}


        {/* ==========================================
            PICKING - CONDUCES DE DESPACHOS
        ========================================== */}

        {view === "dispatches" && (

          <ConduceDispatches />

        )}


        {/* ==========================================
            INVENTARIO - MÉTODO DE INVENTARIO
        ========================================== */}

        {view === "inventory-session" && (

          <InventorySession />

        )}


        {/* ==========================================
            INVENTARIO - PANTALLA MONITOR
        ========================================== */}

        {view === "inventory-posted" && (

          <InventoryLive />

        )}


        {/* ==========================================
            INVENTARIO - REPORTES FINALES
        ========================================== */}

        {view === "inventory-report" && (

          <InventoryReport />

        )}


        {/* ==========================================
            INVENTARIO - HISTORIAL
        ========================================== */}

        {view === "inventory-history" && (

          <InventoryHistory />

        )}

      </main>

    </div>

  );

}
