
/* =====================================================
   GARLAS CONTROL / SEÑOR VINO WMS
   SETTINGS CONTROLLER
===================================================== */

// wms-backend/controllers/settingsController.js

import db from "../db.js";
import bcrypt from "bcryptjs";

/* =====================================================
   1. CONFIGURACIÓN GENERAL
===================================================== */

// Campos públicos que pueden devolverse al frontend.
// Nunca incluir password_hash ni refresh_token.

const USER_FIELDS = `
  id,
  full_name,
  email,
  role,
  phone,
  warehouse_id,
  is_active,
  (last_login AT TIME ZONE 'UTC') AS last_login,
  (created_at AT TIME ZONE 'UTC') AS created_at,
  (updated_at AT TIME ZONE 'UTC') AS updated_at,
  permissions
`;

const ADMIN_USERS =
  '{"admin":{"users_manage":true}}';

const ADMIN_PERMISSIONS =
  '{"admin":{"permissions_manage":true}}';


/* =====================================================
   2. ERRORES CONTROLADOS
===================================================== */

class HttpError extends Error {

  constructor(status, message) {
    super(message);
    this.status = status;
  }

}

const own = (object, key) =>
  Object.prototype.hasOwnProperty.call(object, key);

const isObject = (value) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value);


/* =====================================================
   3. VALIDAR ID
===================================================== */

function positiveId(value) {

  if (!/^[1-9]\d*$/.test(String(value ?? ""))) {

    throw new HttpError(
      400,
      "El ID del usuario no es válido."
    );

  }

  const id = Number(value);

  if (!Number.isSafeInteger(id)) {

    throw new HttpError(
      400,
      "El ID del usuario no es válido."
    );

  }

  return id;

}


/* =====================================================
   4. VALIDACIONES GENERALES
===================================================== */

function validateText(
  value,
  label,
  max,
  required = true
) {

  if (typeof value !== "string") {

    throw new HttpError(
      400,
      `${label} debe ser texto.`
    );

  }

  const text = value.trim();

  if (
    (required && !text) ||
    text.length > max
  ) {

    throw new HttpError(
      400,
      `${label} debe tener entre 1 y ${max} caracteres.`
    );

  }

  return text;

}


function validateEmail(value) {

  const email = validateText(
    value,
    "El correo electrónico",
    160
  ).toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {

    throw new HttpError(
      400,
      "El correo electrónico no tiene un formato válido."
    );

  }

  return email;

}



function validatePassword(value) {

  if (
    typeof value !== "string" ||
    value.length < 4
  ) {

    throw new HttpError(
      400,
      "La contraseña debe tener al menos 4 caracteres."
    );

  }

  return value;

}



function validateOptionalPhone(value) {

  if (value == null || value === "") {
    return null;
  }

  return validateText(
    value,
    "El teléfono",
    30
  );

}


function validateOptionalWarehouse(value) {

  if (value == null || value === "") {
    return null;
  }

  const id = Number(value);

  if (
    !Number.isSafeInteger(id) ||
    id <= 0
  ) {

    throw new HttpError(
      400,
      "warehouse_id debe ser un número entero positivo o null."
    );

  }

  return id;

}


/* =====================================================
   5. MANEJO CENTRALIZADO DE ERRORES
===================================================== */

function handleError(res, error, context) {

  if (error instanceof HttpError) {

    return res.status(error.status).json({

      success: false,
      message: error.message

    });

  }

  // Registro duplicado.

  if (error?.code === "23505") {

    return res.status(409).json({

      success: false,

      message:
        "Ya existe un usuario con esos datos (posiblemente el correo electrónico)."

    });

  }

  // Restricción de clave foránea.

  if (error?.code === "23503") {

    return res.status(409).json({

      success: false,

      message:
        "No se puede completar la operación porque existen datos relacionados."

    });

  }

  if (
    ["23502", "23514", "22P02"].includes(
      error?.code
    )
  ) {

    return res.status(400).json({

      success: false,

      message:
        "Los datos enviados no son válidos para la base de datos."

    });

  }

  console.error(
    `❌ [SETTINGS] ${context}:`,
    error
  );

  return res.status(500).json({

    success: false,

    message:
      "Ocurrió un error al procesar la solicitud."

  });

}


/* =====================================================
   6. OBTENER USUARIO POR ID
===================================================== */

async function loadUser(
  client,
  id,
  lock = false
) {

  const { rows } = await client.query(

    `
      SELECT
        ${USER_FIELDS}

      FROM public.users

      WHERE id = $1

      ${lock ? "FOR UPDATE" : ""}
    `,

    [id]

  );

  if (!rows.length) {

    throw new HttpError(
      404,
      "Usuario no encontrado."
    );

  }

  return rows[0];

}


/* =====================================================
   7. VALIDAR ROL
===================================================== */

async function validateRole(client, role) {

  // Los roles actuales provienen de public.users.role.
  // No permitir inventar un rol administrativo.

  const { rows } = await client.query(

    `
      SELECT 1

      FROM public.users

      WHERE role = $1

      LIMIT 1
    `,

    [role]

  );

  if (
    role !== "user" &&
    !rows.length
  ) {

    throw new HttpError(
      400,
      "Ese rol no existe actualmente en el WMS."
    );

  }

}


/* =====================================================
   8. VALIDAR CORREO DUPLICADO
===================================================== */

async function assertUniqueEmail(
  client,
  email,
  excludedId = 0
) {

  const { rows } = await client.query(

    `
      SELECT id

      FROM public.users

      WHERE LOWER(email) = LOWER($1)
        AND id <> $2

      LIMIT 1
    `,

    [
      email,
      excludedId
    ]

  );

  if (rows.length) {

    throw new HttpError(
      409,
      "El correo electrónico ya está registrado."
    );

  }

}


/* =====================================================
   9. PROTEGER ÚLTIMO ADMINISTRADOR
===================================================== */

async function ensureAdminCoverage(
  client,
  targetId,
  nextActive,
  nextPermissions
) {

  // Evita eliminar los últimos permisos que
  // permiten administrar usuarios y permisos.

  const { rows } = await client.query(

    `
      SELECT

        COUNT(*) FILTER (
          WHERE permissions @> $2::jsonb
        )::int AS users_managers,

        COUNT(*) FILTER (
          WHERE permissions @> $3::jsonb
        )::int AS permission_managers

      FROM public.users

      WHERE is_active = TRUE
        AND id <> $1
    `,

    [
      targetId,
      ADMIN_USERS,
      ADMIN_PERMISSIONS
    ]

  );

  const nextUsersManager =
    nextActive &&
    nextPermissions?.admin?.users_manage === true;

  const nextPermissionsManager =
    nextActive &&
    nextPermissions?.admin?.permissions_manage === true;


  if (
    rows[0].users_managers === 0 &&
    !nextUsersManager
  ) {

    throw new HttpError(
      409,
      "Debes conservar al menos un usuario activo con admin.users_manage."
    );

  }


  if (
    rows[0].permission_managers === 0 &&
    !nextPermissionsManager
  ) {

    throw new HttpError(
      409,
      "Debes conservar al menos un usuario activo con admin.permissions_manage."
    );

  }

}


/* =====================================================
   10. VALIDAR PERMISOS JSONB
===================================================== */

async function validatePermissionMap(
  client,
  value
) {

  if (
    !isObject(value) ||
    Object.keys(value).length > 100
  ) {

    throw new HttpError(
      400,
      "permissions debe ser un objeto de módulos válido."
    );

  }


  // Consultar los permisos existentes en la BD.

  const { rows } = await client.query(`

    SELECT DISTINCT

      module.key AS module,

      permission.key AS permission

    FROM public.users AS u

    CROSS JOIN LATERAL jsonb_each(

      CASE
        WHEN jsonb_typeof(u.permissions) = 'object'
        THEN u.permissions
        ELSE '{}'::jsonb
      END

    ) AS module(key, value)

    CROSS JOIN LATERAL jsonb_each(

      CASE
        WHEN jsonb_typeof(module.value) = 'object'
        THEN module.value
        ELSE '{}'::jsonb
      END

    ) AS permission(key, value)

    WHERE jsonb_typeof(permission.value) = 'boolean'

  `);


  const known = new Set(

    rows.map(
      (row) => `${row.module}.${row.permission}`
    )

  );


  const cleaned = Object.create(null);

  let count = 0;


  for (
    const [module, entries]
    of Object.entries(value)
  ) {

    if (!isObject(entries)) {

      throw new HttpError(
        400,
        `El módulo ${module} es inválido.`
      );

    }

    cleaned[module] = Object.create(null);


    for (
      const [permission, enabled]
      of Object.entries(entries)
    ) {

      count += 1;

      if (
        count > 500 ||
        typeof enabled !== "boolean" ||
        !known.has(`${module}.${permission}`)
      ) {

        throw new HttpError(
          400,
          `Permiso inválido o no registrado: ${module}.${permission}.`
        );

      }

      cleaned[module][permission] = enabled;

    }

  }

  return cleaned;

}


/* =====================================================
   11. TRANSACCIONES PARA ESCRITURAS
===================================================== */

async function mutate(
  req,
  res,
  requiredPermission,
  action
) {

  let client;

  try {

    client = await db.connect();

    await client.query("BEGIN");


    // Serializar las operaciones administrativas
    // realizadas desde este controller.

    await client.query(
      "SELECT pg_advisory_xact_lock(20261130, 1)"
    );


    // ================================================
    // VALIDAR NUEVAMENTE ACTOR EN LA BD
    // ================================================

    const actorId = positiveId(
      req.user?.id
    );


    const { rows } = await client.query(

      `
        SELECT
          id,
          is_active,
          permissions

        FROM public.users

        WHERE id = $1

        FOR UPDATE
      `,

      [actorId]

    );


    const actor = rows[0];


    if (
      !actor?.is_active ||
      actor.permissions?.admin?.[requiredPermission] !== true
    ) {

      throw new HttpError(
        403,
        "No tienes permisos para realizar esta operación."
      );

    }


    // ================================================
    // EJECUTAR ACCIÓN
    // ================================================

    const result = await action(
      client,
      actorId
    );


    // ================================================
    // CONFIRMAR TRANSACCIÓN
    // ================================================

    await client.query("COMMIT");


    return res.status(
      result.status ?? 200
    ).json({

      success: true,

      message: result.message,

      ...(result.data
        ? { data: result.data }
        : {})

    });


  } catch (error) {

    if (client) {

      try {

        await client.query("ROLLBACK");

      } catch (rollbackError) {

        console.error(
          "❌ ROLLBACK SETTINGS:",
          rollbackError
        );

      }

    }

    return handleError(
      res,
      error,
      "mutación de usuarios"
    );

  } finally {

    client?.release();

  }

}


/* =====================================================
   12. GET - USUARIOS Y ESTADÍSTICAS
===================================================== */

/**
 * GET /api/settings/users
 *
 * Query:
 * page=1
 * limit=5
 * status=all
 * search=
 */

export async function getSettingsUsers(
  req,
  res
) {

  try {

    // ================================================
    // PARÁMETROS
    // ================================================

    const rawPage = String(
      req.query.page ?? "1"
    );

    const rawLimit = String(
      req.query.limit ?? "5"
    );

    const status = String(
      req.query.status ?? "all"
    ).toLowerCase();

    const search = String(
      req.query.search ?? ""
    ).trim();


    // ================================================
    // VALIDACIONES
    // ================================================

    if (
      !/^\d+$/.test(rawPage) ||
      !/^\d+$/.test(rawLimit)
    ) {

      throw new HttpError(
        400,
        "page y limit deben ser enteros positivos."
      );

    }


    const page = Number(rawPage);
    const limit = Number(rawLimit);


    if (

      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 1000000 ||

      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100 ||

      !["all", "active", "inactive"].includes(status) ||

      search.length > 120

    ) {

      throw new HttpError(
        400,
        "Parámetros inválidos: page >= 1, limit 1–100, status all/active/inactive y search <= 120 caracteres."
      );

    }


    // ================================================
    // PAGINACIÓN
    // ================================================

    const filters = [
      search,
      status
    ];

    const offset =
      (page - 1) * limit;


    // ================================================
    // FILTROS
    // ================================================

    const whereSql = `

      WHERE (

        $1::text = ''

        OR STRPOS(
          LOWER(full_name),
          LOWER($1::text)
        ) > 0

        OR STRPOS(
          LOWER(email),
          LOWER($1::text)
        ) > 0

      )

      AND (

        $2::text = 'all'

        OR (
          $2::text = 'active'
          AND is_active = TRUE
        )

        OR (
          $2::text = 'inactive'
          AND is_active = FALSE
        )

      )

    `;


    // ================================================
    // CONSULTAS
    // ================================================

    const [

      summaryResult,
      totalResult,
      usersResult,
      permissionsResult

    ] = await Promise.all([


      // --------------------------------------------
      // ESTADÍSTICAS
      // --------------------------------------------

      db.query(`

        SELECT

          COUNT(*)::int
            AS total_users,

          COUNT(*) FILTER (
            WHERE is_active = TRUE
          )::int AS active_users,

          COUNT(*) FILTER (
            WHERE is_active = FALSE
          )::int AS inactive_users,

          COUNT(
            DISTINCT NULLIF(BTRIM(role), '')
          )::int AS total_roles,

          COALESCE(

            ARRAY_AGG(DISTINCT BTRIM(role))
              FILTER (
                WHERE NULLIF(BTRIM(role), '') IS NOT NULL
              ),

            ARRAY[]::text[]

          ) AS roles

        FROM public.users

      `),


      // --------------------------------------------
      // TOTAL FILTRADO
      // --------------------------------------------

      db.query(

        `
          SELECT
            COUNT(*)::int AS total

          FROM public.users

          ${whereSql}
        `,

        filters

      ),


      // --------------------------------------------
      // USUARIOS
      // --------------------------------------------

      db.query(

        `
          SELECT
            ${USER_FIELDS}

          FROM public.users

          ${whereSql}

          ORDER BY id ASC

          LIMIT $3
          OFFSET $4
        `,

        [
          ...filters,
          limit,
          offset
        ]

      ),


      // --------------------------------------------
      // CATÁLOGO DE PERMISOS
      // --------------------------------------------

      db.query(`

        SELECT DISTINCT

          module.key AS module,

          permission.key AS permission

        FROM public.users AS u

        CROSS JOIN LATERAL jsonb_each(

          CASE

            WHEN jsonb_typeof(u.permissions) = 'object'
            THEN u.permissions

            ELSE '{}'::jsonb

          END

        ) AS module(key, value)

        CROSS JOIN LATERAL jsonb_each(

          CASE

            WHEN jsonb_typeof(module.value) = 'object'
            THEN module.value

            ELSE '{}'::jsonb

          END

        ) AS permission(key, value)

        WHERE jsonb_typeof(permission.value) = 'boolean'

        ORDER BY
          module.key,
          permission.key

      `)

    ]);


    // ================================================
    // RESULTADOS
    // ================================================

    const summary =
      summaryResult.rows[0];

    const total =
      totalResult.rows[0].total;


    // ================================================
    // RESPUESTA
    // ================================================

    return res.status(200).json({

      success: true,

      data: {

        summary: {

          totalUsers:
            summary.total_users,

          activeUsers:
            summary.active_users,

          inactiveUsers:
            summary.inactive_users,

          totalRoles:
            summary.total_roles,

          totalPermissions:
            permissionsResult.rows.length

        },


        roles: summary.roles.sort(
          (a, b) => a.localeCompare(b, "es")
        ),


        permissionCatalog:
          permissionsResult.rows.map(
            ({ module, permission }) => ({

              module,

              permission,

              code:
                `${module}.${permission}`

            })
          ),


        users: usersResult.rows,


        pagination: {

          page,

          limit,

          total,

          totalPages: Math.max(
            1,
            Math.ceil(total / limit)
          )

        }

      }

    });

  } catch (error) {

    return handleError(
      res,
      error,
      "GET /settings/users"
    );

  }

}


/* =====================================================
   13. GET - OBTENER USUARIO POR ID
===================================================== */

/**
 * GET /api/settings/users/:id
 */

export async function getSettingsUserById(
  req,
  res
) {

  try {

    const id = positiveId(
      req.params.id
    );

    const user = await loadUser(
      db,
      id
    );

    return res.status(200).json({

      success: true,

      data: {
        user
      }

    });

  } catch (error) {

    return handleError(
      res,
      error,
      "GET /settings/users/:id"
    );

  }

}


/* =====================================================
   14. POST - CREAR USUARIO
===================================================== */

/**
 * POST /api/settings/users
 *
 * Body:
 * {
 *   "name": "Nuevo Usuario",
 *   "email": "usuario@empresa.com",
 *   "password": "ContraseñaSegura",
 *   "role": "user"
 * }
 */

export async function createSettingsUser(
  req,
  res
) {

  return mutate(

    req,
    res,
    "users_manage",

    async (client) => {

      const body = req.body;

      if (!isObject(body)) {

        throw new HttpError(
          400,
          "Debes enviar un JSON válido."
        );

      }


      // ================================================
      // VALIDAR DATOS
      // ================================================

      const fullName = validateText(
        body.name ?? body.full_name,
        "El nombre",
        120
      );

      const email = validateEmail(
        body.email
      );

      const password = validatePassword(
        body.password
      );

      const role = validateText(
        body.role ?? "user",
        "El rol",
        50
      );

      const phone = validateOptionalPhone(
        body.phone
      );

      const warehouseId = validateOptionalWarehouse(
        body.warehouse_id
      );


      // ================================================
      // VALIDACIONES EN BASE DE DATOS
      // ================================================

      await validateRole(
        client,
        role
      );

      await assertUniqueEmail(
        client,
        email
      );


      // ================================================
      // ENCRIPTAR CONTRASEÑA
      // ================================================

      const passwordHash = await bcrypt.hash(
        password,
        12
      );


      // ================================================
      // INSERTAR USUARIO
      // ================================================

      // IMPORTANTE:
      //
      // El DEFAULT actual de permissions
      // en PostgreSQL concede permisos admin.
      //
      // Por seguridad se utiliza '{}'::jsonb.
      //
      // Los permisos podrán configurarse
      // posteriormente desde su modal.

      const result = await client.query(

        `
          INSERT INTO public.users (

            email,
            password_hash,
            full_name,
            role,
            phone,
            warehouse_id,
            is_active,
            permissions

          )

          VALUES (

            $1,
            $2,
            $3,
            $4,
            $5,
            $6,
            TRUE,
            '{}'::jsonb

          )

          RETURNING id
        `,

        [
          email,
          passwordHash,
          fullName,
          role,
          phone,
          warehouseId
        ]

      );


      // ================================================
      // OBTENER USUARIO CREADO
      // ================================================

      const user = await loadUser(
        client,
        result.rows[0].id
      );


      return {

        status: 201,

        message:
          "Usuario creado correctamente.",

        data: {
          user
        }

      };

    }

  );

}


/* =====================================================
   15. PUT - ACTUALIZAR USUARIO
===================================================== */

/**
 * PUT /api/settings/users/:id
 *
 * Body:
 * {
 *   "name": "Nombre Actualizado",
 *   "email": "correo@empresa.com",
 *   "role": "user"
 * }
 *
 * También acepta opcionalmente:
 * phone
 * warehouse_id
 */

export async function updateSettingsUser(
  req,
  res
) {

  return mutate(

    req,
    res,
    "users_manage",

    async (client) => {

      const id = positiveId(
        req.params.id
      );

      const body = req.body;

      if (!isObject(body)) {

        throw new HttpError(
          400,
          "Debes enviar un JSON válido."
        );

      }


      // ================================================
      // OBTENER REGISTRO EXISTENTE
      // ================================================

      const current = await loadUser(
        client,
        id,
        true
      );


      // ================================================
      // PREPARAR DATOS
      // ================================================

      const fullName =
        own(body, "name") ||
        own(body, "full_name")

          ? validateText(
              body.name ?? body.full_name,
              "El nombre",
              120
            )

          : current.full_name;


      const email =
        own(body, "email")

          ? validateEmail(body.email)

          : current.email;


      const role =
        own(body, "role")

          ? validateText(
              body.role,
              "El rol",
              50
            )

          : current.role;


      const phone =
        own(body, "phone")

          ? validateOptionalPhone(body.phone)

          : current.phone;


      const warehouseId =
        own(body, "warehouse_id")

          ? validateOptionalWarehouse(
              body.warehouse_id
            )

          : current.warehouse_id;


      // ================================================
      // VALIDAR
      // ================================================

      await validateRole(
        client,
        role
      );

      await assertUniqueEmail(
        client,
        email,
        id
      );


      // Si cambia el rol o correo,
      // invalidar el refresh token.

      const revokeSessions =
        email !== current.email ||
        role !== current.role;


      // ================================================
      // ACTUALIZAR
      // ================================================

      await client.query(

        `
          UPDATE public.users

          SET

            full_name = $2,

            email = $3,

            role = $4,

            phone = $5,

            warehouse_id = $6,

            updated_at = NOW(),

            refresh_token =
              CASE
                WHEN $7 THEN NULL
                ELSE refresh_token
              END,

            refresh_token_expires_at =
              CASE
                WHEN $7 THEN NULL
                ELSE refresh_token_expires_at
              END

          WHERE id = $1
        `,

        [
          id,
          fullName,
          email,
          role,
          phone,
          warehouseId,
          revokeSessions
        ]

      );


      const user = await loadUser(
        client,
        id
      );


      return {

        message:
          "Usuario actualizado correctamente.",

        data: {
          user
        }

      };

    }

  );

}


/* =====================================================
   16. PUT - ACTUALIZAR PERMISOS
===================================================== */

/**
 * PUT /api/settings/users/:id/permissions
 *
 * Body:
 * {
 *   "permissions": {
 *     "admin": {
 *       "users_manage": true,
 *       "permissions_manage": false
 *     },
 *     "inventory": {
 *       "count_full": true
 *     }
 *   }
 * }
 */

export async function saveSettingsUserPermissions(
  req,
  res
) {

  return mutate(

    req,
    res,
    "permissions_manage",

    async (client, actorId) => {

      const id = positiveId(
        req.params.id
      );

      const body = req.body;


      if (
        !isObject(body) ||
        !own(body, "permissions")
      ) {

        throw new HttpError(
          400,
          "Debes enviar { permissions: {...} }."
        );

      }


      // ================================================
      // OBTENER USUARIO
      // ================================================

      const current = await loadUser(
        client,
        id,
        true
      );


      // ================================================
      // VALIDAR JSONB
      // ================================================

      const permissions =
        await validatePermissionMap(
          client,
          body.permissions
        );


      // ================================================
      // PROTEGER PERMISOS PROPIOS
      // ================================================

      if (

        id === actorId &&

        current.permissions?.admin
          ?.permissions_manage === true &&

        permissions?.admin
          ?.permissions_manage !== true

      ) {

        throw new HttpError(
          409,
          "No puedes quitarte tu propio permiso para administrar permisos."
        );

      }


      // ================================================
      // PROTEGER ÚLTIMO ADMIN
      // ================================================

      await ensureAdminCoverage(

        client,

        id,

        current.is_active,

        permissions

      );


      // ================================================
      // ACTUALIZAR PERMISOS
      // ================================================

      await client.query(

        `
          UPDATE public.users

          SET

            permissions = $2::jsonb,

            refresh_token = NULL,

            refresh_token_expires_at = NULL,

            updated_at = NOW()

          WHERE id = $1
        `,

        [
          id,
          JSON.stringify(permissions)
        ]

      );


      const user = await loadUser(
        client,
        id
      );


      return {

        message:
          "Permisos actualizados correctamente.",

        data: {
          user
        }

      };

    }

  );

}


/* =====================================================
   17. PATCH - CAMBIAR CONTRASEÑA
===================================================== */

/**
 * PATCH /api/settings/users/:id/password
 *
 * Body:
 * {
 *   "password": "NuevaContraseñaSegura"
 * }
 */

export async function changeSettingsUserPassword(
  req,
  res
) {

  return mutate(

    req,
    res,
    "users_manage",

    async (client) => {

      const id = positiveId(
        req.params.id
      );

      const body = req.body;


      if (!isObject(body)) {

        throw new HttpError(
          400,
          "Debes enviar un JSON válido."
        );

      }


      // ================================================
      // VALIDAR CONTRASEÑA
      // ================================================

      const password = validatePassword(
        body.password
      );


      // ================================================
      // VALIDAR USUARIO
      // ================================================

      await loadUser(
        client,
        id,
        true
      );


      // ================================================
      // ENCRIPTAR CONTRASEÑA
      // ================================================

      const passwordHash = await bcrypt.hash(
        password,
        12
      );


      // ================================================
      // ACTUALIZAR CONTRASEÑA
      // ================================================

      await client.query(

        `
          UPDATE public.users

          SET

            password_hash = $2,

            refresh_token = NULL,

            refresh_token_expires_at = NULL,

            updated_at = NOW()

          WHERE id = $1
        `,

        [
          id,
          passwordHash
        ]

      );


      return {

        message:
          "Contraseña actualizada. Los refresh tokens anteriores fueron invalidados."

      };

    }

  );

}


/* =====================================================
   18. PATCH - ACTIVAR / DESACTIVAR USUARIO
===================================================== */

/**
 * PATCH /api/settings/users/:id/status
 *
 * Body:
 * {
 *   "is_active": false
 * }
 */

export async function changeSettingsUserStatus(
  req,
  res
) {

  return mutate(

    req,
    res,
    "users_manage",

    async (client, actorId) => {

      const id = positiveId(
        req.params.id
      );

      const body = req.body;


      // ================================================
      // VALIDAR ESTADO
      // ================================================

      if (
        !isObject(body) ||
        typeof body.is_active !== "boolean"
      ) {

        throw new HttpError(
          400,
          "Debes enviar { is_active: true } o { is_active: false }."
        );

      }


      // ================================================
      // EVITAR DESACTIVACIÓN PROPIA
      // ================================================

      if (
        id === actorId &&
        body.is_active === false
      ) {

        throw new HttpError(
          409,
          "No puedes desactivar tu propia cuenta."
        );

      }


      // ================================================
      // OBTENER USUARIO
      // ================================================

      const current = await loadUser(
        client,
        id,
        true
      );


      // ================================================
      // PROTEGER ÚLTIMO ADMINISTRADOR
      // ================================================

      if (body.is_active === false) {

        await ensureAdminCoverage(

          client,

          id,

          false,

          current.permissions

        );

      }


      // ================================================
      // ACTUALIZAR ESTADO
      // ================================================

      await client.query(

        `
          UPDATE public.users

          SET

            is_active = $2,

            refresh_token = NULL,

            refresh_token_expires_at = NULL,

            updated_at = NOW()

          WHERE id = $1
        `,

        [
          id,
          body.is_active
        ]

      );


      const user = await loadUser(
        client,
        id
      );


      return {

        message:
          body.is_active

            ? "Usuario activado correctamente."

            : "Usuario desactivado correctamente.",

        data: {
          user
        }

      };

    }

  );

}


/* =====================================================
   19. DELETE - ELIMINAR USUARIO
===================================================== */

/**
 * DELETE /api/settings/users/:id
 *
 * Elimina usuarios sin historial de acceso.
 *
 * Para usuarios con historial se recomienda
 * utilizar is_active = false.
 */

export async function deleteSettingsUser(
  req,
  res
) {

  return mutate(

    req,
    res,
    "users_manage",

    async (client, actorId) => {

      const id = positiveId(
        req.params.id
      );


      // ================================================
      // NO ELIMINAR LA PROPIA CUENTA
      // ================================================

      if (id === actorId) {

        throw new HttpError(
          409,
          "No puedes eliminar tu propia cuenta."
        );

      }


      // ================================================
      // OBTENER USUARIO
      // ================================================

      const current = await loadUser(
        client,
        id,
        true
      );


      // ================================================
      // PROTEGER ÚLTIMO ADMINISTRADOR
      // ================================================

      await ensureAdminCoverage(

        client,

        id,

        false,

        current.permissions

      );


      // ================================================
      // VALIDAR HISTORIAL
      // ================================================

      // El usuario puede estar relacionado con
      // recepciones, pickings, inventarios y otros
      // registros operativos del WMS.
      //
      // last_login es una protección inicial,
      // no una comprobación completa de historial.
      // Las FK también impedirán borrados relacionados.

      if (current.last_login !== null) {

        throw new HttpError(
          409,
          "Este usuario ya tiene historial de acceso. Desactívalo en lugar de eliminarlo."
        );

      }


      // ================================================
      // ELIMINAR USUARIO
      // ================================================

      await client.query(

        `
          DELETE FROM public.users

          WHERE id = $1
        `,

        [id]

      );


      return {

        message:
          "Usuario eliminado correctamente.",

        data: {
          id
        }

      };

    }

  );

}
