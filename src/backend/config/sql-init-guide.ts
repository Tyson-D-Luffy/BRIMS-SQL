// Microsoft SQL Server Local Initialization & Schema Verification Guide
// Phase 3A Foundation & GAMP 5 Verification
// DO NOT EXECUTE AUTOMATICALLY AT RUNTIME.

/**
 * 1. SCHEMA VERSION MANAGEMENT TABLE SPECIFICATION:
 *
 * When initializing the BRIMS SQL Server database for the first time, execute the following
 * controlled DDL to establish the schema tracking table:
 *
 * ```sql
 * USE BRIMS;
 * GO
 *
 * CREATE TABLE dbo.SchemaVersions (
 *     VersionID UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
 *     VersionNumber NVARCHAR(50) NOT NULL,
 *     ScriptName NVARCHAR(255) NOT NULL,
 *     Checksum NVARCHAR(128) NOT NULL,
 *     AppliedBy NVARCHAR(150) NOT NULL DEFAULT SYSTEM_USER,
 *     AppliedAtUTC DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
 *     ExecutionDurationMs INT NOT NULL,
 *     CONSTRAINT UX_SchemaVersions_Number UNIQUE (VersionNumber)
 * );
 * GO
 * ```
 *
 * 2. LOCAL DDL EXECUTION PROCEDURE (WINDOWS 11 / SQL SERVER MANAGEMENT STUDIO / SQLCMD):
 *
 * Run scripts in strict topological dependency order from Phase 2 Final Correction package:
 *   1. 01_create_database.sql
 *   2. 02_create_schemas.sql
 *   3. 03_create_organizational_tables.sql
 *   4. 04_create_security_and_rbac_tables.sql
 *   5. 05_create_product_master_tables.sql (with composite version ownership)
 *   6. 06_create_batch_sheet_master_tables.sql (with composite version ownership & normalized parameters)
 *   7. 07_create_batch_number_engine_tables.sql (with token model & CounterPeriodKey)
 *   8. 08_create_operational_batch_tables.sql
 *   9. 09_create_execution_tables.sql
 *  10. 10_create_approval_tables.sql (with immutable action logs & NO ACTION cascades)
 *  11. 11_create_signature_tables.sql (with typed FKs for all 6 verified entity types)
 *  12. 12_create_audit_tables.sql (with CorrelationID and immutability trigger)
 *  13. 13_create_notification_tables.sql
 *  14. 14_create_file_storage_metadata_tables.sql
 *  15. 15_create_ai_compliance_tables.sql
 *  16. 16_create_staging_tables.sql
 *  17. 17_create_constraints.sql
 *  18. 18_create_indexes.sql
 *  19. 19_create_immutability_controls.sql
 *  20. 20_create_security_roles.sql
 */

export const SCHEMA_VERSION_INFO = {
  currentVersion: "3.0.0-PHASE3A",
  targetDatabase: "BRIMS",
  supportedEngines: ["Microsoft SQL Server 2019", "Microsoft SQL Server 2022", "Azure SQL Database"],
  minimumCompatibilityLevel: 150,
};
