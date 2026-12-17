import mysql from 'mysql2/promise';
import './env.js';
import { createVerifiedPool, runtimeProfile } from './databasePolicy.js';

let pool = null;
let cimsPool = null;

function clampIntEnv(rawValue, fallback, minVal, maxVal) {
  const parsed = parseInt(rawValue, 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.min(Math.max(parsed, minVal), maxVal);
}

function publicLimits() {
  const connectionLimit = clampIntEnv(process.env.DB_POOL_LIMIT, 20, 2, 100);
  const maxIdle = clampIntEnv(process.env.DB_POOL_MAX_IDLE, 10, 1, connectionLimit);
  const idleTimeout = clampIntEnv(process.env.DB_IDLE_TIMEOUT_MS, 60000, 1000, 300000);
  const queueLimit = clampIntEnv(process.env.DB_QUEUE_LIMIT, 100, 1, 1000);
  const connectTimeout = clampIntEnv(process.env.DB_CONNECT_TIMEOUT_MS, 5000, 500, 30000);
  const queryTimeoutMs = clampIntEnv(process.env.DB_QUERY_TIMEOUT_MS, 8000, 50, 60000);

  return {
    connectionLimit,
    maxIdle,
    idleTimeout,
    queueLimit,
    connectTimeout,
    queryTimeoutMs
  };
}

function cimsLimits() {
  const connectionLimit = clampIntEnv(process.env.CIMS_DB_POOL_LIMIT, 10, 2, 50);
  const maxIdle = clampIntEnv(process.env.CIMS_DB_POOL_MAX_IDLE, 5, 1, connectionLimit);
  const idleTimeout = clampIntEnv(process.env.DB_IDLE_TIMEOUT_MS, 60000, 1000, 300000);
  const queueLimit = clampIntEnv(process.env.CIMS_DB_QUEUE_LIMIT, 50, 1, 500);
  const connectTimeout = clampIntEnv(process.env.DB_CONNECT_TIMEOUT_MS, 5000, 500, 30000);
  const queryTimeoutMs = clampIntEnv(process.env.CIMS_DB_QUERY_TIMEOUT_MS, 10000, 50, 60000);

  return {
    connectionLimit,
    maxIdle,
    idleTimeout,
    queueLimit,
    connectTimeout,
    queryTimeoutMs
  };
}

function describe(role, limits) {
  const { host, port, database, user } = runtimeProfile(role, process.env);
  return { host, port, database, user, ...limits };
}

export function getPoolConfig() {
  return describe('public_api', publicLimits());
}

export function getCimsPoolConfig() {
  return describe('cims_worker', cimsLimits());
}

function newPool(role, { queryTimeoutMs, ...limits }) {
  const target = runtimeProfile(role, process.env);
  return createVerifiedPool(target, mysql.createPool, limits, () => {
    const current = runtimeProfile(role, process.env);
    if (Object.keys(target).some(key => current[key] !== target[key])) {
      throw new Error('DB_POLICY: configuration changed, close the pool before reuse');
    }
  });
}

export function applyMaxExecutionTimeHint(sql, timeoutMs = publicLimits().queryTimeoutMs) {
  if (typeof sql !== 'string' || !timeoutMs) return sql;
  if (/MAX_EXECUTION_TIME/i.test(sql)) return sql;
  const trimmed = sql.trimStart();
  if (!/^SELECT\s+/i.test(trimmed)) return sql;
  return sql.replace(/^(\s*SELECT\s+)/i, `$1/*+ MAX_EXECUTION_TIME(${Math.max(1, parseInt(timeoutMs, 10))}) */ `);
}

export async function queryWithTimeout(sql, params = [], { timeoutMs = publicLimits().queryTimeoutMs, poolOverride = null } = {}) {
  if (poolOverride !== null && poolOverride !== pool && poolOverride !== cimsPool) {
    throw new Error('DB_POLICY: unverified pool override');
  }
  const activePool = poolOverride ?? getPool();
  const hintedSql = applyMaxExecutionTimeHint(sql, timeoutMs);
  return activePool.query({
    sql: hintedSql,
    values: params,
    timeout: timeoutMs
  });
}

export function getPool() {
  runtimeProfile('public_api', process.env);
  pool ??= newPool('public_api', publicLimits());
  return pool;
}

export function getPoolMetrics() {
  const cfg = publicLimits();
  return {
    configured: {
      connectionLimit: cfg.connectionLimit,
      maxIdle: cfg.maxIdle,
      idleTimeout: cfg.idleTimeout,
      queueLimit: cfg.queueLimit,
      connectTimeout: cfg.connectTimeout,
      queryTimeoutMs: cfg.queryTimeoutMs
    },
    ...(pool?.metrics() ?? { activeConnections: 0, freeConnections: 0, queuedRequests: 0 })
  };
}

/**
 * Checks whether MySQL connection pool can execute a ping query.
 */
export async function testConnection() {
  try {
    const [rows] = await queryWithTimeout('SELECT 1 AS ready', [], { timeoutMs: 3000 });
    return { connected: true, rows };
  } catch {
    return { connected: false, error: 'Database check failed, verify the role and server identity' };
  }
}

export function getCimsPool() {
  if (process.env.APP_ROLE === 'public_api') {
    throw new Error('CIMS_POOL_FORBIDDEN_IN_PUBLIC_API: dedicated worker role required');
  }
  runtimeProfile('cims_worker', process.env);
  cimsPool ??= newPool('cims_worker', cimsLimits());
  return cimsPool;
}

export const getCimsServicePool = getCimsPool;
export const getPublicPool = getPool;

export async function testCimsConnection() {
  try {
    const [rows] = await queryWithTimeout('SELECT 1 AS ready', [], {
      timeoutMs: 3000,
      poolOverride: getCimsPool({ requireExplicit: true })
    });
    return { connected: true, rows };
  } catch {
    return { connected: false, error: 'Database check failed, verify the role and server identity' };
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
