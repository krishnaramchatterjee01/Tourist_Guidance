import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import mysql from 'mysql2/promise';
import { env } from '../config/env.js';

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

/**
 * Creates a safe read/write connection strictly bound to an isolated test database.
 * Uses dedicated isolated credentials when connecting as ISOLATED_PHASE4_USER.
 */
export async function createIsolatedPhase4Connection({
  host = env.DB_HOST,
  port = env.DB_PORT,
  user = ISOLATED_PHASE4_USER,
  password = null,
  database = ISOLATED_PHASE4_DB,
  multipleStatements = false
} = {}) {
  const safeDb = assertAllowedTargetDatabaseName(database);
  const resolvedPassword = resolveIsolatedPhase4Password(password);
  const conn = await mysql.createConnection({
    host,
    port,
    user,
    password: resolvedPassword,
    database: safeDb,
    multipleStatements
  });

  try {
    await verifyConnectionDatabase(conn, safeDb);
    await conn.query(`SET SESSION sql_mode = '${STRICT_SQL_MODE}'`);
    return conn;
  } catch (err) {
    await conn.end().catch(() => {});
    throw err;
  }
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
 * Resolves the MySQL mysqldump binary cleanly on Windows or Unix environments.
 */
export function resolveMysqldumpBinary() {
  const winDefault = 'C:/Program Files/MySQL/MySQL Server 8.0/bin/mysqldump.exe';
  if (process.platform === 'win32' && fs.existsSync(winDefault)) {
    return winDefault;
  }
  return 'mysqldump';
}

/**
 * Captures a read-only logical dump of `explore_india` cleanly using MYSQL_PWD env injection
 * (never exposing credentials on CLI args), verifies exit status, size, and SHA-256.
 */
export function createVerifiedLiveSnapshotDump(outputPath, {
  host = env.DB_HOST,
  port = env.DB_PORT,
  user = env.DB_USER,
  password = env.DB_PASSWORD,
  sourceDb = LIVE_DATABASE_NAME
} = {}) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const exe = resolveMysqldumpBinary();
  const args = [
    `--host=${host}`,
    `--port=${port}`,
    `--user=${user}`,
    '--single-transaction',
    '--routines',
    '--triggers',
    '--events',
    '--hex-blob',
    '--set-gtid-purged=OFF',
    `--result-file=${outputPath}`,
    sourceDb
  ];

  const res = spawnSync(exe, args, {
    env: { ...process.env, MYSQL_PWD: password },
    encoding: 'utf8'
  });

  if (res.status !== 0) {
    throw new Error(`mysqldump failed with status ${res.status}: ${res.stderr || 'unknown error'}`);
  }

  const content = fs.readFileSync(outputPath);
  const sha256 = crypto.createHash('sha256').update(content).digest('hex');
  const tail = content.slice(Math.max(0, content.length - 512)).toString('utf8');
  const hasDumpCompleted = tail.includes('-- Dump completed');
  const tableCreates = (content.toString('utf8').match(/^CREATE TABLE `/gm) || []).length;

  if (!hasDumpCompleted || content.length < 1000000 || tableCreates < 10) {
    throw new Error('Logical backup failed structural integrity validation.');
  }

  return {
    filePath: outputPath,
    bytes: content.length,
    sha256,
    exitCode: res.status,
    tableCreates,
    hasDumpCompleted
  };
}

/**
 * Clones post-Phase-3 structure + data strictly into an isolated test database
 * (`explore_india_phase4_test`) and provisions restricted schema-only credentials
 * (`ctdms_phase4_test@127.0.0.1` with ZERO access to live `explore_india`).
 */
export async function provisionPhase4IsolatedDatabase({
  dumpFilePath,
  targetDb = ISOLATED_PHASE4_DB,
  isolatedUser = ISOLATED_PHASE4_USER,
  isolatedHost = ISOLATED_PHASE4_HOST,
  isolatedPassword = null,
  host = env.DB_HOST,
  port = env.DB_PORT,
  adminUser = env.DB_USER,
  adminPassword = env.DB_PASSWORD
} = {}) {
  const safeTargetDb = assertAllowedTargetDatabaseName(targetDb);
  const resolvedIsolatedPassword = resolveIsolatedPhase4Password(isolatedPassword);
  const rawDump = fs.readFileSync(dumpFilePath, 'utf8');
  const { sql: sanitizedDump } = sanitizeSqlDumpForIsolatedDb(rawDump, safeTargetDb);

  const adminConn = await mysql.createConnection({
    host,
    port,
    user: adminUser,
    password: adminPassword,
    multipleStatements: true
  });

  try {
    await adminConn.query(`DROP DATABASE IF EXISTS \`${safeTargetDb}\``);
    await adminConn.query(
      `CREATE DATABASE \`${safeTargetDb}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );

    await adminConn.query(
      `CREATE USER IF NOT EXISTS '${isolatedUser}'@'${isolatedHost}' IDENTIFIED BY ?`,
      [resolvedIsolatedPassword]
    );
    await adminConn.query(
      `ALTER USER '${isolatedUser}'@'${isolatedHost}' IDENTIFIED BY ?`,
      [resolvedIsolatedPassword]
    );
    await adminConn.query(
      `REVOKE ALL PRIVILEGES, GRANT OPTION FROM '${isolatedUser}'@'${isolatedHost}'`
    );
    await adminConn.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, ALTER, INDEX, REFERENCES, LOCK TABLES ON \`${safeTargetDb}\`.* TO '${isolatedUser}'@'${isolatedHost}'`
    );
    await adminConn.query('FLUSH PRIVILEGES');
  } finally {
    await adminConn.end();
  }

  // Execute sanitized dump purely through the isolated schema-restricted user!
  const loadConn = await mysql.createConnection({
    host,
    port,
    user: isolatedUser,
    password: isolatedPassword,
    database: safeTargetDb,
    multipleStatements: true
  });

  try {
    await verifyConnectionDatabase(loadConn, safeTargetDb);
    await loadConn.query(sanitizedDump);

    const [[counts]] = await loadConn.query(
      `SELECT
        DATABASE() AS db,
        (SELECT COUNT(*) FROM schema_migrations) AS schema_migrations,
        (SELECT COUNT(*) FROM states) AS states,
        (SELECT COUNT(*) FROM districts) AS districts,
        (SELECT COUNT(*) FROM tourist_places) AS tourist_places,
        (SELECT COUNT(*) FROM accommodations) AS accommodations,
        (SELECT COUNT(*) FROM tourist_place_accommodations) AS tourist_place_accommodations,
        (SELECT COUNT(*) FROM images) AS images,
        (SELECT COUNT(*) FROM entity_images) AS entity_images,
        (SELECT COUNT(*) FROM entity_images WHERE is_active = 1) AS active_entity_images`
    );
    return counts;
  } finally {
    await loadConn.end();
  }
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
