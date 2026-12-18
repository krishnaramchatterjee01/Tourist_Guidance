// Dedicated Stage 04 sessions. Never import the runtime pool or its environment loader.
import { createHash, X509Certificate } from 'node:crypto';
import { readFileSync, lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { connect, checkServerIdentity, rootCertificates } from 'node:tls';
import mysql from 'mysql2';
import { identitySql } from '../../src/config/databasePolicy.js';

export const schema = 'explore_india_phase5_test';
export const uuid = '6a602ea1-fa18-11f1-8cb5-14d424ec1aaa';
const host = '127.0.0.1';
const port = 13306;
const accounts = Object.freeze({
  admin: 'root', migration: 'stage04_migrator', verification: 'stage04_verify',
  reader: 'stage04_reader', writer: 'stage04_writer',
  membership: 'stage04_membership', receipts: 'stage04_receipts', fixture: 'stage04_fixture'
});
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export function requireStage(ok, why) {
  if (!ok) throw new Error('STAGE04: ' + why);
}

function directory(path) {
  return path.replaceAll('\\', '/').replace(/\/$/, '').toLowerCase();
}

export function operationalRoot() {
  requireStage(process.platform === 'win32' && process.env.LOCALAPPDATA, 'Windows profile required');
  const root = join(process.env.LOCALAPPDATA, 'ExploreIndia', 'ctdms-stage04-mysql');
  const data = join(root, 'data');
  requireStage(hash(directory(data)) === 'd2d95c3274e015ee3d37db8fff87b84806caa94e779bc1182821677a6f49ec7f' &&
    directory(realpathSync.native(data)) === directory(data), 'wrong physical path');
  return root;
}

function verifiedFile(path, digest) {
  const stat = lstatSync(path);
  requireStage(stat.isFile() && stat.nlink === 1 && realpathSync.native(path) === path, 'unsafe input');
  const raw = readFileSync(path);
  requireStage(hash(raw) === digest, 'local pin mismatch');
  return raw;
}

export function verifyProfile(role, database, password) {
  requireStage(Object.hasOwn(accounts, role) && typeof role === 'string' &&
    typeof password === 'string' && password.trim() && !password.includes('\0'), 'explicit credentials required');
  requireStage(database === schema, 'unapproved database');
  return accounts[role];
}

// mysql2 3.24 upgrades a connected socket without an explicit IP hostname. Supply
// the reference IP to Node's standard verifier and check the leaf before login.
// The raw connection stays private and sessions are never pooled or resumed.
class PinnedConnection extends mysql.Connection {
  startTLS(ready) {
    const socket = this.stream;
    const ssl = this.config.ssl;
    socket.removeAllListeners('data');
    let established = false;
    const channel = connect({
      socket, host, ca: ssl.ca, rejectUnauthorized: true, minVersion: 'TLSv1.2',
      checkServerIdentity: (name, peer) => {
        const error = checkServerIdentity(this.testEndpoint ?? name, peer);
        if (error) return error;
        if (name !== host || !peer.raw?.equals(this.approvedLeaf)) return new Error('peer mismatch');
      }
    }, () => {
      established = true;
      ready();
    });
    channel.on('error', error => {
      if (established) this._handleNetworkError(error);
      else {
        this.tlsFailure = error.code;
        ready(error);
      }
    });
    channel.on('data', data => this.packetParser.execute(data));
    this.stream = channel;
  }
}

function peerOk(raw) {
  const s = raw.stream;
  return s.encrypted && s.authorized && !s.destroyed && !s.isSessionReused() &&
    s.remoteAddress === host && s.remotePort === port &&
    s.getPeerCertificate().raw?.equals(raw.approvedLeaf) && !checkServerIdentity(host, s.getPeerCertificate());
}

const identity = identitySql + ', CONNECTION_ID() AS connectionId, VERSION() AS version, ' +
  '@@require_secure_transport AS secure, @@session.foreign_key_checks AS fk, ' +
  '@@session.unique_checks AS uq, @@session.sql_mode AS modes, @@session.time_zone AS tz, ' +
  '@@session.autocommit AS ac, CURRENT_ROLE() AS roles';

async function establish(role, password, database, record, negative) {
  const user = verifyProfile(role, database, password);
  const root = operationalRoot();
  const ca = verifiedFile(join(root, 'data', 'ca.pem'),
    'bc9f9a3a36c8373389575243436f5a7e3dd6ec0c1c71e38c9458e9fa2493d278');
  const leaf = new X509Certificate(verifiedFile(join(root, 'data', 'server-cert.pem'),
    '68dbdf02a94235eda625c2331895f1bc1ee09315e1f3b5dead43ce38e921cae3'));
  requireStage(leaf.checkIP(host) === host && !checkServerIdentity(host, leaf.toLegacyObject()) &&
    leaf.verify(new X509Certificate(ca).publicKey), 'invalid endpoint');
  const config = new mysql.ConnectionConfig({
    host, port, database, user, password, timezone: 'Z', dateStrings: true,
    charset: 'UTF8MB4_UNICODE_CI', supportBigNumbers: true, bigNumberStrings: true,
    connectTimeout: 5000, multipleStatements: false, flags: '-LOCAL_FILES', trace: false,
    ssl: { ca: negative === 'ca' ? rootCertificates[0] : ca, rejectUnauthorized: true, verifyIdentity: true }
  });
  record('connect', { role, database, negative });
  const raw = new PinnedConnection({ config });
  raw.approvedLeaf = leaf.raw;
  if (negative === 'endpoint') raw.testEndpoint = '127.0.0.2';
  let lost = false;
  raw.on('error', () => { lost = true; });
  const db = raw.promise();
  let active = true;
  let id;
  async function request(method, sql, values, kind) {
    requireStage(active && !lost && peerOk(raw), 'connection lost or TLS changed');
    const info = { role, id, kind, digest: hash(sql) };
    record('request', info);
    try {
      const result = await db[method](sql, values);
      record('success', { ...info, affected: result[0]?.affectedRows, warnings: result[0]?.warningStatus });
      return result;
    } catch (error) {
      const errno = Number(error.errno) || 0;
      record('failure', { ...info, errno });
      throw Object.assign(new Error('STAGE04: SQL request failed ' + errno), { errno });
    }
  }
  async function reverify() {
    const [rows] = await request('query', identity, undefined, 'identity');
    const row = rows[0];
    const account = user + (role === 'admin' ? '@localhost' : '@' + host);
    requireStage(rows.length === 1 && row.serverUuid === uuid && row.version === '8.0.46' &&
      Number(row.port) === port && directory(row.dataDirectory) === directory(join(root, 'data')) &&
      row.account === account && [account, user + '@localhost'].includes(row.login) && row.db === database &&
      [row.secure, row.fk, row.uq, row.ac].every(v => Number(v) === 1) && row.roles === 'NONE' &&
      row.tz === '+00:00' && /(^|,)STRICT_(ALL|TRANS)_TABLES(,|$)/.test(row.modes) &&
      !/NO_BACKSLASH_ESCAPES|ANSI_QUOTES/.test(row.modes) &&
      String(row.connectionId) === String(raw.threadId) && (!id || row.connectionId === id), 'physical identity mismatch');
    id = row.connectionId;
    if (negative === 'uuid') requireStage(row.serverUuid === '00000000-0000-0000-0000-000000000001', 'negative UUID');
    return row;
  }
  try {
    await new Promise((resolve, reject) => raw.connect(err => err ? reject(err) : resolve()));
    const row = await reverify();
    const [[status]] = await request('query', "SHOW SESSION STATUS LIKE 'Ssl_cipher'", undefined, 'identity');
    requireStage(status.Value && status.Value === raw.stream.getCipher().standardName ||
      (status.Value && status.Value === raw.stream.getCipher().name), 'cipher mismatch');
    record('verified', { role, id, row, protocol: raw.stream.getProtocol(), cipher: status.Value, peer: hash(leaf.raw) });
    requireStage(!negative, 'negative verification failed open');
  } catch (error) {
    raw.destroy();
    const reason = raw.tlsFailure || (error.message?.startsWith('STAGE04:') ? error.message : 'authentication failed');
    record('rejected', { role, negative, reason, errno: Number(error.errno) || 0 });
    throw new Error(reason);
  }
  const run = method => async (sql, values) => {
    const read = /^\s*(SELECT|SHOW)\b/i.test(sql);
    const control = /^\s*(START TRANSACTION|COMMIT|ROLLBACK|SHUTDOWN)\b/i.test(sql);
    if (!read) await reverify();
    return request(method, sql, values, read ? 'read' : control ? 'control' : 'mutation');
  };
  return Object.freeze({
    query: run('query'), execute: run('execute'), reverify,
    async end() {
      active = false;
      if (!lost && !raw.stream.destroyed) await db.end();
    }
  });
}

export function openSession(role, password, database, record) {
  return establish(role, password, database, record);
}

export async function verifyNegatives(password, record) {
  for (const [test, reasons] of [
    ['uuid', ['STAGE04: negative UUID']],
    ['endpoint', ['ERR_TLS_CERT_ALTNAME_INVALID']],
    ['ca', ['SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY']]
  ]) {
    let rejected = false;
    await establish('admin', password, schema, record, test).catch(error => {
      rejected = reasons.includes(error.message);
    });
    requireStage(rejected, 'unexpected TLS test result ' + test);
    record('negativePassed', { test });
  }
}
