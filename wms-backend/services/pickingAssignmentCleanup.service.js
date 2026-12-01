/**
 * Se ejecuta con el cliente de la transacción de closePicking.
 * No inicia ni confirma una transacción propia.
 */
export async function releasePickingAssignmentIfCompleted(
  client,
  pickingId
) {
  console.log("🧹 CHECK PICKING ASSIGNMENT", { pickingId });

  const parsedPickingId = Number(pickingId);

  if (
    !Number.isSafeInteger(parsedPickingId) ||
    parsedPickingId <= 0
  ) {
    return {
      success: false,
      code: "INVALID_PICKING_ID",
      message: "El pickingId no es válido.",
      pickingId: parsedPickingId,
    };
  }

  if (!client || typeof client.query !== "function") {
    return {
      success: false,
      code: "DB_CLIENT_REQUIRED",
      message: "Se requiere un cliente de base de datos.",
      pickingId: parsedPickingId,
    };
  }

  const movesResult = await client.query(
    `
    SELECT
      COUNT(*)::int AS total_moves,

      COUNT(*) FILTER (
        WHERE state IS NULL
           OR state NOT IN ('done', 'cancel')
      )::int AS pending_moves

    FROM stock_move
    WHERE picking_id = $1
    `,
    [parsedPickingId]
  );

  const totalMoves = Number(
    movesResult.rows[0]?.total_moves ?? 0
  );

  const pendingMoves = Number(
    movesResult.rows[0]?.pending_moves ?? 0
  );

  console.log("📊 ESTADO STOCK_MOVES:", {
    pickingId: parsedPickingId,
    totalMoves,
    pendingMoves,
  });

  // Igual que antes: sin movimientos, sigue asignado.
  if (totalMoves === 0) {
    return {
      success: true,
      code: "PICKING_HAS_NO_MOVES",
      released: false,
      pickingId: parsedPickingId,
      totalMoves: 0,
      pendingMoves: 0,
      message:
        "El picking no tiene líneas en stock_move y se mantiene asignado.",
    };
  }

  // Igual que antes: con algún movimiento pendiente,
  // sigue asignado.
  if (pendingMoves > 0) {
    return {
      success: true,
      code: "PICKING_STILL_IN_PROGRESS",
      released: false,
      pickingId: parsedPickingId,
      totalMoves,
      pendingMoves,
      message:
        "El picking todavía tiene líneas pendientes y continúa asignado.",
    };
  }

  // Antes: DELETE de todas las asignaciones del pedido.
  // Ahora: completar únicamente la asignación vigente.
  const completedResult = await client.query(
    `
    UPDATE picking_assignments
    SET state = 'completed',
        completed_datetime = NOW()
    WHERE stock_picking_id = $1
      AND state = 'active'
    RETURNING
      id,
      picker_id,
      stock_picking_id,
      state,
      completed_datetime
    `,
    [parsedPickingId]
  );

  const completedAssignments =
    completedResult.rowCount ?? 0;

  console.log(
    "✅ ASIGNACIONES COMPLETADAS:",
    completedAssignments
  );

  return {
    success: true,
    code: "PICKING_ASSIGNMENT_RELEASED",
    released: true,
    pickingId: parsedPickingId,
    totalMoves,
    pendingMoves: 0,

    completedAssignments,

    // Compatibilidad temporal con código que todavía lea
    // el nombre antiguo. Representa filas liberadas;
    // ya no se elimina ninguna.
    deletedAssignments: completedAssignments,

    message:
      completedAssignments > 0
        ? "Todas las líneas están completadas o canceladas. La asignación quedó completada."
        : "Todas las líneas están completadas o canceladas, pero el picking ya no tenía una asignación activa.",
  };
}