import fs from 'node:fs';

export const LIVE_DATABASE_NAME = 'explore_india';
export const ISOLATED_PHASE4_DB = 'explore_india_phase4_test';
export const ISOLATED_PHASE4_USER = 'ctdms_phase4_test';
export const ISOLATED_PHASE4_HOST = '127.0.0.1';

/**
 * Resolves the isolated Phase 4 MySQL credential strictly from CTDMS_PHASE4_DB_PASSWORD
 * (or an explicit non-empty override), never falling back to a hardcoded literal or live credentials.
 */
export function resolveIsolatedPhase4Password(explicitPassword = null) {
  const candidate = explicitPassword !== null && explicitPassword !== undefined
    ? String(explicitPassword).trim()
    : typeof process.env.CTDMS_PHASE4_DB_PASSWORD === 'string'
      ? process.env.CTDMS_PHASE4_DB_PASSWORD.trim()
      : '';
  if (!candidate) {
    throw new Error(
      `CTDMS_PHASE4_CONFIG_ERROR: CTDMS_PHASE4_DB_PASSWORD environment variable is required and must be non-empty when connecting as '${ISOLATED_PHASE4_USER}'.`
    );
  }
  return candidate;
}

export const STRICT_SQL_MODE =
  'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,STRICT_ALL_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION';

const SYSTEM_DATABASES = new Set([
  'mysql',
  'information_schema',
  'performance_schema',
  'sys',
  'test'
]);

const VALID_IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;

const SAFE_TEST_DB_PATTERN = /^explore_india_[a-z0-9_]*test[a-z0-9_]*$/i;

/**
 * Normalizes a candidate SQL identifier string without accepting wildcards or quotes.
 */
export function normalizeDatabaseIdentifier(rawDbName) {
  if (typeof rawDbName !== 'string') return '';
  return rawDbName.trim();
}

/**
 * Validates that a dynamic SQL identifier (table/column/lock) belongs to an explicit allowlist.
 */
export function validateSqlIdentifier(identifier, allowedSet, label = 'SQL identifier') {
  if (typeof identifier !== 'string' || !VALID_IDENTIFIER_RE.test(identifier)) {
    throw new Error(`CTDMS_SAFETY_BLOCKED: Invalid ${label}: '${String(identifier)}'`);
  }
  if (allowedSet && !allowedSet.has(identifier)) {
    throw new Error(`CTDMS_SAFETY_BLOCKED: Non-allowlisted ${label}: '${identifier}'`);
  }
  return identifier;
}

/**
 * Fail-closed Phase 4 target database guard.
 * Unconditionally blocks live `explore_india`, empty/missing targets, system schemas,
 * and non-isolated database names.
 */
export function assertAllowedTargetDatabaseName(rawDbName) {
  const dbName = normalizeDatabaseIdentifier(rawDbName);
  if (!dbName) {
    throw new Error('CTDMS_SAFETY_BLOCKED: Target database name is missing or empty.');
  }
  if (!VALID_IDENTIFIER_RE.test(dbName)) {
    throw new Error(`CTDMS_SAFETY_BLOCKED: Invalid database identifier '${dbName}'.`);
  }
  const lower = dbName.toLowerCase();
  if (lower === LIVE_DATABASE_NAME) {
    throw new Error(
      "CTDMS_SAFETY_BLOCKED: Writes or Phase 4 operations targeting live 'explore_india' are unconditionally forbidden."
    );
  }
  if (SYSTEM_DATABASES.has(lower)) {
    throw new Error(`CTDMS_SAFETY_BLOCKED: System database '${dbName}' is forbidden.`);
  }
  if (!SAFE_TEST_DB_PATTERN.test(dbName)) {
    throw new Error(
      `CTDMS_SAFETY_BLOCKED: Database '${dbName}' is not an authorized isolated test database (must match explore_india_*test*).`
    );
  }
  return dbName;
}

/**
 * Inspects an arbitrary SQL string for database-switching statements or cross-schema references.
 * Optionally enforces Phase 4 write constraints (no DDL, INSERT IGNORE, or REPLACE INTO).
 */
export function inspectSqlSafety(sqlText, targetDb, { allowDdl = false } = {}) {
  const allowedDb = assertAllowedTargetDatabaseName(targetDb);
  const sql = String(sqlText || '');
  const violations = [];

  // Strip single/double quoted string literals conservatively before identifier checks
  const unquoted = sql
    .replace(/'(?:\\.|''|[^'])*'/g, "''")
    .replace(/"(?:\\.|""|[^"])*"/g, '""');

  if (/\bUSE\s+`?[a-zA-Z0-9_]+`?/i.test(unquoted)) {
    violations.push('Database switch statement (USE <db>) is forbidden.');
  }

  // Check schema-qualified references (`schema.table` or `` `schema`.`table` ``)
  const qualRe = /(`?([a-zA-Z0-9_]+)`?\s*\.\s*`?[a-zA-Z0-9_]+`?)/g;
  let m;
  while ((m = qualRe.exec(unquoted)) !== null) {
    const prefix = m[2];
    const prefixLower = prefix.toLowerCase();
    // Ignore SQL table aliases inside queries (`p.id`, `ei_primary.image_id`, `d.slug`, `s.id`, `a.id`)
    if (
      prefixLower === 'explore_india' ||
      SYSTEM_DATABASES.has(prefixLower) ||
      (prefixLower.startsWith('explore_india') && prefixLower !== allowedDb.toLowerCase())
    ) {
      violations.push(`Unsafe cross-schema qualified reference '${m[1]}'.`);
    }
  }

  if (!allowDdl) {
    if (/\b(CREATE|DROP|ALTER|TRUNCATE|RENAME|GRANT|REVOKE)\s+(TABLE|DATABASE|INDEX|USER|TRIGGER|PROCEDURE|FUNCTION|EVENT|VIEW)\b/i.test(unquoted)) {
      violations.push('DDL or privilege statements are prohibited during Phase 4 apply.');
    }
    if (/\bINSERT\s+IGNORE\b/i.test(unquoted)) {
      violations.push('INSERT IGNORE is prohibited because it conceals constraint errors.');
    }
    if (/\bREPLACE\s+INTO\b/i.test(unquoted)) {
      violations.push('Destructive REPLACE INTO is prohibited.');
    }
  }

  return {
    safe: violations.length === 0,
    violations
  };
}

export function assertSafeSql(sqlText, targetDb, options = {}) {
  const check = inspectSqlSafety(sqlText, targetDb, options);
  if (!check.safe) {
    throw new Error(`CTDMS_SAFETY_BLOCKED: ${check.violations.join('; ')}`);
  }
  return sqlText;
}

/**
 * Strips standalone `USE explore_india;` / database creation directives only after verifying
 * no remaining cross-schema references to `explore_india.` survive in DDL/DML statements.
 */
export function sanitizeSqlDumpForIsolatedDb(rawSql, targetDb) {
  const allowedDb = assertAllowedTargetDatabaseName(targetDb);
  const filteredLines = String(rawSql || '')
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim();
      if (/^CREATE\s+DATABASE\b/i.test(trimmed)) return false;
      if (/^USE\s+`?explore_india`?\s*;?$/i.test(trimmed)) return false;
      return true;
    })
    .join('\n');

  if (/\bUSE\s+`?explore_india`?/i.test(filteredLines)) {
    throw new Error('CTDMS_SAFETY_BLOCKED: Sanitized SQL still contains USE explore_india.');
  }
  if (/\b`?explore_india`?\s*\./i.test(filteredLines)) {
    throw new Error('CTDMS_SAFETY_BLOCKED: Dump contains qualified explore_india.<table> reference.');
  }
  return {
    targetDb: allowedDb,
    sql: filteredLines
  };
}

/**
 * Verifies on the live MySQL connection itself (`SELECT DATABASE()`) that queries run strictly
 * against the authorized isolated schema and never `explore_india`.
 */
export async function verifyConnectionDatabase(conn, expectedDb) {
  const safeExpected = assertAllowedTargetDatabaseName(expectedDb);
  const [rows] = await conn.query('SELECT DATABASE() AS db');
  const actualDb = normalizeDatabaseIdentifier(rows?.[0]?.db || '');
  if (!actualDb) {
    throw new Error('CTDMS_SAFETY_BLOCKED: Active database connection has no selected database (NULL).');
  }
  if (actualDb.toLowerCase() === LIVE_DATABASE_NAME) {
    throw new Error("CTDMS_SAFETY_BLOCKED: Connection resolved to live 'explore_india'. Aborting.");
  }
  if (actualDb !== safeExpected) {
    throw new Error(
      `CTDMS_SAFETY_BLOCKED: Connection database mismatch (actual='${actualDb}', expected='${safeExpected}').`
    );
  }
  return actualDb;
}

// The historical Phase 4 endpoint cannot meet the independent server identity gate.
export async function createIsolatedPhase4Connection() {
  throw new Error('DB_POLICY: historical Phase 4 connections disabled');
}

/**
 * Inspects existing dump/migration SQL files on disk for hardcoded `USE` or cross-schema refs.
 */
export function scanSqlFileForDatabaseHazards(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const matches = [];
  const lines = raw.split(/\r?\n/);
  lines.forEach((line, idx) => {
    if (/^\s*USE\s+`?[a-zA-Z0-9_]+`?/i.test(line)) {
      matches.push({ line: idx + 1, type: 'USE_STATEMENT', text: line.trim() });
    }
    if (/\bexplore_india\s*\./i.test(line)) {
      matches.push({ line: idx + 1, type: 'QUALIFIED_LIVE_REF', text: line.trim() });
    }
  });
  return { filePath, hazards: matches };
}

/**
 * Acquires a district-scoped MySQL advisory lock and prevents concurrent writes/rollbacks to the same district.
 */
export async function acquireDistrictAdvisoryLock(conn, dbName, stateSlug, districtSlug, timeoutSec = 2) {
  const safeDb = assertAllowedTargetDatabaseName(dbName);
  const lockName = `ctdms_${safeDb}_${stateSlug || 'unknown'}_${districtSlug || 'unknown'}`.slice(0, 64);
  const [rows] = await conn.query('SELECT GET_LOCK(?, ?) AS got_lock', [lockName, timeoutSec]);
  if (Number(rows?.[0]?.got_lock) !== 1) {
    throw new Error(
      `CTDMS_CONCURRENT_EXECUTION_BLOCKED: Could not acquire advisory lock '${lockName}' within ${timeoutSec}s.`
    );
  }
  return lockName;
}

export async function releaseDistrictAdvisoryLock(conn, lockName) {
  if (!lockName) return;
  try {
    await conn.query('SELECT RELEASE_LOCK(?)', [lockName]);
  } catch {
    // Ignore errors during cleanup release
  }
}

/**
 * Resolves the MySQL mysqldump binary cleanly on Windows or Unix environments.
 */
export function resolveMysqldumpBinary() {
  const winDefault = 'C:/Program Files/MySQL/MySQL Server 8.0/bin/mysqldump.exe';
  if (process.platform === 'win32' && fs.existsSync(winDefault)) {
    return winDefault;
  }
  return 'mysqldump';
}

// A live snapshot and an automatic administrator connection are separate
// authorities. Neither may be inferred from application credentials.
export function createVerifiedLiveSnapshotDump() {
  throw new Error('DB_POLICY: live snapshot authority unavailable');
}

export async function provisionPhase4IsolatedDatabase() {
  throw new Error('DB_POLICY: automatic Phase 4 provisioning disabled');
}

export default {
  LIVE_DATABASE_NAME,
  ISOLATED_PHASE4_DB,
  ISOLATED_PHASE4_USER,
  ISOLATED_PHASE4_HOST,
  STRICT_SQL_MODE,
  assertAllowedTargetDatabaseName,
  inspectSqlSafety,
  assertSafeSql,
  sanitizeSqlDumpForIsolatedDb,
  verifyConnectionDatabase,
  createIsolatedPhase4Connection,
  scanSqlFileForDatabaseHazards,
  resolveMysqldumpBinary,
  createVerifiedLiveSnapshotDump,
  provisionPhase4IsolatedDatabase
};
