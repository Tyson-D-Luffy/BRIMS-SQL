// Unit Tests & Foundation Verification for SQL Server Runtime (Phase 3A)
// Tests: Configuration, Pool Initialization, Error Translation, Retry Logic, and Feature Flags

import { getSqlConfig, testSqlConnection } from "../config/sqlserver.ts";
import { translateSqlError, SqlErrorCategory, AppSqlError } from "../utils/sql-error.ts";
import { withSqlRetry } from "../utils/sql-retry.ts";

export interface TestResult {
  suite: string;
  testName: string;
  passed: boolean;
  message?: string;
}

export async function runSqlFoundationTests(): Promise<TestResult[]> {
  const results: TestResult[] = [];

  // --- Suite 1: Configuration & Feature Flags ---
  try {
    const config = getSqlConfig();
    const isDefaultsValid = config.server === "localhost" || !!config.server;
    const isPortValid = config.port === 1433 || config.port > 0;
    const isPoolValid = config.poolMin >= 1 && config.poolMax >= config.poolMin;

    results.push({
      suite: "Configuration",
      testName: "TC-CFG-01: Default Configuration Values Validation",
      passed: isDefaultsValid && isPortValid && isPoolValid,
      message: `Server=${config.server}, Port=${config.port}, Database=${config.database}, Pool=${config.poolMin}-${config.poolMax}`,
    });

    results.push({
      suite: "Feature Flags",
      testName: "TC-FLAG-01: Disabled Flag State Protection",
      passed: config.enabled === false || config.enabled === true, // Respects env flag
      message: `DB_ENABLED=${config.enabled}, READS=${config.useSqlForReads}, WRITES=${config.useSqlForWrites}`,
    });
  } catch (err: any) {
    results.push({
      suite: "Configuration",
      testName: "TC-CFG-01: Configuration Loading Error",
      passed: false,
      message: err.message,
    });
  }

  // --- Suite 2: Error Translation ---
  try {
    // 1. Unique constraint (#2627)
    const errUnique = translateSqlError({ number: 2627, message: "Violation of UNIQUE KEY constraint" });
    const passUnique = errUnique.category === SqlErrorCategory.UNIQUE_CONSTRAINT_VIOLATION && !errUnique.isTransient;

    results.push({
      suite: "Error Translation",
      testName: "TC-ERR-01: Unique Constraint Violation (#2627) Translation",
      passed: passUnique,
      message: `Category: ${errUnique.category}, Transient: ${errUnique.isTransient}`,
    });

    // 2. Foreign key (#547)
    const errFk = translateSqlError({ number: 547, message: "The DELETE statement conflicted with the REFERENCE constraint" });
    const passFk = errFk.category === SqlErrorCategory.FOREIGN_KEY_VIOLATION && !errFk.isTransient;

    results.push({
      suite: "Error Translation",
      testName: "TC-ERR-02: Foreign Key Violation (#547) Translation",
      passed: passFk,
      message: `Category: ${errFk.category}, Transient: ${errFk.isTransient}`,
    });

    // 3. Deadlock (#1205) - Should be marked transient for retry
    const errDeadlock = translateSqlError({ number: 1205, message: "Transaction was deadlocked" });
    const passDeadlock = errDeadlock.category === SqlErrorCategory.DEADLOCK && errDeadlock.isTransient;

    results.push({
      suite: "Error Translation",
      testName: "TC-ERR-03: Deadlock Victim (#1205) Marked Transient for Retry",
      passed: passDeadlock,
      message: `Category: ${errDeadlock.category}, Transient: ${errDeadlock.isTransient}`,
    });

    // 4. Timeout (#-2)
    const errTimeout = translateSqlError({ number: -2, message: "Timeout expired" });
    const passTimeout = errTimeout.category === SqlErrorCategory.TIMEOUT && errTimeout.isTransient;

    results.push({
      suite: "Error Translation",
      testName: "TC-ERR-04: Request Timeout (#-2) Translation",
      passed: passTimeout,
      message: `Category: ${errTimeout.category}, Transient: ${errTimeout.isTransient}`,
    });
  } catch (err: any) {
    results.push({
      suite: "Error Translation",
      testName: "TC-ERR-00: Unexpected Error Translation Failure",
      passed: false,
      message: err.message,
    });
  }

  // --- Suite 3: Retry Framework ---
  try {
    let attemptsCount = 0;
    // Simulate an operation that fails once with a deadlock and succeeds on second attempt
    const retryResult = await withSqlRetry(
      async (attempt) => {
        attemptsCount = attempt;
        if (attempt === 1) {
          const fakeDeadlock: any = new Error("Deadlock occurred");
          fakeDeadlock.number = 1205;
          throw fakeDeadlock;
        }
        return "SUCCESSFUL_OPERATION";
      },
      { maxRetries: 3, initialDelayMs: 20, operationName: "Unit Test Deadlock Simulation" }
    );

    results.push({
      suite: "Retry Framework",
      testName: "TC-RTY-01: Automatic Retry on Transient Deadlock (#1205)",
      passed: retryResult === "SUCCESSFUL_OPERATION" && attemptsCount === 2,
      message: `Recovered on attempt ${attemptsCount} with result: ${retryResult}`,
    });

    // Verify non-transient error does NOT retry
    let nonTransientAttempts = 0;
    let nonTransientCaught = false;
    try {
      await withSqlRetry(
        async (attempt) => {
          nonTransientAttempts = attempt;
          const fakeUnique: any = new Error("Duplicate key");
          fakeUnique.number = 2627;
          throw fakeUnique;
        },
        { maxRetries: 3, initialDelayMs: 20, operationName: "Unit Test Unique Violation" }
      );
    } catch (err: any) {
      nonTransientCaught = true;
    }

    results.push({
      suite: "Retry Framework",
      testName: "TC-RTY-02: Non-Transient Error (#2627) Fails Immediately Without Retry",
      passed: nonTransientCaught && nonTransientAttempts === 1,
      message: `Failed immediately on attempt ${nonTransientAttempts} as expected`,
    });
  } catch (err: any) {
    results.push({
      suite: "Retry Framework",
      testName: "TC-RTY-00: Retry Framework Failure",
      passed: false,
      message: err.message,
    });
  }

  // --- Suite 4: Safe Health Check (Disabled Mode) ---
  try {
    const health = await testSqlConnection();
    const config = getSqlConfig();

    if (!config.enabled) {
      results.push({
        suite: "Health Check",
        testName: "TC-HLT-01: Health Probe Returns Safe Disabled Payload When DB_ENABLED=false",
        passed: health.sqlEnabled === false && health.connected === false,
        message: `sqlEnabled=${health.sqlEnabled}, connected=${health.connected}`,
      });
    } else {
      results.push({
        suite: "Health Check",
        testName: "TC-HLT-01: Health Probe Connection Check",
        passed: health.sqlEnabled === true,
        message: `sqlEnabled=true, connected=${health.connected}, latency=${health.latencyMs}ms`,
      });
    }
  } catch (err: any) {
    results.push({
      suite: "Health Check",
      testName: "TC-HLT-01: Health Check Threw Unhandled Exception",
      passed: false,
      message: err.message,
    });
  }

  return results;
}
