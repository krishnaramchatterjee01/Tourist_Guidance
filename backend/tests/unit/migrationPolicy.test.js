import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';

// Keep the entire runner import graph offline, even if a legacy import is reintroduced.
const root = path.resolve(import.meta.dirname, '../../database/migrations');
const imports = [];
const allowed = new Set([
  '../../database/migrations/migrate.js', './controlled/migrationPolicy.js',
  '../../database/migrations/controlled/migrationPolicy.js', 'node:path', 'node:fs', 'node:crypto'
]);
const guard = registerHooks({
  resolve(specifier, context, next) {
    imports.push(specifier);
    if (!allowed.has(specifier)) throw new Error('Unexpected migration dependency');
    return next(specifier, context);
  }
});
const { runMigrations, inspectCommand } = await import('../../database/migrations/migrate.js');
const { manifest, inspectSql, validateHistory } = await import('../../database/migrations/controlled/migrationPolicy.js');
test.after(() => guard.deregister());

const request = {
  mode: 'inspect', executionClass: 'A', history: [],
  target: { host: '127.0.0.1', port: 13306, database: 'explore_india_stage04_disposable_test' }
};
const cli = ['--inspect', 'A', '127.0.0.1', '13306', request.target.database];
const names = manifest.map(item => item.version);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const sqlFile = item => fs.readFileSync(path.join(root, item.path));
const fingerprints = () => manifest.map(item => hash(sqlFile(item)));
const before = fingerprints();
const added = name => ({
  ...fs, readdirSync: dir => [...fs.readdirSync(dir), name]
});
function offlineIO(overrides = {}) {
  const calls = [];
  const unexpected = label => () => { calls.push(label); throw new Error('Unexpected ' + label); };
  return {
    calls,
    io: {
      ...fs, createConnection: unexpected('connection'), createPool: unexpected('pool'),
      query: unexpected('SQL'), execute: unexpected('execution'), ...overrides
    }
  };
}
const ddl = "CREATE TABLE IF NOT EXISTS example (id INT, label VARCHAR(50) DEFAULT 'ok');";

test('T01 exact historical baseline is recognized separately from 010 and 011', () => {
  const plan = runMigrations(request);
  assert.deepEqual(plan.steps.map(s => s.version), [
    '001_initial_schema.sql', '002_centralized_image_system.sql', '003_ai_enhanced_cims.sql',
    '004_cims_phase5_ai_generation.sql', '005_purulia_pilot_enrichment.sql',
    '006_ctdms_cims_lookup_indexes.sql', '007_ctdms_district_listing_indexes.sql',
    '008_ctdms_redundant_index_cleanup.sql', '009_ctdms_admin_fk_integrity.sql'
  ]);
  assert.deepEqual(plan.steps.map(s => s.statementCount), [6, 6, 2, 1, 5, 1, 1, 1, 6]);
  assert.equal(plan.executionAuthorized, false);
  assert.ok(Object.isFrozen(manifest) && manifest.every(Object.isFrozen));
});

test('T02 reversed directory inventory cannot reorder the plan', () => {
  const io = { ...fs, readdirSync: dir => fs.readdirSync(dir).reverse() };
  const plan = runMigrations({ ...request, history: names.slice(0, 4) }, io);
  assert.deepEqual(plan.steps.map(s => s.order), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(plan.steps.filter(s => !s.suppliedAsInstalled).map(s => s.version), names.slice(4, 9));
  assert.deepEqual(plan.steps.map(s => s.requires), [null, ...names.slice(0, 8)]);
});

test('T03 Migration 010 is inventory-only and cannot run automatically', () => {
  assert.equal(manifest[9].executionClass, 'C');
  assert.throws(() => inspectCommand([]), /disabled/);
  assert.throws(() => inspectCommand(['--inspect', 'C', ...cli.slice(2)]), /class excluded/);
  assert.throws(() => runMigrations({ ...request, mode: 'execute', executionClass: 'C' }), /class excluded/);
});

test('T04 Migration 011 belongs exclusively to the dedicated installer', () => {
  assert.equal(manifest[10].path, 'controlled/011_ctdms_consumer_retention.sql');
  assert.throws(() => runMigrations({ ...request, executionClass: 'D' }), /class excluded/);
  assert.throws(() => runMigrations(request, added(names[10])), /misplaced/);
});

test('T05 unknown root and nested inputs are rejected', () => {
  assert.throws(() => runMigrations(request, added('012_future.sql')), /unrecognized/);
  const io = { ...fs, readdirSync: dir => dir === root ? fs.readdirSync(dir) : ['other.SQL'] };
  assert.throws(() => runMigrations(request, io), /unrecognized|invalid file/);
});

test('T06 missing required files are rejected', () => {
  for (const file of [names[0], names[8], names[9], names[10]]) {
    const io = { ...fs, readdirSync: dir => fs.readdirSync(dir).filter(n => n !== file) };
    assert.throws(() => runMigrations(request, io), /missing required/);
  }
});

test('T07 every pinned digest is checked before SQL interpretation', () => {
  for (let index = 0; index < manifest.length; index++) {
    let read = 0;
    const io = { ...fs, readFileSync(fd) {
      const bytes = fs.readFileSync(fd);
      if (read++ === index) bytes[0] ^= 1;
      return bytes;
    } };
    assert.throws(() => runMigrations(request, io), /digest mismatch/);
  }
});

test('T08 duplicate files and installed versions are rejected', () => {
  assert.throws(() => runMigrations(request, added('002_conflict.sql')), /duplicate migration/);
  assert.throws(() => validateHistory([names[0], names[0]]), /duplicate installed/);
});

test('T09 dependencies and installation order are mandatory', () => {
  for (const history of [[names[1]], [names[0], names[2]], [...names.slice(0, 9), names[10]]]) {
    assert.throws(() => runMigrations({ ...request, history }), /dependency/);
  }
});

test('T10 synthetic USE directives are never granted the legacy exception', () => {
  for (const prefix of ['USE explore_india;', 'uSe arbitrary;', 'USE /*x*/ explore_india;']) {
    assert.throws(() => inspectSql(prefix + ddl), /unsupported/);
    assert.throws(() => inspectSql(ddl + prefix), /unsupported/);
  }
});

test('T11 reject qualified references in DDL and foreign keys', () => {
  for (const name of ['other.example', '\x60other\x60 . \x60example\x60', 'other/**/.example']) {
    assert.throws(() => inspectSql(ddl.replace('example', name)), /qualified/);
    assert.throws(() => inspectSql('ALTER TABLE t ADD FOREIGN KEY (id) REFERENCES ' + name + '(id);'), /qualified/);
  }
});

test('T12 invalid, unauthorized, live and historical targets fail', () => {
  for (const database of ['', ' ', 'bad-name', 'a.b', 'a'.repeat(65), 'explore_india', 'explore_india_phase5_test',
    'explore_india_unapproved_test', 'db; SELECT 1', '\x60db\x60']) {
    assert.throws(() => runMigrations({ ...request, target: { ...request.target, database } }), /identifier|destination/);
  }
});

test('T13 require explicit unambiguous target, host and numeric port', () => {
  for (const target of [undefined, null, {}, { ...request.target, port: 3306 }, { ...request.target, port: '13306' },
    { ...request.target, host: 'localhost' }, { ...request.target, socketPath: 'override' }]) {
    assert.throws(() => runMigrations({ ...request, target }), /target|destination/);
  }
  assert.throws(() => inspectCommand([...cli, '--execute']), /disabled/);
});

test('T14 exclude evolution, controlled migrations, rollback and unknown classes', () => {
  for (const executionClass of ['B', 'C', 'D', 'E', 'a', '*', null, undefined]) {
    assert.throws(() => runMigrations({ ...request, executionClass }), /class excluded/);
  }
});

test('T15 reject traversal, aliases, links, junctions and swapped file identities', () => {
  for (const name of ['../001_initial_schema.sql', '..\\010.sql', '001_initial_schema.sql:alt',
    'C:\\other.sql', '001_initial_schema.SQL', '001_initial_schema.sql.']) {
    assert.throws(() => runMigrations(request, added(name)), /MIGRATION_POLICY/);
  }
  for (const nlink of [1n, 2n]) {
    const io = { ...fs, lstatSync(file, opts) {
      if (!file.endsWith('.sql')) return fs.lstatSync(file, opts);
      return { isSymbolicLink: () => nlink === 1n, isFile: () => true, nlink };
    } };
    assert.throws(() => runMigrations(request, io), /redirected/);
  }
  assert.throws(() => runMigrations(request, { ...fs, realpathSync: { native: () => 'elsewhere' } }), /redirected/);
  assert.throws(() => runMigrations(request, { ...fs, fstatSync: () => ({ isFile: () => true, nlink: 1n, ino: -1n }) }),
    /changed while opening/);
});

test('T16 only the reviewed first USE directive changes the effective digest', () => {
  const plan = inspectCommand(cli);
  for (const [index, step] of plan.steps.entries()) {
    const text = sqlFile(manifest[index]).toString('utf8');
    const line = [0, 7, 7, 8][index] || 0;
    assert.equal(step.originalSha256, hash(text));
    const lines = text.split('\n');
    if (line) {
      assert.equal(lines[line - 1].trim(), 'USE explore_india;');
      lines[line - 1] = lines[line - 1].slice('USE explore_india;'.length);
    }
    assert.equal(step.removedHistoricalUse, Boolean(line));
    assert.equal(step.effectiveSha256, hash(lines.join('\n')));
  }
});

test('T17 quoted semicolons, doubled quotes, backticks and inert comments remain intact', () => {
  const sql = "-- USE other; \r\n/* a.b; */ CREATE TABLE IF NOT EXISTS \x60example\x60 " +
    "(label VARCHAR(80) DEFAULT 'it''s; USE here; /*x*/ -- a.b'); # ;\n" + ddl;
  assert.deepEqual(inspectSql(sql), { statementCount: 2, sha256: hash(sql) });
});

test('T18 reject executable comments, client commands, mode-sensitive and incomplete SQL', () => {
  for (const sql of ['/*!50000 USE other */' + ddl, '/*M! USE other */' + ddl, '/*+ hint */' + ddl,
    '/* nested /* q */ */' + ddl, 'DELIMITER $$\n' + ddl, 'SOURCE other.sql;', '/*x', '--no-space\n' + ddl,
    ddl.replace("'ok'", "'a\\'b'"), ddl.replace("'ok'", '"a"'), ddl.replace("'ok'", "'a"),
    ddl.replace('example', '\x60x'), ddl.slice(0, -1), ddl + ';', ddl + '\0', 'SET sql_mode=1;']) {
    assert.throws(() => inspectSql(sql), /MIGRATION_POLICY/);
  }
});

test('T19 rejected plans cannot reach connection or SQL doubles', () => {
  const { io, calls } = offlineIO();
  for (const input of [null, {}, { ...request, target: null }, { ...request, history: ['010.sql'] },
    { ...request, mode: 'execute' }, { ...request, authorized: true }, { ...request, files: [names[9]] }]) {
    assert.throws(() => runMigrations(input, io), /MIGRATION_POLICY/);
  }
  assert.deepEqual(calls, []);
});

test('T20 inspection is offline and exposes only metadata', () => {
  const { io, calls } = offlineIO();
  const plan = runMigrations(request, io);
  assert.equal(plan.steps.length, 9);
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.steps));
  assert.doesNotMatch(JSON.stringify(plan), /CREATE TABLE|ALTER TABLE|USE explore_india/);
  assert.deepEqual(calls, []);
});

test('T21 fresh runner imports perform no inspection, database loading or CLI work', async t => {
  const read = t.mock.method(fs, 'readdirSync', () => assert.fail('unexpected discovery on import'));
  const log = t.mock.method(console, 'log', () => assert.fail('unexpected output'));
  const error = t.mock.method(console, 'error', () => assert.fail('unexpected output'));
  const fresh = '../../database/migrations/migrate.js?import-probe';
  allowed.add(fresh);
  await import(fresh);
  assert.equal(read.mock.callCount() + log.mock.callCount() + error.mock.callCount(), 0);
  assert.ok(imports.every(name => allowed.has(name)));
});

test('T22 unexpected inspection failure propagates without legacy fallback', () => {
  const { io, calls } = offlineIO({ readFileSync() { throw new Error('simulated read failure'); } });
  assert.throws(() => runMigrations(request, io), /simulated read failure/);
  assert.deepEqual(calls, []);
});

test('T23 database creation, deletion and implicit setup are forbidden', () => {
  for (const sql of ['CREATE DATABASE db;', 'DROP DATABASE db;', 'CREATE SCHEMA db;', 'DROP SCHEMA db;']) {
    assert.throws(() => inspectSql(sql), /unsupported/);
  }
  assert.throws(() => inspectCommand(['--execute', ...cli.slice(1)]), /disabled/);
  assert.throws(() => runMigrations({ ...request, mode: 'execute' }), /execution disabled/);
});

test('T24 all eleven raw migration fingerprints remain pinned and unchanged', () => {
  assert.deepEqual(fingerprints(), before);
  assert.ok(['gitSha256', 'checkoutSha256'].some(key => manifest.every((row, index) => row[key] === before[index])));
});

test('T25 history preserves controlled identities and rejects unknown or conflicting metadata', () => {
  assert.equal(validateHistory(names), 11);
  assert.equal(validateHistory(names.slice(0, 10)), 10);
  for (const history of [['001_other.sql'], [{ version: names[0] }], [...names, '012_other.sql'], '001']) {
    assert.throws(() => validateHistory(history), /unknown|expected ordered/);
  }
});

test('T26 exact Git and Windows inputs are accepted, mixed or rewritten bytes fail', () => {
  const withProfile = convert => {
    let index = 0;
    return { ...fs, readFileSync(fd) {
      const text = fs.readFileSync(fd, 'utf8').replaceAll('\r\n', '\n');
      return Buffer.from(convert(text, index++));
    } };
  };
  const windows = sql => sql.replaceAll('\n', '\r\n');
  assert.equal(runMigrations(request, withProfile(sql => sql)).steps.length, 9);
  assert.equal(runMigrations(request, withProfile((sql, i) => i < 5 ? windows(sql) : sql)).steps.length, 9);
  assert.throws(() => runMigrations(request, withProfile((sql, i) => i === 0 ? windows(sql) : sql)), /digest mismatch/);
});
