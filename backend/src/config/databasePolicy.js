// No driver, dotenv or filesystem access here. Only reviewed profiles may reach a factory.
import { publicDatabaseTls } from './publicDatabaseTls.js';

export const LIVE = 'LIVE_RUNTIME';
export const DISPOSABLE = 'INDEPENDENT_DISPOSABLE_ENVIRONMENT';
const profiles = {
  [LIVE]: {
    port: 3306, database: 'explore_india',
    public_api: 'explore_api_runtime', cims_worker: 'explore_cims_admin'
  },
  [DISPOSABLE]: {
    port: 13306, database: 'explore_india_stage04_disposable_test',
    public_api: 'stage04_reader', cims_worker: 'stage04_writer', verification: 'stage04_verify'
  }
};

const fields = ['environment', 'role', 'host', 'port', 'database', 'user', 'password', 'serverUuid', 'dataDirectory'];
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function requireSafe(ok, reason) {
  if (!ok) throw new Error('DB_POLICY: ' + reason);
}

function checkKeys(input, keys) {
  requireSafe(input && Object.getPrototypeOf(input) === Object.prototype &&
    Reflect.ownKeys(input).every(key => keys.includes(key) &&
      Object.hasOwn(Object.getOwnPropertyDescriptor(input, key), 'value')), 'unexpected connection options');
}

// Windows service and disposable paths must be absolute, local and unambiguous.
function directory(value) {
  requireSafe(typeof value === 'string', 'data directory required');
  const path = value.replaceAll('\\', '/').replace(/\/$/, '');
  requireSafe(/^[a-z]:\//i.test(path) && path.slice(3).split('/').every(part =>
    part && !/[<>:"|?*\x00-\x1f]/.test(part) && !/[ .]$/.test(part)), 'invalid data directory');
  return path.toLowerCase();
}

export function validateConnection(input) {
  checkKeys(input, fields);
  requireSafe(fields.every(key => Object.hasOwn(input, key)), 'incomplete connection profile');
  const { environment, role, host, port, database, user, password, serverUuid, dataDirectory } = input;
  requireSafe(environment === LIVE || environment === DISPOSABLE,
    'explicit DB_ENVIRONMENT required, historical and offline connections disabled');
  const profile = profiles[environment];
  requireSafe(role === 'public_api' || role === 'cims_worker' ||
    (environment === DISPOSABLE && role === 'verification'), 'missing or disabled connection role');
  requireSafe(host === '127.0.0.1' && (port === profile.port || port === String(profile.port)),
    'explicit loopback host and approved port required');
  requireSafe(database === profile.database, 'unauthorized database');
  requireSafe(user === profile[role], 'dedicated role username required');
  requireSafe(typeof password === 'string' && password.trim() && !password.includes('\0'),
    'dedicated role password required');
  requireSafe(typeof serverUuid === 'string' && uuid.test(serverUuid) && !/^0{8}(-0+)+$/.test(serverUuid),
    'expected server UUID required');
  const dir = directory(dataDirectory);
  requireSafe(dir.endsWith('/exploreindia/ctdms-stage04-mysql/data') === (environment === DISPOSABLE),
    'directory does not match environment');
  return Object.freeze({ environment, role, host, port: profile.port, database, user, password,
    serverUuid: serverUuid.toLowerCase(), dataDirectory: dir });
}

// Never use the live variables as defaults for the disposable instance.
export function runtimeProfile(role, source) {
  const environment = source.DB_ENVIRONMENT;
  const app = source.APP_ROLE;
  requireSafe(app === 'public_api' || app === 'cims_worker' || app === 'combined', 'explicit APP_ROLE required');
  requireSafe((role === 'public_api' || role === 'cims_worker') && (app === role || app === 'combined'),
    'database role forbidden for this runtime');
  requireSafe(environment !== LIVE || (source.NODE_ENV !== 'test' && !source.NODE_TEST_CONTEXT),
    'live target forbidden during tests');
  const prefix = environment === DISPOSABLE ? 'DISPOSABLE_' : '';
  const key = prefix + (role === 'public_api' ? 'DB_' : 'CIMS_DB_');
  const target = prefix + 'DB_';
  for (const name of ['SOCKET', 'SOCKET_PATH', 'NAMED_PIPE', 'URL', 'URI', 'OPTIONS', 'MULTIPLE_STATEMENTS']) {
    requireSafe(source[key + name] === undefined && source[target + name] === undefined, 'ambiguous database options');
  }
  requireSafe(source.DATABASE_URL === undefined && source.MYSQL_UNIX_PORT === undefined,
    'ambiguous database destination');
  return validateConnection({
    environment, role, host: source[key + 'HOST'], port: source[key + 'PORT'],
    database: source[key + 'NAME'], user: source[key + 'USER'], password: source[key + 'PASSWORD'],
    serverUuid: source[target + 'SERVER_UUID'], dataDirectory: source[target + 'DATA_DIRECTORY']
  });
}

export const identitySql = 'SELECT @@server_uuid AS serverUuid, @@port AS port, @@datadir AS dataDirectory, ' +
  'CURRENT_USER() AS account, USER() AS login, DATABASE() AS db';

function driverConfig({ host, port, database, user, password }) {
  return { host, port, database, user, password, multipleStatements: false, flags: '-LOCAL_FILES' };
}

function transport(target) {
  return target.environment === LIVE && target.role === 'public_api' ? publicDatabaseTls(target) : null;
}

async function verifiedCheckout(target, acquire, tls) {
  let conn;
  try {
    conn = await acquire();
    tls?.verify(conn);
    const [rows] = await conn.query(identitySql);
    const row = rows[0];
    const account = target.user + '@' + target.host;
    if (rows.length === 1 && row.serverUuid.toLowerCase() === target.serverUuid &&
        row.port === target.port && directory(row.dataDirectory) === target.dataDirectory &&
        row.account === account && (row.login === account || row.login === target.user + '@localhost') &&
        row.db === target.database) return conn;
  } catch {
    // Discard driver diagnostics, which may include credentials, connection options or SQL.
  }
  if (conn) {
    try { await conn.destroy(); } catch { try { await conn.end(); } catch {} }
  }
  throw new Error('DB_IDENTITY: connection or identity verification failed');
}

export async function openVerifiedConnection(input, createConnection) {
  const target = validateConnection(input);
  const tls = transport(target);
  const conn = await verifiedCheckout(target, () => createConnection({ ...driverConfig(target), ...tls?.options }), tls);
  return leaseConnection(conn, () => {}, false);
}

function leaseConnection(conn, checkRuntime, pooled) {
  let active = true;
  const lease = {
    destroy() { if (active) { active = false; conn.destroy(); } }
  };
  if (pooled) {
    lease.release = () => { if (active) { active = false; conn.release(); } };
  } else {
    lease.end = async () => { if (active) { active = false; await conn.end(); } };
  }
  for (const method of ['query', 'execute', 'beginTransaction', 'commit', 'rollback']) {
    lease[method] = async (...args) => {
      requireSafe(active, 'connection already released');
      checkRuntime();
      return conn[method](...args);
    };
  }
  return Object.freeze(lease);
}

// Every checkout, including implicit query/execute checkouts, must pass the same
// identity check. Never expose the driver's pool or a reusable released handle.
export function createVerifiedPool(input, createPool, limits, checkRuntime) {
  const target = validateConnection(input);
  const keys = ['connectionLimit', 'maxIdle', 'idleTimeout', 'queueLimit', 'connectTimeout'];
  checkKeys(limits, keys);
  requireSafe(typeof checkRuntime === 'function', 'runtime guard required');
  requireSafe(keys.every(k => Number.isSafeInteger(limits[k]) && limits[k] > 0), 'invalid pool limits');
  checkRuntime();
  const tls = transport(target);
  let raw;
  try {
    raw = createPool({ ...driverConfig(target), ...tls?.options, ...limits, waitForConnections: true,
      enableKeepAlive: true, keepAliveInitialDelay: 0 });
  } catch {
    throw new Error('DB_POLICY: pool initialization failed');
  }
  async function getConnection() {
    checkRuntime();
    const conn = await verifiedCheckout(target, () => raw.getConnection(), tls);
    return leaseConnection(conn, checkRuntime, true);
  }
  async function run(method, args) {
    const lease = await getConnection();
    try { return await lease[method](...args); } finally { lease.release(); }
  }
  return Object.freeze({
    getConnection, query: (...args) => run('query', args), execute: (...args) => run('execute', args),
    end: () => raw.end(),
    metrics: () => ({
      activeConnections: raw.pool?._allConnections?.length ?? 0,
      freeConnections: raw.pool?._freeConnections?.length ?? 0,
      queuedRequests: raw.pool?._connectionQueue?.length ?? 0
    }),
    // schemaCapabilities uses this non-sensitive cache key.
    pool: Object.freeze({ config: Object.freeze({ connectionConfig: Object.freeze({
      host: target.host, port: target.port, database: target.database
    }) }) })
  });
}
