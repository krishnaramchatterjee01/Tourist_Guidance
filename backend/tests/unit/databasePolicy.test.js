import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { randomUUID } from 'node:crypto';

// Intercept dependencies before importing any application module. No .env,
// mysql2, sockets, provider clients, servers or application workers.
const imports = [];
const allowed = new Set([
  'node:crypto', 'node:path', 'node:url', 'node:fs',
  '../../src/config/databasePolicy.js', '../../src/config/db.js', '../../src/config/env.js',
  '../../src/ctdms/dbSafety.js', '../helpers/isolatedTestEnv.js', '../helpers/isolatedDb.js',
  '../../src/cache/readCache.js', '../../src/config/schemaCapabilities.js',
  '../../database/migrations/migrate.js', './controlled/migrationPolicy.js',
  './databasePolicy.js', './publicDatabaseTls.js', './db.js', './env.js', './isolatedTestEnv.js'
]);
const guard = registerHooks({
  resolve(name, context, next) {
    if (name === 'node:net' && context.parentURL.endsWith('/publicDatabaseTls.js')) {
      return { shortCircuit: true, url: 'data:text/javascript,export function connect(){throw Error("Offline test")}' };
    }
    if (name === 'mysql2/promise' || name === 'dotenv') {
      imports.push(name);
      const source = name === 'dotenv'
        ? 'export default { config() {} }'
        : 'export const calls = []; export default { createPool(o) { calls.push(o); throw Error(o.password) }, createConnection(o) { calls.push(o); throw Error(o.password) } }';
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) };
    }
    if (!allowed.has(name)) throw Error('Unexpected dependency');
    return next(name, context);
  }
});
const { validateConnection, runtimeProfile, openVerifiedConnection, identitySql,
  createVerifiedPool, LIVE, DISPOSABLE } = await import('../../src/config/databasePolicy.js');
const db = await import('../../src/config/db.js');
const { env } = await import('../../src/config/env.js');
const { calls } = await import('mysql2/promise');
const safety = await import('../../src/ctdms/dbSafety.js');
const legacy = await import('../helpers/isolatedTestEnv.js');
const fixtures = await import('../helpers/isolatedDb.js');
const { inspectCommand } = await import('../../database/migrations/migrate.js');
guard.deregister();

const target = Object.freeze({
  environment: DISPOSABLE, role: 'public_api', user: 'stage04_reader', password: randomUUID(),
  host: '127.0.0.1', port: 13306, database: 'explore_india_stage04_disposable_test',
  serverUuid: randomUUID(), dataDirectory: 'C:/synthetic/ExploreIndia/ctdms-stage04-mysql/data'
});
const live = { ...target, environment: LIVE, user: 'explore_api_runtime', port: 3306,
  database: 'explore_india', dataDirectory: 'C:/synthetic/service/data', password: randomUUID() };
const limits = { connectionLimit: 2, maxIdle: 1, idleTimeout: 1000, queueLimit: 2, connectTimeout: 500 };

test('Live public role cannot open an unverified pool or direct connection without TLS trust', async t => {
  const key = 'DB_TLS_CA_BASE64';
  const prior = process.env[key];
  t.after(() => {
    if (prior === undefined) delete process.env[key];
    else process.env[key] = prior;
  });
  let attempts = 0;
  const factory = () => { attempts++; };
  for (const value of ['', 'malformed']) {
    process.env[key] = value;
    assert.throws(() => createVerifiedPool(live, factory, limits, () => {}), /certificates required/);
    await assert.rejects(openVerifiedConnection(live, factory), /certificates required/);
  }
  assert.equal(attempts, 0);
});
const row = {
  serverUuid: target.serverUuid, port: target.port, dataDirectory: target.dataDirectory.replaceAll('/', '\\') + '\\',
  account: target.user + '@127.0.0.1', login: target.user + '@localhost', db: target.database
};

function fake(overrides = {}) {
  const log = [];
  const conn = {
    async query(sql) {
      log.push(sql);
      if (sql === identitySql) return [[{ ...row, ...overrides }]];
      return [[]];
    },
    async execute(sql) { log.push(sql); },
    async beginTransaction() { log.push('begin'); },
    async rollback() { log.push('rollback'); },
    destroy() { log.push('destroy'); },
    release() { log.push('release'); },
    async end() { log.push('end'); }
  };
  return { conn, log };
}

const denied = patch => assert.throws(() => validateConnection({ ...target, ...patch }), /DB_POLICY/);
function settings(t, key) {
  return Object.fromEntries(['host', 'port', 'name', 'user', 'password', 'server_uuid', 'data_directory']
    .map((field, i) => [key + field.toUpperCase(), [t.host, String(t.port), t.database,
      t.user, t.password, t.serverUuid, t.dataDirectory][i]]));
}
const combined = { APP_ROLE: 'combined', DB_ENVIRONMENT: DISPOSABLE };
const publicEnv = { ...combined, ...settings(target, 'DISPOSABLE_DB_') };
const worker = { ...target, user: 'stage04_writer', role: 'cims_worker', password: randomUUID() };

test('T01 missing or root username never accepted', () => {
  for (const user of [undefined, '', 'root', 'ROOT', 'admin']) denied({ user });
  assert.throws(() => env.DB_USER, /unscoped/);
});
test('T02 missing or invalid password fails closed', () => {
  for (const password of [undefined, null, '', ' ', 12, 'a\0b']) denied({ password });
  assert.throws(() => env.DB_PASSWORD, /unscoped/);
});
test('T03 public cannot inherit worker identity', () => {
  denied({ user: worker.user });
  assert.throws(() => runtimeProfile('public_api', { ...combined, ...settings(worker, 'DISPOSABLE_CIMS_DB_') }), /DB_POLICY/);
  assert.throws(() => runtimeProfile('cims_worker', { ...publicEnv, APP_ROLE: 'public_api' }), /forbidden/);
});
test('T04 worker cannot use migration or combined public credentials', () => {
  assert.throws(() => runtimeProfile('cims_worker', {
    ...publicEnv, ...settings(worker, 'MIGRATION_DB_')
  }), /DB_POLICY/);
  denied({ role: 'cims_worker', user: 'stage04_migrator' });
});
test('T05 disposable cannot inherit live credentials and test cannot select live', () => {
  const source = { ...combined, ...settings(live, 'DB_') };
  assert.throws(() => runtimeProfile('public_api', source), /DB_POLICY/);
  assert.throws(() => runtimeProfile('public_api', { ...source, DB_ENVIRONMENT: LIVE, NODE_ENV: 'test' }), /forbidden/);
});
test('T06 explicit environment required', () => {
  for (const environment of [undefined, '', 'HISTORICAL_TEST_ENVIRONMENT', 'OFFLINE_INSPECTION']) denied({ environment });
});
test('T07 explicit connection and application roles required', () => {
  for (const role of [undefined, 'combined', 'root', 'consumer', 'cleanup', 'migration', 'membership', 'producer']) denied({ role });
  assert.throws(() => runtimeProfile('public_api', { ...publicEnv, APP_ROLE: undefined }), /APP_ROLE/);
});
test('T08 invalid or unexpected schema rejected', () => {
  for (const database of [undefined, '', 'a.b', 'db;--', live.database, 'explore_india_phase5_test']) denied({ database });
});
test('T09 invalid ports rejected without partial parsing', () => {
  for (const port of [0, -1, 65536, undefined, NaN, '13306x', ' 13306', 13306.1]) denied({ port });
});
test('T10 ambiguous connection options and inherited fields rejected', () => {
  for (const patch of [{ multipleStatements: true }, { flags: '' }, { uri: '' }, { stream: {} }, { options: {} }]) denied(patch);
  assert.throws(() => validateConnection(Object.create(target)), /DB_POLICY/);
  assert.throws(() => runtimeProfile('public_api', { ...publicEnv, DATABASE_URL: 'invalid' }), /ambiguous/);
});
test('T11 socket and named pipe overrides rejected', () => {
  denied({ socketPath: 'pipe' });
  denied({ namedPipe: true });
  assert.throws(() => runtimeProfile('public_api', { ...publicEnv, DISPOSABLE_DB_SOCKET_PATH: 'pipe' }), /ambiguous/);
});
test('T12 live endpoint and alternate destinations rejected', () => {
  denied({ port: 3306 });
  for (const host of [undefined, 'localhost', '::1', '0.0.0.0', '127.0.0.2']) denied({ host });
});
test('T13 validation precedes both factories', async () => {
  let opened = 0;
  const factory = () => { opened++; };
  const bad = { ...target, port: live.port };
  await assert.rejects(openVerifiedConnection(bad, factory), /DB_POLICY/);
  assert.throws(() => createVerifiedPool(bad, factory, limits, () => {}), /DB_POLICY/);
  assert.throws(() => createVerifiedPool(target, factory, { ...limits, socketPath: 'x' }, () => {}), /DB_POLICY/);
  assert.equal(opened, 0);
});
test('T14 importing configuration and helpers opens nothing', () => {
  assert.ok(imports.includes('dotenv') && imports.includes('mysql2/promise'));
  assert.equal(calls.length, 0);
  assert.equal(db.getPoolMetrics().activeConnections, 0);
});
test('T15 connection failure has no second attempt', async () => {
  let attempts = 0;
  await assert.rejects(openVerifiedConnection(target, () => { attempts++; throw Error('failure'); }), /DB_IDENTITY/);
  assert.equal(attempts, 1);
});
for (const [name, patch] of [
  ['T16 unexpected UUID', { serverUuid: randomUUID() }],
  ['T17 unexpected directory', { dataDirectory: live.dataDirectory }],
  ['T18 incorrect effective account', { account: 'root@localhost' }],
  ['T19 incorrect selected database', { db: live.database }],
  ['T20 wrong port closes failed connection', { port: 3306 }],
  ['T25 incorrect login', { login: worker.user + '@localhost' }]
]) {
  test(name, async () => {
    const { log, conn } = fake(patch);
    await assert.rejects(openVerifiedConnection(target, () => conn).then(c => c.query('app')), /DB_IDENTITY/);
    assert.deepEqual(log, [identitySql, 'destroy']);
  });
}
test('T21 app query waits for the identity response', async () => {
  const { log, conn } = fake();
  let resume;
  const block = new Promise(resolve => { resume = resolve; });
  const run = conn.query;
  conn.query = async sql => {
    const result = await run(sql);
    if (sql === identitySql) await block;
    return result;
  };
  const pending = openVerifiedConnection(target, () => conn).then(c => c.query('app'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(log, [identitySql]);
  resume();
  await pending;
  assert.deepEqual(log, [identitySql, 'app']);
});
test('T22 connection, identity and pool errors discard secrets', async () => {
  const fail = () => { throw Error(target.password); };
  const safe = err => /^DB_/.test(err.message) && !err.stack.includes(target.password) && !err.cause;
  await assert.rejects(openVerifiedConnection(target, fail), safe);
  const { conn, log } = fake();
  conn.query = fail;
  await assert.rejects(openVerifiedConnection(target, () => conn), safe);
  assert.deepEqual(log, ['destroy']);
  assert.throws(() => createVerifiedPool(target, fail, limits, () => {}), safe);
});
test('T23 explicit live and disposable profiles, single-statement driver', async () => {
  assert.equal(validateConnection(live).port, 3306);
  assert.equal(runtimeProfile('public_api', publicEnv).user, target.user);
  assert.equal(runtimeProfile('cims_worker', { ...publicEnv, ...settings(worker, 'DISPOSABLE_CIMS_DB_') }).user, worker.user);
  const { conn, log } = fake();
  let options;
  const c = await openVerifiedConnection(target, cfg => { options = cfg; return conn; });
  assert.equal(options.multipleStatements, false);
  assert.equal(options.flags, '-LOCAL_FILES');
  assert.equal(c.changeUser, undefined);
  await c.end();
  assert.deepEqual(log, [identitySql, 'end']);
});
test('T24 B01 cannot execute', () => {
  assert.throws(() => inspectCommand(['--execute', 'A', target.host, '13306', target.database]), /disabled/);
});
test('T26 historical and implicit provisioning entrypoints refuse access', async () => {
  for (const fn of [legacy.configureIsolatedCimsEnv, legacy.configureIsolatedPhase5Env, safety.createVerifiedLiveSnapshotDump]) {
    assert.throws(() => fn(), /DB_POLICY/);
  }
  for (const fn of [safety.createIsolatedPhase4Connection, safety.provisionPhase4IsolatedDatabase,
    fixtures.provisionIsolatedDatabase, fixtures.createIsolatedTestPool]) {
    await assert.rejects(fn(), /DB_POLICY/);
  }
  assert.equal(calls.length, 0);
});
test('T27 each pooled query, execute and transaction is gated, expired leases are unusable', async () => {
  const good = fake(), bad = fake({ db: null });
  let current = good, permitted = true;
  const pool = createVerifiedPool(target, () => ({ getConnection: () => current.conn }), limits, () => {
    if (!permitted) throw Error('role changed');
  });
  await pool.query('one');
  await pool.execute('two');
  const c = await pool.getConnection();
  await c.beginTransaction();
  await c.rollback();
  c.release();
  await assert.rejects(c.query('stale'), /released/);
  assert.deepEqual(good.log, [identitySql, 'one', 'release', identitySql, 'two', 'release',
    identitySql, 'begin', 'rollback', 'release']);
  current = bad;
  await assert.rejects(pool.query('no'), /DB_IDENTITY/);
  assert.deepEqual(bad.log, [identitySql, 'destroy']);
  permitted = false;
  await assert.rejects(pool.execute('no'), /role changed/);
  assert.equal(bad.log.length, 2);
  await assert.rejects(db.queryWithTimeout('no', [], { poolOverride: bad.conn }), /unverified/);
});
test('T28 expected pins required and paths cannot traverse', () => {
  for (const serverUuid of [undefined, 'invalid', '00000000-0000-0000-0000-000000000000']) denied({ serverUuid });
  for (const dataDirectory of [undefined, '.', 'C:/../ExploreIndia/ctdms-stage04-mysql/data', live.dataDirectory]) denied({ dataDirectory });
});
