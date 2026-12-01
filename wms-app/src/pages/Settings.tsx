
import { useState } from "react";

import SettingsSidebar, {
  type SettingsPageId,
} from "../components/SettingsSidebar";

import SettingsUsers from "../components/SettingsUsers";

const titles: Record<SettingsPageId, string> = {
  users: "Usuarios",
  roles: "Roles y Permisos",
  groups: "Grupos de Acceso",
  security: "Seguridad",
  locations: "Listado de ubicaciones",
  warehouses: "Bodegas",
  zones: "Zonas y niveles",
};

export default function SettingsPageExample() {

  // ==========================================
  // PÁGINA SELECCIONADA
  // ==========================================

  const [selected, setSelected] =
    useState<SettingsPageId>("users");

  // ==========================================
  // RENDERIZAR CONTENIDO
  // ==========================================

  const renderContent = () => {

    switch (selected) {

      // ======================================
      // USUARIOS
      // ======================================

      case "users":
        return <SettingsUsers />;

      // ======================================
      // ROLES Y PERMISOS
      // ======================================

      case "roles":
        return (
          <div>
            <h1>Roles y Permisos</h1>
            <p>
              Configura los roles y permisos
              de acceso del sistema.
            </p>
          </div>
        );

      // ======================================
      // GRUPOS DE ACCESO
      // ======================================

      case "groups":
        return (
          <div>
            <h1>Grupos de Acceso</h1>
            <p>
              Administra los grupos de
              usuarios del sistema.
            </p>
          </div>
        );

      // ======================================
      // SEGURIDAD
      // ======================================

      case "security":
        return (
          <div>
            <h1>Seguridad</h1>
            <p>
              Configura las políticas de
              seguridad del WMS.
            </p>
          </div>
        );

      // ======================================
      // UBICACIONES
      // ======================================

      case "locations":
        return (
          <div>
            <h1>Listado de ubicaciones</h1>
            <p>
              Administra las ubicaciones
              del almacén.
            </p>
          </div>
        );

      // ======================================
      // BODEGAS
      // ======================================

      case "warehouses":
        return (
          <div>
            <h1>Bodegas</h1>
            <p>
              Configura las bodegas del WMS.
            </p>
          </div>
        );

      // ======================================
      // ZONAS Y NIVELES
      // ======================================

      case "zones":
        return (
          <div>
            <h1>Zonas y niveles</h1>
            <p>
              Configura las zonas, tramos
              y niveles de almacenamiento.
            </p>
          </div>
        );

      // ======================================
      // DEFAULT
      // ======================================

      default:
        return (
          <div>
            <h1>{titles[selected]}</h1>
            <p>Página en desarrollo.</p>
          </div>
        );
    }
  };

  // ==========================================
  // COMPONENTE PRINCIPAL
  // ==========================================

  return (
    <div className="sv-settings-layout">

      {/* SIDEBAR */}
      <SettingsSidebar
        activePage={selected}
        onNavigate={setSelected}
      />

      {/* CONTENIDO PRINCIPAL */}
      <main className="sv-settings-page-content">
        {renderContent()}
      </main>

    </div>
  );
}
