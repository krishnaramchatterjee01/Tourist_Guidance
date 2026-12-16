// Offline only. No driver, environment, network, migrations, filesystem writes or runtime initialization.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, X509Certificate } from 'node:crypto';
import { TLSSocket, rootCertificates } from 'node:tls';
import { consumerRetention011, version011 } from '../../database/migrations/controlled/consumerRetention011.js';
import { exactId, consumerAuthority, membershipAuthority, validateReceipt } from '../../src/cache/consumerAuthority.js';

const read = path => readFileSync(new URL('../../database/' + path, import.meta.url), 'utf8');
const dependency = '010_ctdms_cache_invalidation_outbox.sql';
const original = read('migrations/' + dependency).split('CREATE TABLE IF NOT EXISTS ')[1].trim().slice(0, -1);
const db = 'explore_india_phase5_test';
const session = { db, server_version: '8.0.42', modes: 'STRICT_TRANS_TABLES', tz: '+00:00', ac: 1, fk: 1, uq: 1 };
const outbox = 'cache_invalidation_outbox';

function installerDouble() {
  const schemas = new Map([[outbox, 'CREATE TABLE ' + original.replace(/(VARCHAR\(\d+\)|DATETIME\(3\)) NULL/g, '$1 DEFAULT NULL')
    .replace('ENGINE=InnoDB', 'ENGINE=InnoDB AUTO_INCREMENT=53')]]);
  const fixture = {
    versions: [dependency], state: [], writes: [], schemas, session, locked: false,
    async query(sql) {
      if (sql.startsWith('SELECT DATABASE')) return [[this.session]];
      if (sql.startsWith('SELECT version')) return [this.versions.map(version => ({ version }))];
      if (sql.startsWith('SHOW CREATE TABLE')) return [[{ 'Create Table': schemas.get(sql.split(' ').at(-1)) }]];
      if (sql.includes('information_schema.tables')) return [[...schemas.keys()].map(name => ({ name }))];
      if (sql.includes('information_schema.triggers')) return [[]];
      if (sql.startsWith('SELECT target_database')) return [this.state];
      if (sql.startsWith('SELECT 1 FROM')) return [this.data ? [{}] : []];
      assert.match(sql, /^CREATE TABLE cache_invalidation_/);
      const name = sql.split(' ')[2];
      assert.equal(schemas.has(name), false);
      schemas.set(name, sql);
      this.written(name);
    },
    written(what) {
      this.writes.push(what);
      if (this.stop === this.writes.length) throw new Error('simulated interruption');
    },
    async execute(sql, args) {
      if (sql.includes('GET_LOCK')) {
        if (this.locked) return [[{ acquired: 0 }]];
        this.locked = true;
        return [[{ acquired: 1 }]];
      }
      if (sql.includes('RELEASE_LOCK')) {
        this.locked = false;
        return [[{ released: 1 }]];
      }
      assert.ok(this.locked);
      if (sql.startsWith('INSERT INTO cache_invalidation_retention_state')) {
        assert.deepEqual(args, [db]);
        this.state.push({ scoped: 1, pristine: 1 });
        this.written('disabled');
      } else {
        assert.match(sql, /^INSERT INTO schema_migrations/);
        assert.deepEqual(args, [version011]);
        this.versions.push(args[0]);
        this.written('recorded');
      }
    }
  };
  return fixture;
}

test('default inspection is passive, module is outside top-level automatic migrations', async () => {
  const conn = installerDouble();
  assert.equal((await consumerRetention011(conn)).phase, 'absent');
  assert.deepEqual(conn.writes, []);
  assert.match(read('migrations/migrate.js'), /readdirSync\(migrationsDir\)/);
  assert.throws(() => read('migrations/' + version011), { code: 'ENOENT' });
});

test('every DDL, initialization and version boundary recovers without replaying DDL', async () => {
  for (let stop = 1; stop <= 8; stop++) {
    const conn = installerDouble();
    conn.stop = stop;
    await assert.rejects(consumerRetention011(conn, 'install'), /interruption/);
    assert.equal(conn.locked, false);
    if (stop < 8) await assert.rejects(consumerRetention011(conn, 'install'), /resume/);
    assert.equal((await consumerRetention011(conn, 'resume')).phase, 'installed');
    await consumerRetention011(conn, 'install');
    assert.equal(conn.writes.length, 8);
    assert.deepEqual(conn.writes.slice(-2), ['disabled', 'recorded']);
    assert.equal(conn.state.length, 1);
  }
});

test('wrong target, unavailable lock, unsafe session, missing dependency and structural drift fail closed', async () => {
  for (const mutate of [
    c => { c.session = { ...session, db: 'wrong_schema' }; },
    c => { c.session = { ...session, fk: 0 }; },
    c => { c.session = { ...session, server_version: '8.0.21' }; },
    c => { c.locked = true; },
    c => { c.versions = []; },
    c => { c.versions.push(version011); },
    c => c.schemas.set('cache_invalidation_commits', 'unexpected'),
    ...['BIGINT UNSIGNED', 'UNIQUE KEY', 'InnoDB', 'payload_json JSON', "'published'"].map(token =>
      c => c.schemas.set(outbox, c.schemas.get(outbox).replace(token, 'wrong')))
  ]) {
    const conn = installerDouble();
    mutate(conn);
    await assert.rejects(consumerRetention011(conn, 'install'), /CTDMS_011/);
    assert.deepEqual(conn.writes, []);
  }
});

test('unrecorded data, unsafe bootstrap state and damaged constraints block resume', async () => {
  for (const mutate of [
    c => { c.data = true; },
    c => { c.state[0].pristine = 0; },
    c => { c.state[0].scoped = 0; },
    c => {
      const table = 'cache_invalidation_consumers';
      c.schemas.set(table, c.schemas.get(table).replace('owner_epoch > 0', 'owner_epoch >= 0'));
    }
  ]) {
    const conn = installerDouble();
    conn.stop = 7;
    await assert.rejects(consumerRetention011(conn, 'install'), /interruption/);
    mutate(conn);
    await assert.rejects(consumerRetention011(conn, 'resume'), /CTDMS_011/);
    assert.equal(conn.writes.length, 7);
    assert.equal(conn.locked, false);
  }
});

test('DDL, grants and rollback preserve the disabled boundary', () => {
  const body = f => read(f).replace(/^\s*--.*$/gm, '');
  const ddl = body('migrations/controlled/' + version011);
  assert.equal(ddl.match(/CREATE TABLE/g).length, 6);
  assert.match(ddl, /cleanup_enabled TINYINT UNSIGNED NOT NULL DEFAULT 0/);
  assert.match(ddl, /integrity_hold TINYINT UNSIGNED NOT NULL DEFAULT 1/);
  assert.match(ddl, /fk_ack_outbox FOREIGN KEY \(outbox_id\) REFERENCES cache_invalidation_outbox \(id\)/);
  assert.doesNotMatch(ddl, /CASCADE|DROP |ALTER |GRANT |TRUNCATE |DELETE /i);
  const rollback = body('rollbacks/phase-05/011_ctdms_consumer_retention_rollback.sql');
  assert.doesNotMatch(rollback, /DROP |DELETE |TRUNCATE |ALTER |schema_migrations/i);
  assert.match(rollback, /cleanup_enabled = 0, integrity_hold = 1/);
  const roles = body('security/phase05_consumer_authority.template.sql');
  assert.doesNotMatch(roles, /DELETE|GRANT ALL|cleanup_enabled|integrity_hold|explore_api_runtime|\.\*/i);
  const legacy = body('security/phase05_privilege_separation.template.sql').split(';').filter(s => s.includes('cache_invalidation_outbox'));
  assert.equal(legacy.length, 4);
  assert.ok(legacy.every(sql => !/DELETE/i.test(sql)));
  assert.match(legacy[0], /GRANT SELECT ON .*outbox TO 'explore_api_runtime'/);
});

const id = '18446744073709551615';
const hash = value => createHash('sha256').update(value).digest('hex');
const core = { contractVersion: '1.0.0', targetDatabase: db, planHash: 'example',
  stateId: 1, stateSlug: 'example', districtId: null, districtSlug: null,
  affectedPlaceIds: [], affectedPlaceSlugs: [], affectedAccommodationIds: [], affectedApiResources: ['states_list'],
  operationId: 'fixture-1', operationType: 'ctdms_apply' };
const digest = hash(JSON.stringify(core));
const event = { ...core, eventDigest: digest, eventId: 'ctdms-inv-' + digest.slice(0, 16) };
const row = { target_database: db, operation_type: core.operationType, operation_id: core.operationId,
  payload_json: event, delivery_status: 'published', event_id: event.eventId, event_digest: digest,
  contract_version: core.contractVersion, outbox_id: id };
const receipt = { digest, outboxId: id };

test('exact unsigned identities and event binding', () => {
  assert.equal(exactId(id), id);
  for (const bad of [0, 1, Number(id), '0', '-1', '1e5', '01', ' 1', '18446744073709551616']) {
    assert.throws(() => exactId(bad));
  }
  assert.equal(validateReceipt(row, db, receipt).toString('hex'), digest);
  for (const patch of [{ outbox_id: '2' }, { target_database: 'other' }, { event_id: 'wrong' },
    { operation_id: 'wrong' }, { delivery_status: 'failed_permanent' }, { event_digest: 'wrong' },
    { payload_json: { ...event, stateId: 2 } }]) {
    assert.throws(() => validateReceipt({ ...row, ...patch }, db, receipt));
  }
});

// Simulate a verified peer using a public certificate already bundled with Node. No TLS listener.
const certificate = rootCertificates.map(pem => new X509Certificate(pem))
  .find(cert => Date.parse(cert.validFrom) < Date.now() && Date.parse(cert.validTo) > Date.now());
const socket = Object.create(TLSSocket.prototype, {
  authorized: { value: true }, destroyed: { value: false }, getPeerCertificate: { value: () => certificate }
});
const member = { consumerId: 'cache-A', generation: '1' };
const capability = 'ab'.repeat(32);
const owner = { ...member, epoch: '9007199254740993', capability };

function brokerDouble() {
  return {
    queries: [], committed: false, aborted: false,
    async getConnection() { return this; },
    async beginTransaction() {}, async commit() { this.committed = true; },
    async rollback() { this.aborted = true; }, release() {}, destroy() {},
    async execute(sql, args) {
      this.queries.push(sql);
      assert.equal((sql.match(/\?/g) || []).length, args.length);
      if (sql.startsWith('SELECT DATABASE')) return [[session]];
      if (sql.startsWith('SELECT activated_at')) return [[{ members: '1', activated_at: 1, integrity_hold: 0, cleanup_enabled: 0, ...this.state }]];
      if (sql.startsWith('SELECT CAST(owner_epoch')) {
        assert.equal(args[3].toString('hex'), hash(certificate.raw));
        return [[{ epoch: owner.epoch, owner_token_hash: Buffer.from(hash(Buffer.from(capability, 'hex')), 'hex') }]];
      }
      if (sql.includes('FROM cache_invalidation_outbox')) return [[row]];
      if (sql.includes('FROM cache_invalidation_commits')) return [[{ ...row, event_digest: Buffer.from(digest, 'hex') }]];
      if (sql.includes('FROM cache_invalidation_purges')) return [this.purged ? [{}] : []];
      if (sql.includes('FROM cache_invalidation_consumer_acks')) return [this.prior || []];
      if (sql.startsWith('SELECT 1 FROM')) return [this.expired ? [] : [{}]];
      if (sql.startsWith('SELECT CAST(registration_generation')) return [[]];
      if (sql.startsWith('INSERT') || sql.startsWith('UPDATE')) return [{ affectedRows: this.denyChange ? 0 : 1 }];
      assert.fail('unrecognized statement');
    }
  };
}
const authority = pool => consumerAuthority({ pool, target: db, leaseSeconds: 30 });
const ack = { ...owner, action: 'ACK', receipt };

test('unverified peers, inactive state, wrong epoch, missing lease, wrong capability, purge and failed insert deny ACK', async () => {
  await assert.rejects(authority(null)({ authorized: true }, ack), /DENIED/);
  for (const [request, flags] of [
    [{ epoch: '1' }, {}], [{ capability: '00'.repeat(32) }, {}], [{}, { expired: true }],
    [{}, { state: { activated_at: null } }], [{}, { state: { integrity_hold: 1 } }],
    [{}, { purged: true }], [{}, { denyChange: true }], [{}, { prior: [{ event_digest: Buffer.alloc(32) }] }]
  ]) {
    const pool = Object.assign(brokerDouble(), flags);
    await assert.rejects(authority(pool)(socket, { ...ack, ...request }), /DENIED/);
    assert.ok(pool.aborted && !pool.committed);
  }
});

test('ACK transaction, idempotent duplicate, lease and ownership fencing', async () => {
  const pool = brokerDouble();
  assert.deepEqual(await authority(pool)(socket, ack), { duplicate: false, outboxId: id });
  assert.ok(pool.committed && pool.queries[1].endsWith('FOR SHARE') && pool.queries[2].endsWith('FOR UPDATE'));
  pool.prior = [{ event_digest: Buffer.from(digest, 'hex') }];
  assert.equal((await authority(pool)(socket, ack)).duplicate, true);
  assert.equal(pool.queries.filter(s => s.startsWith('INSERT')).length, 1);
  await authority(pool)(socket, { ...owner, action: 'HEARTBEAT' });
  const acquired = await authority(pool)(socket, { ...member, action: 'ACQUIRE' });
  assert.equal(acquired.epoch, '9007199254740994');
  assert.match(acquired.capability, /^[a-f0-9]{64}$/);
  assert.ok(pool.queries.at(-1).includes('lease_expires_at<=UTC_TIMESTAMP(3)'));
});

test('membership changes require separate authority, disabled cleanup, disposition and audit in one transaction', async () => {
  const pool = brokerDouble();
  const admin = membershipAuthority({ pool, target: db, administratorFingerprint: hash(certificate.raw) });
  const request = { ...member, action: 'REGISTER', principalFingerprint: 'cd'.repeat(32),
    approvalRef: 'ref-1', reason: 'isolated fixture' };
  await admin(socket, request);
  assert.ok(pool.queries[1].endsWith('FOR UPDATE'));
  assert.match(pool.queries.at(-1), /INSERT INTO cache_invalidation_membership_audit/);
  const rotate = { ...request, action: 'REKEY', approvalRef: 'ref-rotate',
    previousFingerprint: request.principalFingerprint, principalFingerprint: 'ef'.repeat(32) };
  await assert.rejects(admin(socket, { ...rotate, previousFingerprint: rotate.principalFingerprint }), /DENIED/);
  await admin(socket, rotate);
  assert.match(pool.queries.at(-3), /lifecycle='OFFLINE'.*owner_token_hash=NULL/);
  assert.match(pool.queries.at(-2), /protected_count=protected_count\+0/);
  assert.match(pool.queries.at(-1), /INSERT INTO cache_invalidation_membership_audit/);
  await assert.rejects(admin(socket, { ...request, action: 'RETIRE' }), /DENIED/);
  await admin(socket, { ...request, action: 'RETIRE', approvalRef: 'ref-2', releaseOutstandingHistory: true });
  assert.match(pool.queries.at(-1), /INSERT INTO cache_invalidation_membership_audit/);
  pool.state = { cleanup_enabled: 1 };
  await assert.rejects(admin(socket, request), /DENIED/);
});
