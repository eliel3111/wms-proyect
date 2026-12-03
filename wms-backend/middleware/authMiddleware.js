import jwt from "jsonwebtoken";
import { db } from "../db.js";

export async function authMiddleware(req, res, next) {
  // 1. Leer Authorization: Bearer <token>
  const authHeader = req.headers.authorization;

  if (!authHeader) {
    return res.status(401).json({
      message: "No token provided",
    });
  }

  const [scheme, token] = authHeader.split(" ");

  if (scheme !== "Bearer" || !token) {
    return res.status(401).json({
      message: "Invalid Authorization format",
    });
  }

  // 2. Verificar el JWT
  let decoded;

  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch (error) {
    console.error("JWT ERROR:", error);

    return res.status(401).json({
      message: "Invalid or expired token",
    });
  }

  if (
    typeof decoded !== "object" ||
    !Number.isSafeInteger(decoded.id) ||
    decoded.id <= 0
  ) {
    return res.status(401).json({
      message: "Invalid token payload",
    });
  }

  // 3. Comprobar el estado ACTUAL del usuario en la base de datos
  try {
    const result = await db.query(
      `
      SELECT id, role, is_active
      FROM users
      WHERE id = $1
      `,
      [decoded.id]
    );

    if (result.rows.length === 0) {
      return res.status(403).json({
        message: "User account is unavailable",
      });
    }

    const user = result.rows[0];

    if (user.is_active !== true) {
      return res.status(403).json({
        message: "User account is inactive",
      });
    }

    // Usar el rol actual de la base de datos.
    req.user = {
      ...decoded,
      id: user.id,
      role: user.role,
    };

    return next();
  } catch (error) {
    console.error("AUTH DATABASE ERROR:", error);

    return res.status(500).json({
      message: "Internal Server Error",
    });
  }
}