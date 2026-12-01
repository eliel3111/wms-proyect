
// =====================================================
// GARLAS CONTROL / SEÑOR VINO WMS
// SETTINGS ROUTES
// =====================================================

// wms-backend/routes/settingsRoutes.js

import express from "express";

import {
  authMiddleware
} from "../middleware/authMiddleware.js";

import {
  db
} from "../db.js";

// Todos los controllers estarán en un solo archivo.
// Importación tipo namespace para permitir agregar
// las funciones progresivamente sin romper el servidor.

import * as settingsController
  from "../controllers/settingsController.js";


const router = express.Router();


// =====================================================
// 1. MIDDLEWARE - VALIDAR USUARIO Y PERMISOS
// =====================================================

// Permisos almacenados en public.users.permissions:
//
// admin.users_manage
// admin.permissions_manage
//
// No confiamos solamente en req.user.role.
// Los permisos se consultan directamente en PostgreSQL.

function requireSettingsPermission(...requiredPermissions) {

  return async (req, res, next) => {

    try {

      // =============================================
      // 1. OBTENER USUARIO DEL JWT
      // =============================================

      const userId = Number(req.user?.id);

      if (
        !Number.isSafeInteger(userId) ||
        userId <= 0
      ) {

        return res.status(401).json({

          success: false,

          message:
            "Sesión no válida. Inicia sesión nuevamente."

        });

      }


      // =============================================
      // 2. CONSULTAR USUARIO EN POSTGRESQL
      // =============================================

      const result = await db.query(
        `
        SELECT
          id,
          full_name,
          email,
          role,
          is_active,
          permissions

        FROM public.users

        WHERE id = $1

        LIMIT 1
        `,
        [userId]
      );


      // =============================================
      // 3. VALIDAR QUE EL USUARIO EXISTA
      // =============================================

      if (result.rows.length === 0) {

        return res.status(403).json({

          success: false,

          message:
            "El usuario autenticado no existe."

        });

      }


      const user = result.rows[0];


      // =============================================
      // 4. VALIDAR QUE ESTÉ ACTIVO
      // =============================================

      if (user.is_active !== true) {

        return res.status(403).json({

          success: false,

          message:
            "Tu cuenta está desactivada."

        });

      }


      // =============================================
      // 5. VALIDAR PERMISOS
      // =============================================

      const adminPermissions =
        user.permissions?.admin ?? {};


      const hasPermission =
        requiredPermissions.some(
          permission =>
            adminPermissions[permission] === true
        );


      if (!hasPermission) {

        return res.status(403).json({

          success: false,

          message:
            "No tienes permisos para realizar esta operación."

        });

      }


      // =============================================
      // 6. GUARDAR USUARIO AUTORIZADO
      // =============================================

      // Disponible dentro de settingsController.js.
      // No contiene contraseñas ni tokens.

      req.settingsActor = {

        id: user.id,

        full_name: user.full_name,

        email: user.email,

        role: user.role,

        permissions: user.permissions

      };


      // =============================================
      // 7. CONTINUAR
      // =============================================

      return next();

    } catch (error) {

      console.error(
        "❌ [SETTINGS] Error validando permisos:",
        error
      );

      return res.status(500).json({

        success: false,

        message:
          "Error interno al validar los permisos."

      });

    }

  };

}


// =====================================================
// 2. MIDDLEWARE - CONTROLLER DISPONIBLE
// =====================================================

// Permite ir agregando funciones al controller
// sin que Node.js se detenga por exportaciones
// que todavía no se han creado.
//
// Cuando una función no existe, responde HTTP 501.

function useController(functionName) {

  return (req, res, next) => {

    const controller =
      settingsController[functionName];

    if (typeof controller !== "function") {

      console.error(
        `❌ [SETTINGS] Controller no implementado: ${functionName}`
      );

      return res.status(501).json({

        success: false,

        message:
          `La función ${functionName} todavía no está implementada.`

      });

    }

    return Promise.resolve(
      controller(req, res, next)
    ).catch(next);

  };

}


// =====================================================
// 3. AUTENTICACIÓN GENERAL
// =====================================================

// Todas las rutas de Settings necesitan JWT.

router.use(authMiddleware);


// =====================================================
// 4. PERMISOS REUTILIZABLES
// =====================================================

// Puede consultar y administrar usuarios.

const canManageUsers =
  requireSettingsPermission(
    "users_manage"
  );


// Puede administrar los permisos del sistema.

const canManagePermissions =
  requireSettingsPermission(
    "permissions_manage"
  );


// Puede consultar usuarios si tiene al menos
// uno de los dos permisos administrativos.

const canViewUsers =
  requireSettingsPermission(
    "users_manage",
    "permissions_manage"
  );


// =====================================================
// 5. GET - LISTADO DE USUARIOS
// =====================================================

// GET /api/settings/users
//
// Query:
// page=1
// limit=5
// status=all | active | inactive
// search=texto
//
// Devuelve:
// - Estadísticas
// - Usuarios
// - Roles
// - Catálogo de permisos
// - Paginación

router.get(
  "/users",
  canViewUsers,
  useController("getSettingsUsers")
);


// =====================================================
// 6. GET - DETALLE DE UN USUARIO
// =====================================================

// GET /api/settings/users/:id
//
// Devuelve la información individual del usuario.

router.get(
  "/users/:id",
  canViewUsers,
  useController("getSettingsUserById")
);


// =====================================================
// 7. POST - CREAR USUARIO
// =====================================================

// POST /api/settings/users
//
// Body:
// {
//   "name": "Nuevo Usuario",
//   "email": "usuario@empresa.com",
//   "password": "ContraseñaSegura",
//   "role": "user"
// }
//
// El controller debe guardar permisos
// vacíos por defecto, nunca permisos admin.

router.post(
  "/users",
  canManageUsers,
  useController("createSettingsUser")
);


// =====================================================
// 8. PUT - EDITAR USUARIO
// =====================================================

// PUT /api/settings/users/:id
//
// Body:
// {
//   "name": "Nombre Actualizado",
//   "email": "nuevo@empresa.com",
//   "role": "user"
// }
//
// No debe modificar password_hash
// ni permissions mediante esta ruta.

router.put(
  "/users/:id",
  canManageUsers,
  useController("updateSettingsUser")
);


// =====================================================
// 9. PUT - MODIFICAR PERMISOS
// =====================================================

// PUT /api/settings/users/:id/permissions
//
// Body:
// {
//   "permissions": {
//     "admin": {
//       "users_manage": true,
//       "permissions_manage": false
//     },
//     "inventory": {
//       "count_full": true
//     }
//   }
// }
//
// Esta operación necesita específicamente
// admin.permissions_manage.

router.put(
  "/users/:id/permissions",
  canManagePermissions,
  useController("saveSettingsUserPermissions")
);


// =====================================================
// 10. PATCH - CAMBIAR CONTRASEÑA
// =====================================================

// PATCH /api/settings/users/:id/password
//
// Body:
// {
//   "password": "NuevaContraseñaSegura"
// }
//
// El controller debe utilizar bcrypt
// e invalidar las sesiones existentes.

router.patch(
  "/users/:id/password",
  canManageUsers,
  useController("changeSettingsUserPassword")
);


// =====================================================
// 11. PATCH - ACTIVAR / DESACTIVAR USUARIO
// =====================================================

// PATCH /api/settings/users/:id/status
//
// Body:
// {
//   "is_active": false
// }
//
// El controller debe impedir:
// - Desactivar la propia cuenta.
// - Desactivar al último administrador.
// - Mantener sesiones válidas de usuarios desactivados.

router.patch(
  "/users/:id/status",
  canManageUsers,
  useController("changeSettingsUserStatus")
);


// =====================================================
// 12. DELETE - ELIMINAR USUARIO
// =====================================================

// DELETE /api/settings/users/:id
//
// El controller debe validar relaciones
// existentes antes de eliminar el registro.
//
// Recomendación:
// Si el usuario ya tiene historial operativo,
// desactivarlo en lugar de eliminarlo.

router.delete(
  "/users/:id",
  canManageUsers,
  useController("deleteSettingsUser")
);


// =====================================================
// 13. EXPORTAR ROUTER
// =====================================================

export default router;
