// Base Repository & Transaction Infrastructure
// 21 CFR Part 11 & GAMP 5 Compliant - Parameterized Query Layer

import sql from "mssql";
import { getSqlPool } from "../config/sqlserver.ts";
import { translateSqlError, AppSqlError } from "../utils/sql-error.ts";
import { withSqlRetry, RetryOptions } from "../utils/sql-retry.ts";
import logger from "../config/logger.ts";

export type SqlParameterType = (() => sql.ISqlType) | sql.ISqlType;

export interface QueryParameter {
  name: string;
  type: SqlParameterType;
  value: any;
}

export interface SqlTransactionContext {
  transaction: sql.Transaction;
  correlationId: string;
}

/**
 * Abstract Base Repository providing strictly parameterized SQL execution,
 * row mapping, error translation, and multi-statement transaction management.
 */
export abstract class BaseRepository {
  protected tableName: string;

  constructor(tableName: string) {
    this.tableName = tableName;
  }

  /**
   * Helper to retrieve active connection pool.
   */
  protected async getPool(): Promise<sql.ConnectionPool> {
    return getSqlPool();
  }

  /**
   * Executes a parameterized query returning an array of typed rows.
   */
  protected async executeQuery<T>(
    queryText: string,
    params: QueryParameter[] = [],
    txContext?: SqlTransactionContext
  ): Promise<T[]> {
    try {
      const pool = await this.getPool();
      const request = txContext ? new sql.Request(txContext.transaction) : pool.request();

      for (const param of params) {
        request.input(param.name, param.type, param.value);
      }

      const result = await request.query<T>(queryText);
      return result.recordset || [];
    } catch (err: any) {
      throw translateSqlError(err, `Query on ${this.tableName}`, txContext?.correlationId);
    }
  }

  /**
   * Executes a parameterized query returning the first matching row or null.
   */
  protected async executeQuerySingle<T>(
    queryText: string,
    params: QueryParameter[] = [],
    txContext?: SqlTransactionContext
  ): Promise<T | null> {
    const rows = await this.executeQuery<T>(queryText, params, txContext);
    return rows.length > 0 ? rows[0] : null;
  }

  /**
   * Executes a parameterized statement (INSERT, UPDATE, DELETE) returning rows affected.
   */
  protected async executeNonQuery(
    statementText: string,
    params: QueryParameter[] = [],
    txContext?: SqlTransactionContext
  ): Promise<number> {
    try {
      const pool = await this.getPool();
      const request = txContext ? new sql.Request(txContext.transaction) : pool.request();

      for (const param of params) {
        request.input(param.name, param.type, param.value);
      }

      const result = await request.query(statementText);
      return result.rowsAffected.reduce((acc, curr) => acc + curr, 0);
    } catch (err: any) {
      throw translateSqlError(err, `Command on ${this.tableName}`, txContext?.correlationId);
    }
  }

  /**
   * Executes a scalar query returning a single primitive value.
   */
  protected async executeScalar<T>(
    queryText: string,
    params: QueryParameter[] = [],
    txContext?: SqlTransactionContext
  ): Promise<T | null> {
    const row = await this.executeQuerySingle<Record<string, T>>(queryText, params, txContext);
    if (!row) return null;
    const firstKey = Object.keys(row)[0];
    return row[firstKey] ?? null;
  }

  /**
   * Helper to execute a transactional callback with automatic rollback on error.
   */
  public static async withTransaction<T>(
    operation: (txContext: SqlTransactionContext) => Promise<T>,
    isolationLevel: sql.IIsolationLevel = sql.ISOLATION_LEVEL.READ_COMMITTED,
    retryOptions?: RetryOptions
  ): Promise<T> {
    return withSqlRetry(async (attempt) => {
      const pool = await getSqlPool();
      const transaction = new sql.Transaction(pool);
      const correlationId = `tx_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

      try {
        await transaction.begin(isolationLevel);
        const context: SqlTransactionContext = { transaction, correlationId };

        const result = await operation(context);

        await transaction.commit();
        return result;
      } catch (err: any) {
        try {
          // If transaction is active, roll it back
          if ((transaction as any)._aborted === false && transaction.begin) {
            await transaction.rollback();
          }
        } catch (rollbackErr: any) {
          logger.error("[SQL_ROLLBACK_ERROR] Failed to rollback transaction %s: %s", correlationId, rollbackErr.message);
        }
        throw translateSqlError(err, `Transaction ${correlationId}`, correlationId);
      }
    }, retryOptions);
  }
}
