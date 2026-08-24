// Structured SQL Error Classification & Translation
// 21 CFR Part 11 & GAMP 5 Compliant - Safe Error Masking for API Clients

import logger from "../config/logger.ts";

export enum SqlErrorCategory {
  UNIQUE_CONSTRAINT_VIOLATION = "UNIQUE_CONSTRAINT_VIOLATION",
  FOREIGN_KEY_VIOLATION = "FOREIGN_KEY_VIOLATION",
  CHECK_CONSTRAINT_VIOLATION = "CHECK_CONSTRAINT_VIOLATION",
  DEADLOCK = "DEADLOCK",
  TIMEOUT = "TIMEOUT",
  CONNECTION_FAILURE = "CONNECTION_FAILURE",
  TRANSACTION_ABORTED = "TRANSACTION_ABORTED",
  DATA_INTEGRITY_VIOLATION = "DATA_INTEGRITY_VIOLATION",
  UNKNOWN_SQL_ERROR = "UNKNOWN_SQL_ERROR",
}

export class AppSqlError extends Error {
  public readonly category: SqlErrorCategory;
  public readonly isTransient: boolean;
  public readonly sqlNumber?: number;
  public readonly sqlState?: string;
  public readonly correlationId?: string;

  constructor(
    message: string,
    category: SqlErrorCategory,
    isTransient: boolean = false,
    sqlNumber?: number,
    sqlState?: string,
    correlationId?: string
  ) {
    super(message);
    this.name = "AppSqlError";
    this.category = category;
    this.isTransient = isTransient;
    this.sqlNumber = sqlNumber;
    this.sqlState = sqlState;
    this.correlationId = correlationId;
    Object.setPrototypeOf(this, AppSqlError.prototype);
  }
}

/**
 * Translates Microsoft SQL Server error codes into safe, typed application errors.
 * Sensitive server internals and query details are logged server-side only.
 */
export function translateSqlError(err: any, contextDescription?: string, correlationId?: string): AppSqlError {
  if (err instanceof AppSqlError) {
    return err;
  }

  const number = err?.number || err?.originalError?.number;
  const state = err?.state || err?.originalError?.state;
  const rawMessage = err?.message || String(err);

  // Log raw technical details for server diagnostics
  logger.error("[SQL_ERROR_RAW] %s | Error #%s State %s | Message: %s",
    contextDescription || "Executing SQL Command",
    number,
    state,
    rawMessage
  );

  // SQL Server standard error numbers
  switch (number) {
    case 2627: // Primary key or UNIQUE constraint violation
    case 2601: // Unique index duplicate key
      return new AppSqlError(
        "A record with this identifier or unique value already exists in the system.",
        SqlErrorCategory.UNIQUE_CONSTRAINT_VIOLATION,
        false,
        number,
        state,
        correlationId
      );

    case 547: // Foreign key constraint violation or CHECK constraint violation
      if (rawMessage.toLowerCase().includes("check constraint")) {
        return new AppSqlError(
          "The submitted data violated a regulatory validation check constraint.",
          SqlErrorCategory.CHECK_CONSTRAINT_VIOLATION,
          false,
          number,
          state,
          correlationId
        );
      }
      return new AppSqlError(
        "The operation referenced a related record that does not exist or cannot be deleted.",
        SqlErrorCategory.FOREIGN_KEY_VIOLATION,
        false,
        number,
        state,
        correlationId
      );

    case 1205: // Deadlock victim
      return new AppSqlError(
        "A transient transaction conflict occurred. Please retry your operation.",
        SqlErrorCategory.DEADLOCK,
        true, // Transient: eligible for automatic retry
        number,
        state,
        correlationId
      );

    case -2: // Client Timeout
    case 1222: // Lock request timeout period exceeded
      return new AppSqlError(
        "The database request timed out waiting for access. Please try again.",
        SqlErrorCategory.TIMEOUT,
        true, // Transient
        number,
        state,
        correlationId
      );

    case 50000: // Custom RAISERROR / THROW in trigger or stored proc
      return new AppSqlError(
        rawMessage.replace(/^Error:\s*/i, ""),
        SqlErrorCategory.DATA_INTEGRITY_VIOLATION,
        false,
        number,
        state,
        correlationId
      );

    default:
      // Check for connection-level errors
      if (
        rawMessage.includes("ECONNREFUSED") ||
        rawMessage.includes("ETIMEDOUT") ||
        rawMessage.includes("Failed to connect") ||
        rawMessage.includes("Connection lost")
      ) {
        return new AppSqlError(
          "Database connection is currently unavailable.",
          SqlErrorCategory.CONNECTION_FAILURE,
          true,
          number,
          state,
          correlationId
        );
      }

      return new AppSqlError(
        "An unexpected database error occurred. Reference correlation ID for support.",
        SqlErrorCategory.UNKNOWN_SQL_ERROR,
        false,
        number,
        state,
        correlationId
      );
  }
}
