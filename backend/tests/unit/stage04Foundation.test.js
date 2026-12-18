// Offline only. No driver, environment, network, migrations, filesystem writes or runtime initialization.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, X509Certificate } from 'node:crypto';
import { TLSSocket, rootCertificates } from 'node:tls';
import { canonicalLine, consumerRetention011, version011 } from '../../database/migrations/controlled/consumerRetention011.js';
import { stage04History } from '../../database/stage04/urlEvolution.js';
import { exactId, consumerAuthority, membershipAuthority, validateReceipt } from '../../src/cache/consumerAuthority.js';

const read = path => readFileSync(new URL('../../database/' + path, import.meta.url), 'utf8');
const dependency = '010_ctdms_cache_invalidation_outbox.sql';
const original = read('migrations/' + dependency).split('CREATE TABLE IF NOT EXISTS ')[1].trim().slice(0, -1);
const db = 'explore_india_phase5_test';
const session = { db, server_version: '8.0.42', modes: 'STRICT_TRANS_TABLES', tz: '+00:00', ac: 1, fk: 1, uq: 1 };
const outbox = 'cache_invalidation_outbox';

test('B08 preserves each quoted literal as one exact token including empty and escaped values',()=>{
  assert.deepEqual(canonicalLine("ENUM('A','B''s','','''')"),['enum','(',"'A'",',',"'B''s'",',',"''",',',"''''",')']);
  assert.notDeepEqual(canonicalLine("'A''B'"),canonicalLine("'A' 'B'"));
  assert.notDeepEqual(canonicalLine("'Foo''Bar'"),canonicalLine("'foo''bar'"));
  assert.deepEqual(canonicalLine("DEFAULT 'OCTET_LENGTH(int(5))''_utf8mb4'"),['default',"'OCTET_LENGTH(int(5))''_utf8mb4'"]);
  assert.notDeepEqual(canonicalLine("DEFAULT 'int(5)'"),canonicalLine("DEFAULT 'int'"));
});

test('B08 preserves only reviewed MySQL literal representations and token boundaries',()=>{
  for(const prefix of ['_utf8mb4','_utf8mb3']) {
    assert.deepEqual(canonicalLine("CHECK ((name = "+prefix+"'a)''b'))"),canonicalLine("CHECK (name = 'a)''b')"));
  }
  assert.deepEqual(canonicalLine("\x60n\x60 int(11) unsigned NOT NULL DEFAULT '0',"),
    canonicalLine("n INT UNSIGNED NOT NULL DEFAULT 0"));
  assert.notDeepEqual(canonicalLine("n varchar(3) DEFAULT '0'"),canonicalLine("n varchar(3) DEFAULT 0"));
  assert.notDeepEqual(canonicalLine("n INT UNSIGNED NOT NULL DEFAULT '0''1'"),canonicalLine("n INT UNSIGNED NOT NULL DEFAULT 0"));
  for(const line of ["'","'a''","DEFAULT 'a","'x'bad","_latin1'x'",'"str"',"'a\\'b'","\x01","\x60bad"]) {
    assert.throws(()=>canonicalLine(line),/CTDMS_011/);
  }
});

test('unsupported SQL modes and malformed or changed literals cannot authorize installation',async()=>{
  for(const mode of ['NO_BACKSLASH_ESCAPES','ANSI_QUOTES']) {
    const conn=installerDouble();
    conn.session={...session,modes:session.modes+','+mode};
    await assert.rejects(consumerRetention011(conn,'install'),/Unsupported schema/);
    assert.deepEqual(conn.writes,[]);
  }
  for(const changed of ["'pend''ing'","'pending","'pending' 'other'","'pending''","'pending''_utf8mb4'"]) {
    const conn=installerDouble();
    conn.schemas.set(outbox,conn.schemas.get(outbox).replace("'pending'",changed));
    await assert.rejects(consumerRetention011(conn,'install'),/CTDMS_011/);
    assert.deepEqual(conn.writes,[]);
    assert.equal(conn.locked,false);
  }
});

function installerDouble() {
  const schemas = new Map([[outbox, 'CREATE TABLE ' + original.replace(/(VARCHAR\(\d+\)|DATETIME\(3\)) NULL/g, '$1 DEFAULT NULL')
    .replace('ENGINE=InnoDB', 'ENGINE=InnoDB AUTO_INCREMENT=53')]]);
  const fixture = {
    versions: stage04History.slice(0,11), state: [], writes: [], schemas, session, locked: false,
    async query(sql) {
      if (sql.startsWith('SELECT DATABASE')) return [[this.session]];
      if (sql.startsWith('SELECT version')) {
        assert.equal(sql,'SELECT version FROM schema_migrations ORDER BY id');
        return [this.versions.map(version => ({ version }))];
      }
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

// B07 MySQL 8.0.46 SHOW CREATE, including the advanced counter after rollback.
const native010 = [
  'CREATE TABLE ~cache_invalidation_outbox~ (',
  '  ~id~ bigint unsigned NOT NULL AUTO_INCREMENT,',
  '  ~event_id~ varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,',
  '  ~operation_id~ varchar(96) COLLATE utf8mb4_unicode_ci NOT NULL,',
  "  ~operation_type~ enum('ctdms_apply','ctdms_rollback','cims_mutation') COLLATE utf8mb4_unicode_ci NOT NULL,",
  '  ~target_database~ varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,',
  '  ~event_digest~ char(64) COLLATE utf8mb4_unicode_ci NOT NULL,',
  "  ~contract_version~ varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '1.0.0',",
  '  ~state_slug~ varchar(150) COLLATE utf8mb4_unicode_ci DEFAULT NULL,',
  '  ~district_slug~ varchar(150) COLLATE utf8mb4_unicode_ci DEFAULT NULL,',
  '  ~payload_json~ json NOT NULL,',
  "  ~delivery_status~ enum('pending','published','acknowledged','failed_permanent','foreign_ignored') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',",
  "  ~attempt_count~ int unsigned NOT NULL DEFAULT '0',",
  '  ~next_retry_at~ datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),',
  '  ~last_error~ varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,',
  '  ~published_at~ datetime(3) DEFAULT NULL,',
  '  ~acknowledged_at~ datetime(3) DEFAULT NULL,',
  '  ~expires_at~ datetime(3) DEFAULT NULL,',
  '  ~created_at~ datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),',
  '  ~updated_at~ datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),',
  '  PRIMARY KEY (~id~),',
  '  UNIQUE KEY ~uk_outbox_event_id~ (~event_id~),',
  '  UNIQUE KEY ~uk_outbox_operation_id~ (~operation_id~),',
  '  KEY ~idx_outbox_poll~ (~delivery_status~,~next_retry_at~,~id~),',
  '  KEY ~idx_outbox_db_created~ (~target_database~,~created_at~),',
  '  KEY ~idx_outbox_expires~ (~delivery_status~,~expires_at~)',
  ') ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
].join('\n').replaceAll('~','\x60');

test('B08 native rendering accepted, each structural drift independently rejected', async () => {
  const conn=installerDouble();
  conn.schemas.set(outbox,native010);
  assert.equal((await consumerRetention011(conn)).phase,'absent');
  for (const [match,change] of [
    [/^.*payload_json.*\n/m,''],['bigint','int'],[' unsigned',''],[' NOT NULL',''],
    ["DEFAULT '0'","DEFAULT '1'"],['datetime(3)','datetime(6)'],[' AUTO_INCREMENT,',','],
    [/^.*PRIMARY KEY.*\n/m,''],['UNIQUE KEY','KEY'],[/^.*idx_outbox_poll.*\n/m,''],
    ['\x60next_retry_at\x60,\x60id\x60','\x60id\x60,\x60next_retry_at\x60'],
    ['InnoDB','MyISAM'],['utf8mb4_unicode_ci','utf8mb4_bin'],["'pending'","'PENDING'"]
  ]) {
    const altered=native010.replace(match,change);
    assert.notEqual(altered,native010);
    conn.schemas.set(outbox,altered);
    await assert.rejects(consumerRetention011(conn,'install'),/Structure mismatch/);
  }
  assert.deepEqual(conn.writes,[]);
});

test('B08 rejects changed FK relationship, partial order and unauthorized history',async()=>{
  const c=installerDouble();
  c.stop=6;
  await assert.rejects(consumerRetention011(c,'install'),/interruption/);
  const acks='cache_invalidation_consumer_acks';
  c.schemas.set(acks,c.schemas.get(acks).replace('outbox (id)','outbox (event_id)'));
  await assert.rejects(consumerRetention011(c,'resume'),/Structure mismatch/);
  c.schemas.delete(acks);
  await assert.rejects(consumerRetention011(c,'resume'),/Non-prefix/);
  for(const change of [v=>v.reverse(),v=>v.splice(9,1),v=>v.splice(0,1,'001_forged.sql'),
    v=>v.push(dependency),v=>v.push(version011,version011)]) {
    const d=installerDouble();
    change(d.versions);
    await assert.rejects(consumerRetention011(d,'install'),/history/);
    assert.deepEqual(d.writes,[]);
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
  contract_version: core.contractVersion, outbox_id: id, state_slug:core.stateSlug, district_slug:null };
const receipt = { digest, outboxId: id, eventId:event.eventId };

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
        const stored = createHash('sha256').update(JSON.stringify(['s4-owner',db,member.consumerId,member.generation,owner.epoch]))
          .update(Buffer.from(capability,'hex')).digest();
        return [[{ epoch: owner.epoch, owner_token_hash:stored }]];
      }
      if (sql.includes('FROM cache_invalidation_outbox')) return [[row]];
      if (sql.includes('FROM cache_invalidation_commits')) return [[{ ...row, evidence_source:'COMMIT', event_digest: Buffer.from(digest, 'hex') }]];
      if (sql.includes('FROM cache_invalidation_purges')) return [this.purged ? [{}] : []];
      if (sql.includes('FROM cache_invalidation_consumer_acks')) return [this.prior || []];
      if (sql.startsWith('SELECT 1 FROM')) return [this.expired ? [] : [{}]];
      if (sql.startsWith('SELECT CAST(registration_generation')) return [[]];
      if (sql.startsWith('INSERT') || sql.startsWith('UPDATE')) return [{ affectedRows: this.denyChange ? 0 : 1,warningStatus:0 }];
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
