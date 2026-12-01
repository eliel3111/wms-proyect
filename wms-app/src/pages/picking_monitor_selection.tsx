import { useEffect, useState } from "react";
import {
  Activity,
  ClipboardList,
  Menu,
  Package,
  Truck,
  X,
} from "lucide-react";

import "../styles/picking.css";
import PickingProcess from "../components/PickingProcess.tsx";
import PickingActive from "../components/PickingActive.tsx";
import ConduceDispatches from "../components/ConduceDispatches.tsx";
import PedidosAsignadosMonitor from "../components/PedidosAsignadosMonitor.tsx";

type MonitorView =
  | "picking-process"
  | "pickers-active"
  | "assigned-orders"
  | "dispatches";

const navigation = [
  {
    id: "picking-process",
    label: "Proceso de Picking",
    Icon: Activity,
  },
  {
    id: "pickers-active",
    label: "Pickers",
    Icon: Package,
  },
  {
    id: "assigned-orders",
    label: "Pedidos Asignados",
    Icon: ClipboardList,
  },
  {
    id: "dispatches",
    label: "Conduce de Despachos",
    Icon: Truck,
  },
] as const;

export default function MonitorPicking() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [view, setView] =
    useState<MonitorView>("picking-process");

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 768px)");

    const apply = () => {
      if (!mq.matches) setMobileMenuOpen(false);
    };

    apply();

    if (mq.addEventListener) {
      mq.addEventListener("change", apply);
    } else {
      mq.addListener(apply);
    }

    return () => {
      if (mq.removeEventListener) {
        mq.removeEventListener("change", apply);
      } else {
        mq.removeListener(apply);
      }
    };
  }, []);

  const handleViewChange = (nextView: MonitorView) => {
    setView(nextView);
    setMobileMenuOpen(false);
  };

  const closeMobileMenu = () => setMobileMenuOpen(false);

  const currentTitle =
    navigation.find((item) => item.id === view)?.label;

  const renderNavigation = () => (
    <nav className="nav">
      {navigation.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          className={`sidebar-button ${
            view === id ? "active" : ""
          }`}
          onClick={() => handleViewChange(id)}
          aria-current={view === id ? "page" : undefined}
        >
          <Icon size={22} aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );

  return (
    <div className="appShell">
      <aside
        className="sidebar sidebarDesktop"
        aria-label="Sidebar desktop"
      >
        <div className="sidebarInner">
          <h3>Sidebar</h3>
          {renderNavigation()}
        </div>
      </aside>

      <header
        className="mobileHeader"
        aria-label="Header móvil"
      >
        <button
          className="mobileToggle"
          type="button"
          aria-label={
            mobileMenuOpen ? "Cerrar menú" : "Abrir menú"
          }
          aria-expanded={mobileMenuOpen}
          onClick={() =>
            setMobileMenuOpen((open) => !open)
          }
        >
          {mobileMenuOpen ? (
            <X size={22} />
          ) : (
            <Menu size={22} />
          )}
        </button>

        <div className="mobileTitle">
          {currentTitle}
        </div>
      </header>

      <div
        className={`backdrop ${
          mobileMenuOpen ? "show" : ""
        }`}
        onClick={closeMobileMenu}
        aria-hidden={!mobileMenuOpen}
      />

      <aside
        className={`sidebar sidebarMobileDrawer ${
          mobileMenuOpen ? "open" : ""
        }`}
        aria-label="Sidebar móvil"
      >
        <div className="sidebarInner">
          <div className="drawerTop">
            <strong>Menú</strong>

            <button
              className="closeBtn"
              onClick={closeMobileMenu}
              type="button"
              aria-label="Cerrar menú"
            >
              <X size={20} />
            </button>
          </div>

          {renderNavigation()}
        </div>
      </aside>

      <main
        className="main"
        aria-label="Contenido principal"
      >
        {view === "pickers-active" && (
          <PickingActive />
        )}

        {view === "picking-process" && (
          <PickingProcess />
        )}

        {view === "assigned-orders" && (
          <PedidosAsignadosMonitor />
        )}

        {view === "dispatches" && (
          <ConduceDispatches />
        )}
      </main>
    </div>
  );
}