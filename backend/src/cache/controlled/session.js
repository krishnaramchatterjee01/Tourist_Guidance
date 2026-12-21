// Private composition boundary. Only a trusted controller supplies a fresh,
// pre-authentication pinned physical adapter. Never resolve runtime credentials.
import { stage04History } from '../../../database/stage04/urlEvolution.js';
import { isDeepStrictEqual } from 'node:util';

export const target = 'explore_india_b1012_test';
const uuid = '04772715-fa51-11f1-966c-14d424ec1aaa';
const accounts = new Set(['apply','rollback','images','membership','receipts','verify',
  'monitor','freeze','activate','enable','delivery','cleanup']);
const used = new WeakSet();
const writers = new WeakMap();
const nested = new WeakMap();
export function controlledOperation(session, schema, role) {
  const controlled = nested.has(session);
  if (controlled || schema.toLowerCase() === target) {
    check(schema === target && nested.get(session) === role, 'OWNERSHIP');
  }
  return controlled;
}
export function check(ok, cause = 'INVALID') {
  if (!ok) throw new Error('S4_' + cause);
}

const identity = 'SELECT DATABASE() db, @@server_uuid uuid, @@port port, @@server_id sid, @@datadir dir, ' +
  'CURRENT_USER() account, USER() login, CURRENT_ROLE() roles, VERSION() version, ' +
  'CAST(CONNECTION_ID() AS CHAR) cid, @@session.time_zone zone, @@session.autocommit ac, ' +
  '@@session.foreign_key_checks fk, @@session.unique_checks uq, @@session.sql_mode modes, ' +
  '@@session.transaction_isolation isolation, @@session.innodb_lock_wait_timeout waitSeconds, ' +
  '@@global.local_infile localFiles, @@global.require_secure_transport secureTransport';

function status(packet, inTransaction) {
  check(packet.warningStatus === 0 && Number.isInteger(packet.serverStatus) &&
    Boolean(packet.serverStatus & 1) === inTransaction, 'SESSION_STATE');
}

// mysql2 can return integer system variables as decimal strings.
const exact = (value, number) => value === number || value === String(number);

// mysql2's binary DATETIME decoder omits the fractional part when the
// protocol carries no microseconds. Canonicalize only known DATETIME(3)
// results at the driver boundary, never supplied approval or payload text.
const times = new Set(['stamp','activated_at','created_at','published_at','expires_at','purged_at',
  'last_heartbeat_at','lease_expires_at','retired_at','registered_at','recorded_at','acknowledged_at']);
function canonicalTimes(rows) {
  if (!rows.length) return;
  const fields=Object.keys(rows[0]).filter(key=>times.has(key));
  if (!fields.length) return;
  for (const r of rows) for (const key of fields) {
    if (typeof r[key]==='string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(r[key])) r[key]+='.000';
  }
}

// A trusted connector implements the same pre-credential CA, IP SAN and leaf
// verification as the B09 recovery adapter. Recheck its transport on every call.
export function dedicated({ open, directory, leaf, ca, role }) {
  check(accounts.has(role) && typeof open === 'function' &&
    typeof directory === 'string' && /^[A-Za-z]:\/(?:[\w .-]+\/)+ExploreIndia\/ctdms-stage04-recovery-mysql\/data\/$/.test(directory) &&
    !directory.split('/').some(p => /[. ]$/.test(p)) &&
    [leaf, ca].every(x => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)) && leaf !== ca, 'POLICY');
  const account = 's412_' + role + '@127.0.0.1';
  // The verified C server resolves the loopback login host in USER().
  // CURRENT_USER() must still select the exact IP-scoped grant.
  const login = 's412_' + role + '@localhost';
  const pins = Object.freeze({ host:'127.0.0.1', port:13307, uuid, directory, leaf, ca, account, target });
  return Object.freeze({ role, async getConnection() {
    const raw = await open(pins);
    check(raw && !used.has(raw) && !raw.getConnection && !raw.release, 'DEDICATED');
    used.add(raw);
    let alive = true, inTx = false, cid, staging = false, busy = false;
    function close() {
      if (alive) {
        alive = false;
        raw.destroy();
      }
    }
    async function verify(initial = false) {
      check(alive, 'CLOSED');
      const t = raw.transport();
      check(t.host === pins.host && t.port === pins.port && t.authorized === true && t.ipVerified === true &&
        t.ca === ca && t.leaf === leaf && ['TLSv1.2','TLSv1.3'].includes(t.protocol) &&
        t.exactIntegers === true && t.localFiles === false && t.multipleStatements === false, 'TRANSPORT');
      const [rows] = await raw.query(identity);
      const r = rows[0];
      check(rows.length === 1 && r.db === target && r.uuid === uuid && exact(r.port,13307) && exact(r.sid,13307) &&
        r.dir.replaceAll('\\','/') === directory && r.version === '8.0.46' && r.account === account &&
        r.login === login && r.roles === 'NONE' && /^[1-9]\d*$/.test(r.cid) && typeof r.cid === 'string' &&
        (!cid || cid === r.cid) && t.connectionId === r.cid && r.zone === '+00:00' &&
        r.isolation === 'REPEATABLE-READ' && [r.ac,r.fk,r.uq,r.secureTransport].every(n => exact(n,1)) && exact(r.localFiles,0) &&
        (typeof r.waitSeconds === 'string' || Number.isInteger(r.waitSeconds)) &&
        /^[1-9]\d{0,9}$/.test(r.waitSeconds) && (initial || r.waitSeconds <= 10) &&
        /(^|,)STRICT_(ALL|TRANS)_TABLES(,|$)/.test(r.modes) &&
        !/ANSI_QUOTES|NO_BACKSLASH_ESCAPES/.test(r.modes), 'IDENTITY');
      cid = r.cid;
      status((await raw.query('DO 0'))[0], inTx);
      if (initial && r.waitSeconds > 10) {
        status((await raw.query('SET SESSION innodb_lock_wait_timeout=5'))[0], false);
        await verify();
      }
    }
    async function exclusive(fn) {
      check(alive && !busy, 'OWNERSHIP');
      busy = true;
      try {
        await verify();
        return await fn();
      } finally { busy = false; }
    }
    async function boundary(sql, expected, next) {
      check(!staging && inTx === expected, 'OWNERSHIP');
      await exclusive(async () => {
        const [packet] = await raw.query(sql);
        status(packet, next);
        inTx = next;
      });
    }
    async function run(sql, args = []) {
      check(inTx && /^(SELECT|UPDATE|INSERT INTO|DELETE FROM)\s/i.test(sql.trim()) &&
        !/;|\/\*|--|#/.test(sql) && Array.isArray(args), 'STATEMENT');
      return exclusive(async () => {
        const result = await raw.execute(sql, args);
        if (!Array.isArray(result[0])) status(result[0], true);
        else if (sql.includes('cache_invalidation_') || sql==='SELECT UTC_TIMESTAMP(3) stamp') canonicalTimes(result[0]);
        return result;
      });
    }
    try {
      await verify(true);
      const [history] = await raw.query('SELECT version FROM schema_migrations ORDER BY id');
      check(isDeepStrictEqual(history.map(r => r.version), stage04History), 'HISTORY');
      const lease = Object.freeze({
        cid, execute: run, query: run, release: close, destroy: close,
        beginTransaction: () => boundary(['verify','monitor','delivery'].includes(role) ?
          'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY' : 'START TRANSACTION', false, true),
        commit: () => boundary('COMMIT', true, false),
        rollback: () => boundary('ROLLBACK', true, false)
      });
      if (['apply','rollback','images'].includes(role)) {
        writers.set(lease, async work => {
          check(alive && inTx && !busy && !staging, 'OWNERSHIP');
          staging = true;
          const view = Object.freeze({ query(sql, args) {
            check(nested.has(view), 'CLOSED');
            return run(sql, args);
          } });
          nested.set(view,role);
          try {
            const value = await work(view);
            check(!busy, 'UNFINISHED_STATEMENT');
            return value;
          } finally {
            nested.delete(view);
            staging = false;
          }
        });
      }
      return lease;
    } catch (error) {
      close();
      throw error;
    }
  }});
}

// Internal adapters receive only statement execution. No transaction or release
// methods, and no outstanding query is legal after returning to the owner.
export async function stage(conn, work) {
  check(writers.has(conn), 'OWNERSHIP');
  return writers.get(conn)(work);
}
