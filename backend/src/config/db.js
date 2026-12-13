import mysql from 'mysql2/promise';
import { env } from './env.js';
import { resolveAppRole } from './runtimeConfig.js';

let pool = null;
let cimsPool = null;

function clampIntEnv(rawValue, fallback, minVal, maxVal) {
  const parsed = parseInt(rawValue, 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.min(Math.max(parsed, minVal), maxVal);
}

export function getPoolConfig() {
  const connectionLimit = clampIntEnv(process.env.DB_POOL_LIMIT, 20, 2, 100);
  const maxIdle = clampIntEnv(process.env.DB_POOL_MAX_IDLE, 10, 1, connectionLimit);
  const idleTimeout = clampIntEnv(process.env.DB_IDLE_TIMEOUT_MS, 60000, 1000, 300000);
  const queueLimit = clampIntEnv(process.env.DB_QUEUE_LIMIT, 100, 1, 1000);
  const connectTimeout = clampIntEnv(process.env.DB_CONNECT_TIMEOUT_MS, 5000, 500, 30000);
  const queryTimeoutMs = clampIntEnv(process.env.DB_QUERY_TIMEOUT_MS, 8000, 50, 60000);

  return {
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    waitForConnections: true,
    connectionLimit,
    maxIdle,
    idleTimeout,
    queueLimit,
    connectTimeout,
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
    queryTimeoutMs
  };
}

export function getCimsPoolConfig({ requireExplicit = false } = {}) {
  const user = process.env.CIMS_DB_USER ? String(process.env.CIMS_DB_USER).trim() : '';
  const password = process.env.CIMS_DB_PASSWORD !== undefined ? String(process.env.CIMS_DB_PASSWORD) : '';
  const database = process.env.CIMS_DB_NAME ? String(process.env.CIMS_DB_NAME).trim() : '';

  if (requireExplicit || resolveAppRole({ strict: false }) === 'cims_worker') {
    if (!user || !password || !database) {
      throw new Error(
        'CIMS_CONFIG_ERROR: Dedicated CIMS_DB_USER, CIMS_DB_PASSWORD, and CIMS_DB_NAME are mandatory; silent fallback to public DB credentials is forbidden.'
      );
    }
  }

  const connectionLimit = clampIntEnv(process.env.CIMS_DB_POOL_LIMIT, 10, 2, 50);
  const maxIdle = clampIntEnv(process.env.CIMS_DB_POOL_MAX_IDLE, 5, 1, connectionLimit);
  const idleTimeout = clampIntEnv(process.env.DB_IDLE_TIMEOUT_MS, 60000, 1000, 300000);
  const queueLimit = clampIntEnv(process.env.CIMS_DB_QUEUE_LIMIT, 50, 1, 500);
  const connectTimeout = clampIntEnv(process.env.DB_CONNECT_TIMEOUT_MS, 5000, 500, 30000);
  const queryTimeoutMs = clampIntEnv(process.env.CIMS_DB_QUERY_TIMEOUT_MS, 10000, 50, 60000);

  return {
    host: process.env.CIMS_DB_HOST || env.DB_HOST,
    port: parseInt(process.env.CIMS_DB_PORT || env.DB_PORT, 10) || 3306,
    user: user || env.DB_USER,
    password: user ? password : env.DB_PASSWORD,
    database: database || env.DB_NAME,
    waitForConnections: true,
    connectionLimit,
    maxIdle,
    idleTimeout,
    queueLimit,
    connectTimeout,
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
    queryTimeoutMs
  };
}

export function applyMaxExecutionTimeHint(sql, timeoutMs = getPoolConfig().queryTimeoutMs) {
  if (typeof sql !== 'string' || !timeoutMs) return sql;
  if (/MAX_EXECUTION_TIME/i.test(sql)) return sql;
  const trimmed = sql.trimStart();
  if (!/^SELECT\s+/i.test(trimmed)) return sql;
  return sql.replace(/^(\s*SELECT\s+)/i, `$1/*+ MAX_EXECUTION_TIME(${Math.max(1, parseInt(timeoutMs, 10))}) */ `);
}

export async function queryWithTimeout(sql, params = [], { timeoutMs = getPoolConfig().queryTimeoutMs, poolOverride = null } = {}) {
  const activePool = poolOverride || getPool();
  const hintedSql = applyMaxExecutionTimeHint(sql, timeoutMs);
  return activePool.query({
    sql: hintedSql,
    values: params,
    timeout: timeoutMs
  });
}

export function getPool() {
  if (!pool) {
    const cfg = getPoolConfig();
    pool = mysql.createPool({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      waitForConnections: cfg.waitForConnections,
      connectionLimit: cfg.connectionLimit,
      maxIdle: cfg.maxIdle,
      idleTimeout: cfg.idleTimeout,
      queueLimit: cfg.queueLimit,
      connectTimeout: cfg.connectTimeout,
      enableKeepAlive: cfg.enableKeepAlive,
      keepAliveInitialDelay: cfg.keepAliveInitialDelay
    });
  }
  return pool;
}

export function getPoolMetrics() {
  const cfg = getPoolConfig();
  const internal = pool?.pool;
  return {
    configured: {
      connectionLimit: cfg.connectionLimit,
      maxIdle: cfg.maxIdle,
      idleTimeout: cfg.idleTimeout,
      queueLimit: cfg.queueLimit,
      connectTimeout: cfg.connectTimeout,
      queryTimeoutMs: cfg.queryTimeoutMs
    },
    activeConnections: internal?._allConnections?.length ?? 0,
    freeConnections: internal?._freeConnections?.length ?? 0,
    queuedRequests: internal?._connectionQueue?.length ?? 0
  };
}

/**
 * Checks whether MySQL connection pool can execute a ping query.
 */
export async function testConnection() {
  try {
    const [rows] = await queryWithTimeout('SELECT 1 AS ready', [], { timeoutMs: 3000 });
    return { connected: true, rows };
  } catch (error) {
    return { connected: false, error: error.message };
  }
}

export function getCimsPool({ requireExplicit = true } = {}) {
  const role = resolveAppRole({ defaultRole: 'combined', strict: false });
  if (role === 'public_api') {
    throw new Error(
      'CIMS_POOL_FORBIDDEN_IN_PUBLIC_API: Privileged CIMS database pool cannot be accessed inside public_api runtime.'
    );
  }
  if (!cimsPool) {
    const cfg = getCimsPoolConfig({ requireExplicit });
    cimsPool = mysql.createPool({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      waitForConnections: cfg.waitForConnections,
      connectionLimit: cfg.connectionLimit,
      maxIdle: cfg.maxIdle,
      idleTimeout: cfg.idleTimeout,
      queueLimit: cfg.queueLimit,
      connectTimeout: cfg.connectTimeout,
      enableKeepAlive: cfg.enableKeepAlive,
      keepAliveInitialDelay: cfg.keepAliveInitialDelay
    });
  }
  return cimsPool;
}

export function getCimsServicePool() {
  const role = resolveAppRole({ defaultRole: 'combined', strict: false });
  if (role === 'public_api') {
    throw new Error(
      'CIMS_POOL_FORBIDDEN_IN_PUBLIC_API: Privileged CIMS operations are blocked under APP_ROLE=public_api.'
    );
  }
  if (role === 'cims_worker') {
    return getCimsPool({ requireExplicit: true });
  }
  return process.env.CIMS_DB_USER ? getCimsPool({ requireExplicit: true }) : getPool();
}

export const getPublicPool = getPool;

export async function testCimsConnection() {
  try {
    const [rows] = await queryWithTimeout('SELECT 1 AS ready', [], {
      timeoutMs: 3000,
      poolOverride: getCimsPool({ requireExplicit: true })
    });
    return { connected: true, rows };
  } catch (error) {
    return { connected: false, error: error.message };
  }
}

export async function closePool() {
  if (pool) {
    await pool.end();
    pool = null;
  }
  if (cimsPool) {
    await cimsPool.end();
    cimsPool = null;
  }
}

export default {
  getPool,
  getPublicPool,
  getCimsPool,
  getCimsServicePool,
  getPoolConfig,
  getCimsPoolConfig,
  getPoolMetrics,
  applyMaxExecutionTimeHint,
  queryWithTimeout,
  testConnection,
  testCimsConnection,
  closePool
};
