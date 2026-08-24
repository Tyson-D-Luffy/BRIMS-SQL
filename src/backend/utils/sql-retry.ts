// Transient Error Retry Framework
// 21 CFR Part 11 & GAMP 5 Compliant - Safe Transaction Retry Helper

import logger from "../config/logger.ts";
import { AppSqlError, translateSqlError } from "./sql-error.ts";

export interface RetryOptions {
  maxRetries?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  backoffFactor?: number;
  operationName?: string;
}

const DEFAULT_RETRY_OPTIONS: Required<RetryOptions> = {
  maxRetries: 3,
  initialDelayMs: 100,
  maxDelayMs: 2000,
  backoffFactor: 2,
  operationName: "Database Operation",
};

/**
 * Delays execution for a specified duration in milliseconds.
 */
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Executes an asynchronous database operation with controlled exponential backoff for transient errors (e.g. Deadlocks #1205, Timeouts #-2).
 * Non-transient errors (e.g. Unique Constraint #2627, Foreign Key #547) fail immediately without retry.
 */
export async function withSqlRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options?: RetryOptions
): Promise<T> {
  const opts = { ...DEFAULT_RETRY_OPTIONS, ...options };
  let attempt = 0;
  let currentDelay = opts.initialDelayMs;

  while (true) {
    attempt++;
    try {
      return await operation(attempt);
    } catch (err: any) {
      const translated = translateSqlError(err, `${opts.operationName} (Attempt ${attempt}/${opts.maxRetries})`);

      // If error is not transient or we exceeded max retries, throw immediately
      if (!translated.isTransient || attempt >= opts.maxRetries) {
        if (attempt > 1) {
          logger.warn(
            "[SQL_RETRY_EXHAUSTED] %s failed after %d attempts: %s",
            opts.operationName,
            attempt,
            translated.message
          );
        }
        throw translated;
      }

      // Add jitter to delay (±20%)
      const jitter = currentDelay * 0.2 * (Math.random() * 2 - 1);
      const actualDelay = Math.min(opts.maxDelayMs, Math.max(10, Math.floor(currentDelay + jitter)));

      logger.warn(
        "[SQL_TRANSIENT_RETRY] %s encountered transient error (%s). Retrying attempt %d/%d in %dms...",
        opts.operationName,
        translated.category,
        attempt + 1,
        opts.maxRetries,
        actualDelay
      );

      await delay(actualDelay);
      currentDelay = Math.min(opts.maxDelayMs, currentDelay * opts.backoffFactor);
    }
  }
}
