// Microsoft SQL Server Configuration & Connection Pool Management
// 21 CFR Part 11 & GAMP 5 Compliant - Phase 3A Foundation

import sql from "mssql";
import logger from "./logger.ts";

export interface SqlDatabaseConfig {
  server: string;
  port: number;
  database: string;
  user?: string;
  password?: string;
  instanceName?: string;
  encrypt: boolean;
  trustServerCertificate: boolean;
  poolMin: number;
  poolMax: number;
  poolIdleTimeoutMs: number;
  connectionTimeoutMs: number;
  requestTimeoutMs: number;
  enabled: boolean;
  useSqlForReads: boolean;
  useSqlForWrites: boolean;
}

export interface SqlHealthStatus {
  sqlEnabled: boolean;
  connected: boolean;
  database?: string;
  serverUtc?: string;
  latencyMs?: number;
  poolStats?: {
    size: number;
    available: number;
    pending: number;
    borrowed: number;
  };
  error?: string;
}

let pool: sql.ConnectionPool | null = null;
let poolPromise: Promise<sql.ConnectionPool> | null = null;

/**
 * Parses and returns the SQL database configuration from environment variables.
 * Safe defaults are provided. Passwords are never logged or exposed.
 */
export function getSqlConfig(): SqlDatabaseConfig {
  return {
    server: process.env.DB_SERVER || "localhost",
    port: parseInt(process.env.DB_PORT || "1433", 10),
    database: process.env.DB_NAME || "BRIMS",
    user: process.env.DB_USER || undefined,
    password: process.env.DB_PASSWORD || undefined,
    instanceName: process.env.DB_INSTANCE || undefined,
    encrypt: process.env.DB_ENCRYPT === "true",
    trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE !== "false", // default true for local/on-prem
    poolMin: parseInt(process.env.DB_POOL_MIN || "2", 10),
    poolMax: parseInt(process.env.DB_POOL_MAX || "20", 10),
    poolIdleTimeoutMs: parseInt(process.env.DB_POOL_IDLE_TIMEOUT_MS || "30000", 10),
    connectionTimeoutMs: parseInt(process.env.DB_CONNECTION_TIMEOUT_MS || "15000", 10),
    requestTimeoutMs: parseInt(process.env.DB_REQUEST_TIMEOUT_MS || "30000", 10),
    enabled: process.env.DB_ENABLED === "true",
    useSqlForReads: process.env.DB_USE_SQL_FOR_READS === "true",
    useSqlForWrites: process.env.DB_USE_SQL_FOR_WRITES === "true",
  };
}

/**
 * Builds mssql driver configuration object.
 */
function buildMssqlConfig(config: SqlDatabaseConfig): sql.config {
  const mssqlConfig: sql.config = {
    server: config.server,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    options: {
      encrypt: config.encrypt,
      trustServerCertificate: config.trustServerCertificate,
      instanceName: config.instanceName,
      requestTimeout: config.requestTimeoutMs,
      connectTimeout: config.connectionTimeoutMs,
      enableArithAbort: true,
      abortTransactionOnError: true,
    },
    pool: {
      min: config.poolMin,
      max: config.poolMax,
      idleTimeoutMillis: config.poolIdleTimeoutMs,
    },
  };

  return mssqlConfig;
}

/**
 * Returns the singleton SQL Server connection pool.
 * Initializes pool lazily or on demand if DB_ENABLED=true.
 */
export async function getSqlPool(): Promise<sql.ConnectionPool> {
  const config = getSqlConfig();

  if (!config.enabled) {
    throw new Error("[SQL_DISABLED] SQL Server is currently disabled via DB_ENABLED=false. Firestore remains active.");
  }

  if (pool && pool.connected) {
    return pool;
  }

  if (!poolPromise) {
    // Validate required configuration when enabled
    if (!config.server || !config.database) {
      throw new Error("[SQL_CONFIG_ERROR] DB_SERVER and DB_NAME must be specified when DB_ENABLED=true.");
    }

    const mssqlConfig = buildMssqlConfig(config);

    logger.info("[SQL] Initializing Microsoft SQL Server connection pool (Server: %s, Database: %s, Port: %d, Pool: %d-%d)",
      config.server,
      config.database,
      config.port,
      config.poolMin,
      config.poolMax
    );

    poolPromise = new sql.ConnectionPool(mssqlConfig)
      .connect()
      .then((p) => {
        pool = p;
        poolPromise = null;

        pool.on("error", (err) => {
          logger.error("[SQL_POOL_ERROR] Unexpected error on idle SQL connection pool:", err);
        });

        logger.info("[SQL] Microsoft SQL Server connection pool established successfully.");
        return pool;
      })
      .catch((err) => {
        poolPromise = null;
        pool = null;
        logger.error("[SQL_CONNECT_ERROR] Failed to connect to Microsoft SQL Server: %s", err.message);
        throw err;
      });
  }

  return poolPromise;
}

/**
 * Closes the SQL Server connection pool during graceful shutdown.
 */
export async function closeSqlPool(): Promise<void> {
  if (pool) {
    logger.info("[SQL] Closing Microsoft SQL Server connection pool...");
    try {
      await pool.close();
      pool = null;
      logger.info("[SQL] Microsoft SQL Server connection pool closed cleanly.");
    } catch (err: any) {
      logger.error("[SQL_CLOSE_ERROR] Error closing SQL connection pool: %s", err.message);
    }
  }
}

/**
 * Performs a lightweight health check query against SQL Server.
 * Never throws an unhandled exception or leaks credentials.
 */
export async function testSqlConnection(): Promise<SqlHealthStatus> {
  const config = getSqlConfig();

  if (!config.enabled) {
    return {
      sqlEnabled: false,
      connected: false,
    };
  }

  const startTime = Date.now();
  try {
    const activePool = await getSqlPool();
    const result = await activePool.request().query<{ DatabaseName: string; ServerUTC: Date }>(`
      SELECT 
        DB_NAME() AS DatabaseName,
        SYSUTCDATETIME() AS ServerUTC;
    `);

    const latencyMs = Date.now() - startTime;
    const row = result.recordset[0];

    return {
      sqlEnabled: true,
      connected: true,
      database: row?.DatabaseName || config.database,
      serverUtc: row?.ServerUTC ? new Date(row.ServerUTC).toISOString() : undefined,
      latencyMs,
      poolStats: {
        size: (activePool.pool as any)?.size || 0,
        available: (activePool.pool as any)?.available || 0,
        pending: (activePool.pool as any)?.pending || 0,
        borrowed: (activePool.pool as any)?.borrowed || 0,
      },
    };
  } catch (err: any) {
    const latencyMs = Date.now() - startTime;
    return {
      sqlEnabled: true,
      connected: false,
      database: config.database,
      latencyMs,
      error: err?.message || "Unknown database connection error",
    };
  }
}
