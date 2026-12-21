// No driver, dotenv or filesystem access here. Only reviewed profiles may reach a factory.
import { publicDatabaseTls } from './publicDatabaseTls.js';

export const LIVE = 'LIVE_RUNTIME';
export const DISPOSABLE = 'INDEPENDENT_DISPOSABLE_ENVIRONMENT';
const profiles = {
  [LIVE]: {
    port: 3306, database: 'explore_india',
    public_api: 'explore_api_runtime', cims_worker: 'explore_cims_admin', readonly_audit: 'mcp_readonly'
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
  requireSafe(
    role === 'public_api' ||
    role === 'cims_worker' ||
    (environment === LIVE && role === 'readonly_audit') ||
    (environment === DISPOSABLE && role === 'verification'),
    'missing or disabled connection role'
  );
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
  return target.environment === LIVE && (target.role === 'public_api' || target.role === 'readonly_audit')
    ? publicDatabaseTls(target)
    : null;
}

async function verifiedCheckout(target, acquire, tls) {
  let conn;
  let pinRejected = false;
  let transportEvidence = null;
  try {
    conn = await acquire();
    if (tls) {
      transportEvidence = tls.verify(conn);
    }
    const [rows] = await conn.query(identitySql);
    const row = rows[0];
    const account = target.user + '@' + target.host;
    if (rows.length === 1 && row.serverUuid.toLowerCase() === target.serverUuid &&
        row.port === target.port && directory(row.dataDirectory) === target.dataDirectory &&
        row.account === account && (row.login === account || row.login === target.user + '@localhost') &&
        row.db === target.database) {
      return { conn, transportEvidence };
    }
  } catch (err) {
    if (err?.message?.startsWith('DB_TLS_PIN_REJECTED:')) {
      pinRejected = true;
    }
    // Discard driver diagnostics, which may include credentials, connection options or SQL.
  }
  if (conn) {
    try { await conn.destroy(); } catch { try { await conn.end(); } catch {} }
  }
  if (pinRejected) {
    throw new Error('DB_TLS_PIN_REJECTED: TLS server certificate pinning verification failed');
  }
  throw new Error('DB_IDENTITY: connection or identity verification failed');
}

export async function openVerifiedConnection(input, createConnection) {
  const target = validateConnection(input);
  requireSafe(target.role !== 'readonly_audit', 'readonly_audit must use openReadonlyAuditConnection');
  const tls = transport(target);
  const { conn } = await verifiedCheckout(target, () => createConnection({ ...driverConfig(target), ...tls?.options }, tls), tls);
  return leaseConnection(conn, () => {}, false);
}

/**
 * Dedicated least-privilege connection boundary for `readonly_audit`.
 * Forbids unrestricted `.query()`, `.execute()`, and transactions; exposes only
 * `executeTemplate(templateKey, params)`, `getTransportEvidence()`, `end()`, and `destroy()`.
 */
export const SESSION_READ_ONLY_SQL = 'SET SESSION TRANSACTION READ ONLY';

/**
 * Single immutable reviewed SQL template registry for strictly read-only audit inspection.
 */
export const READONLY_AUDIT_SQL_TEMPLATES = Object.freeze({
  SET_SESSION_READ_ONLY: SESSION_READ_ONLY_SQL,
  E2_SERVER_IDENTITY:
    'SELECT @@version AS version, @@server_uuid AS server_uuid, @@port AS port, @@datadir AS datadir, DATABASE() AS db, CURRENT_USER() AS account, USER() AS login, @@transaction_read_only AS tx_read_only, @@read_only AS global_read_only, @@super_read_only AS super_read_only',
  E2_EFFECTIVE_ROLES:
    'SELECT CURRENT_ROLE() AS current_role, CONNECTION_ID() AS connection_id, @@global.mandatory_roles AS mandatory_roles, @@global.activate_all_roles_on_login AS activate_all_roles_on_login',
  E2_SHOW_GRANTS: 'SHOW GRANTS FOR CURRENT_USER()',
  E2_SSL_STATUS:
    "SHOW SESSION STATUS WHERE Variable_name IN ('Ssl_cipher', 'Ssl_version', 'Ssl_verify_mode', 'Ssl_verify_depth', 'Ssl_server_not_before', 'Ssl_server_not_after')",
  E3_SHOW_TABLES: 'SHOW TABLES',
  E3_TABLE_COLLATIONS:
    'SELECT TABLE_NAME, TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME ASC',
  E3_COLUMN_COLLATIONS:
    'SELECT TABLE_NAME, COLUMN_NAME, COLLATION_NAME, CHARACTER_SET_NAME, DATA_TYPE, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME ASC, ORDINAL_POSITION ASC',
  E3_SCHEMA_MIGRATIONS: 'SELECT version, applied_at FROM schema_migrations ORDER BY version ASC',
  E3_COLUMNS_STATES: 'SHOW COLUMNS FROM states',
  E3_COLUMNS_DISTRICTS: 'SHOW COLUMNS FROM districts',
  E3_COLUMNS_PLACES: 'SHOW COLUMNS FROM tourist_places',
  E3_COLUMNS_ACCOMMODATIONS: 'SHOW COLUMNS FROM accommodations',
  E3_COLUMNS_PLACE_ACCOMMODATIONS: 'SHOW COLUMNS FROM tourist_place_accommodations',
  E3_COLUMNS_PLACE_SOURCES: 'SHOW COLUMNS FROM tourist_place_sources',
  E3_COLUMNS_ENTITY_IMAGES: 'SHOW COLUMNS FROM entity_images',
  E3_COLUMNS_IMAGES: 'SHOW COLUMNS FROM images',
  E3_STATES_WB: "SELECT id, name, slug, region_type FROM states WHERE slug = ? LIMIT 1",
  E3_DISTRICTS_ALL_WB:
    'SELECT id, state_id, name, slug, about_description FROM districts WHERE state_id = ? ORDER BY id ASC',
  E3_ALL_PLACE_IDENTITIES:
    'SELECT id, source_id, state_id, district_id, slug, name FROM tourist_places ORDER BY id ASC',
  E3_PLACES_BY_DISTRICTS:
    'SELECT * FROM tourist_places WHERE district_id IN (?, ?, ?, ?, ?) ORDER BY id ASC',
  E3_ALL_ACCOMMODATIONS:
    'SELECT * FROM accommodations ORDER BY id ASC',
  E3_ALL_PLACE_ACCOMMODATIONS_GLOBAL:
    'SELECT tpa.id, tpa.place_id, tpa.accommodation_id, p.district_id AS place_district_id, p.slug AS place_slug, a.source_id AS accommodation_source_id, a.district_id AS accommodation_district_id, tpa.distance_km, tpa.distance_notes FROM tourist_place_accommodations tpa JOIN tourist_places p ON p.id = tpa.place_id JOIN accommodations a ON a.id = tpa.accommodation_id ORDER BY tpa.place_id ASC, tpa.id ASC',
  E3_PLACE_ACCOMMODATIONS_BY_PLACES:
    'SELECT tpa.id, tpa.place_id, tpa.accommodation_id, a.source_id AS accommodation_source_id, tpa.distance_km, tpa.distance_notes FROM tourist_place_accommodations tpa JOIN accommodations a ON a.id = tpa.accommodation_id WHERE tpa.place_id IN (?) ORDER BY tpa.place_id ASC, tpa.id ASC',
  E3_PLACE_SOURCES_BY_PLACES:
    'SELECT id, place_id, source_title, source_url, publisher, source_type, publication_date, accessed_at, last_verified_at, supported_fields_json, limitations FROM tourist_place_sources WHERE place_id IN (?) ORDER BY place_id ASC, id ASC',
  E3_ENTITY_IMAGES_BY_PLACES:
    "SELECT ei.id AS entity_image_id, ei.entity_type, ei.place_id, ei.image_role, ei.display_order, ei.is_active, i.id AS image_id, i.provider_name, i.provider_image_id, i.original_url, i.display_url, i.content_hash, i.status, i.review_status, i.is_locked FROM entity_images ei JOIN images i ON i.id = ei.image_id WHERE ei.entity_type = 'tourist_place' AND ei.place_id IN (?) ORDER BY ei.place_id ASC, ei.image_role ASC, ei.display_order ASC, ei.id ASC"
});

export async function openReadonlyAuditConnection(input, createConnectionOrOptions = {}) {
  const target = validateConnection(input);
  requireSafe(target.environment === LIVE && target.role === 'readonly_audit',
    'openReadonlyAuditConnection requires LIVE readonly_audit profile');

  let createConnection;
  if (typeof createConnectionOrOptions === 'function') {
    createConnection = createConnectionOrOptions;
  } else {
    requireSafe(
      createConnectionOrOptions &&
      !Object.hasOwn(createConnectionOrOptions, 'allowedTemplates') &&
      !Object.hasOwn(createConnectionOrOptions, 'sessionInitSql') &&
      !Object.hasOwn(createConnectionOrOptions, 'requirePreAuthVerification'),
      'readonly_audit policy bypass options are forbidden'
    );
    createConnection = createConnectionOrOptions?.createConnection;
  }
  requireSafe(typeof createConnection === 'function', 'readonly_audit connection factory required');

  const tls = transport(target);
  requireSafe(Boolean(tls), 'readonly_audit requires pinned local TLS transport');

  let preAuthVerified = false;
  let transportEvidence = null;
  const { conn, transportEvidence: postEvidence } = await verifiedCheckout(
    target,
    () => createConnection(
      { ...driverConfig(target), ...tls.options },
      {
        onPreAuthVerify(socket) {
          transportEvidence = tls.verifySocket(socket);
          preAuthVerified = true;
          return transportEvidence;
        },
        tls
      }
    ),
    tls
  );
  if (!preAuthVerified) {
    try { await conn.destroy(); } catch {}
    throw new Error('DB_TLS_PIN_REJECTED: pre-authentication certificate pinning hook did not execute');
  }

  // Mandatory session read-only initialization immediately after identity checkout
  try {
    await conn.query(SESSION_READ_ONLY_SQL);
  } catch {
    try { await conn.destroy(); } catch {}
    throw new Error('DB_POLICY: readonly session initialization failed');
  }

  let active = true;
  let destroyed = false;
  const effectiveTransportEvidence = Object.freeze({
    ...(postEvidence || transportEvidence || {}),
    preAuthPinVerified: true,
    sessionReadOnlyInitialized: true
  });

  return Object.freeze({
    getTransportEvidence() {
      return effectiveTransportEvidence;
    },
    async executeTemplate(templateKey, params = []) {
      requireSafe(active && !destroyed, 'connection already closed');
      requireSafe(typeof templateKey === 'string' && Object.hasOwn(READONLY_AUDIT_SQL_TEMPLATES, templateKey),
        'unregistered readonly template key');
      const sql = READONLY_AUDIT_SQL_TEMPLATES[templateKey];
      if (params !== undefined) {
        requireSafe(Array.isArray(params), 'template parameters must be an array');
      }
      return conn.query(sql, params);
    },
    async end() {
      if (!active) return;
      active = false;
      await conn.end();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      active = false;
      conn.destroy();
    }
  });
}

function leaseConnection(conn, checkRuntime, pooled) {
  let active = true;
  let destroyed = false;
  const lease = {
    destroy() {
      if (destroyed || (pooled && !active)) return;
      destroyed = true;
      active = false;
      conn.destroy();
    }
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
  requireSafe(target.role !== 'readonly_audit', 'readonly_audit cannot use pooled runtime connections');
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
    const { conn } = await verifiedCheckout(target, () => raw.getConnection(), tls);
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
