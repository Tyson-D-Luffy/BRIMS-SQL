// Database Health Check Controller & Route
// Exposes GET /api/health/database to verify SQL Server status safely

import express from "express";
import { testSqlConnection, getSqlConfig } from "../config/sqlserver.ts";

const router = express.Router();

router.get("/database", async (req, res) => {
  try {
    const config = getSqlConfig();

    if (!config.enabled) {
      return res.json({
        sqlEnabled: false,
        status: "disabled",
        message: "SQL Server runtime is currently disabled (DB_ENABLED=false). Firestore is active source of truth.",
        readStrategy: config.useSqlForReads ? "SQL" : "FIRESTORE",
        writeStrategy: config.useSqlForWrites ? "SQL" : "FIRESTORE",
      });
    }

    const health = await testSqlConnection();

    if (health.connected) {
      return res.json({
        sqlEnabled: true,
        connected: true,
        database: health.database,
        serverUtc: health.serverUtc,
        latencyMs: health.latencyMs,
        poolStats: health.poolStats,
        status: "healthy",
        readStrategy: config.useSqlForReads ? "SQL" : "FIRESTORE",
        writeStrategy: config.useSqlForWrites ? "SQL" : "FIRESTORE",
      });
    } else {
      return res.status(503).json({
        sqlEnabled: true,
        connected: false,
        database: health.database,
        status: "unreachable",
        error: health.error,
        readStrategy: config.useSqlForReads ? "SQL" : "FIRESTORE",
        writeStrategy: config.useSqlForWrites ? "SQL" : "FIRESTORE",
      });
    }
  } catch (err: any) {
    return res.status(500).json({
      sqlEnabled: false,
      connected: false,
      status: "error",
      error: err.message,
    });
  }
});

export default router;
