import { check, digest } from './historical.js';
import { schema } from './disposable.js';

const quote = name => {
  check(/^[a-z_0-9]+$/.test(name), 'unsafe identifier');
  return '\x60' + name + '\x60';
};
const recoveryNames = ['s04restore05','s04restore06','s04restore07','s04restore09','s04freeze09'];
const roles = { migration: 'stage04_migrator', verification: 'stage04_verify',
  writer: 'stage04_writer', reader: 'stage04_reader' };
const account = role => {
  check(Object.hasOwn(roles, role), 'unapproved account');
  return quote(roles[role]) + '@\x60127.0.0.1\x60';
};
const primary = 'explore_india_stage04_disposable_test';
const primaryPrivileges = { migration:'CREATE', verification:'SELECT', reader:'SELECT',
  writer:'SELECT, INSERT, UPDATE, DELETE' };
const scope = (db, table) => table ? quote(db)+'.'+quote(table) : quote(db).replaceAll('_','\\_')+'.*';
// Grammar limited to the direct grants emitted for these ASCII identifiers.
// With partial_revokes OFF, schema-level underscores must be escaped. At
// table/column scope they are literal. Never rewrite a pattern into a name.
function grantSet(list) {
  check(Array.isArray(list) && list.length, 'empty grant inventory');
  const entries = new Set();
  const term = /(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|REFERENCES|USAGE)(?: \((\x60[a-z0-9_]+\x60(?:, *\x60[a-z0-9_]+\x60)*)\))?(?:, *|$)/y;
  for (const sql of list) {
    check(typeof sql === 'string' && !/[\r\n]/.test(sql), 'invalid grant');
    const match = /^GRANT (.+) ON (\*\.\*|\x60(?:[a-z0-9]|\\_)+\x60\.\*|\x60[a-z0-9_]+\x60\.\x60[a-z0-9_]+\x60) TO (\x60[a-z0-9_]+\x60@\x60127\.0\.0\.1\x60)$/.exec(sql);
    check(match, 'unsupported scope, account, option or role');
    const [,terms,object,principal] = match;
    let offset = 0;
    while (offset < terms.length) {
      term.lastIndex = offset;
      const token = term.exec(terms);
      check(token && !/,\s*$/.test(terms), 'unsupported privilege');
      offset = term.lastIndex;
      const [,verb,columns] = token;
      check((object === '*.*') === (verb === 'USAGE') &&
        (!columns || (!object.endsWith('.*') && ['SELECT','INSERT','UPDATE','REFERENCES'].includes(verb))),
      'unexpected privilege scope');
      for (const column of columns ? columns.split(/, */) : [null]) {
        const key = JSON.stringify([principal,object,verb,column]);
        check(!entries.has(key),'duplicate grant');
        entries.add(key);
      }
    }
  }
  return [...entries].sort();
}

export function requireGrants(actual, expected) {
  check(JSON.stringify(grantSet(actual)) === JSON.stringify(grantSet(expected)), 'effective grant mismatch');
}

export async function verifyAccounts(admin, names = Object.values(roles)) {
  const [[settings]] = await admin.query('SELECT @@partial_revokes AS partialMode, @@mandatory_roles AS mandatoryRoles, @@require_secure_transport AS secure');
  check(Number(settings.partialMode) === 0 && !settings.mandatoryRoles && Number(settings.secure) === 1,
    'grant interpretation or server policy');
  for (const name of names) {
    const [users] = await admin.query('SELECT Host,plugin,ssl_type,account_locked,password_expired FROM mysql.user WHERE User=?',[name]);
    check(users.length === 1 && users[0].Host === '127.0.0.1' && users[0].plugin === 'caching_sha2_password' &&
      users[0].ssl_type === 'ANY' && users[0].account_locked === 'N' && users[0].password_expired === 'N',
    'restricted account policy');
    for (const query of ['SELECT 1 FROM mysql.role_edges WHERE TO_USER=?',
      'SELECT 1 FROM mysql.default_roles WHERE USER=?','SELECT 1 FROM mysql.proxies_priv WHERE User=?']) {
      const [rows] = await admin.query(query,[name]);
      check(!rows.length,'unexpected delegated authority');
    }
  }
}
async function grants(admin, role) {
  const [result] = await admin.query('SHOW GRANTS FOR '+account(role));
  return result.map(r => Object.values(r)[0]);
}

export async function withGrants(admin, log, proposals, work) {
  const expected = {};
  const undo = [];
  async function verify(role, event) {
    const actual = await grants(admin, role);
    log.record(event, {role, actual});
    requireGrants(actual,expected[role]);
  }
  await verifyAccounts(admin,[...new Set(proposals.map(([role])=>roles[role]))]);
  for (const [role, db, table, privileges] of proposals) {
    check((db === schema || recoveryNames.includes(db)) &&
      /^(?:CREATE|REFERENCES|ALTER|INSERT|SELECT)(?:, (?:CREATE|REFERENCES|ALTER|INSERT|SELECT))*$/.test(privileges),
    'grant scope');
    if (!expected[role]) {
      expected[role] = ['GRANT USAGE ON *.* TO '+account(role),
        'GRANT '+primaryPrivileges[role]+' ON '+scope(primary)+' TO '+account(role)];
      await verify(role, 'originalGrants');
    }
  }
  log.record('proposedGrants', {proposals});
  async function apply([role, db, table, privileges]) {
      const part = privileges+' ON '+scope(db,table);
      const grant = 'GRANT '+part+' TO '+account(role);
      const revoke = 'REVOKE '+part+' FROM '+account(role);
      log.record('grantIntent',{grant,revoke});
      await admin.query(grant);
      undo.unshift({role,revoke});
      expected[role].push(grant);
      log.record('granted',{grant});
  }
  try {
    for (const proposal of proposals) await apply(proposal);
    for (const role of Object.keys(expected)) await verify(role, 'effectiveGrants');
    // The table must exist before its initialization privilege can be scoped.
    return await work(async function allowInitialization() {
      const table = 'cache_invalidation_retention_state';
      check(proposals.some(([r,d,t,p])=>r==='migration' && d===schema && !t && p==='CREATE, SELECT, REFERENCES') &&
        (await inventory(admin)).includes(table),'011 initialization grant');
      const proposal = ['migration',schema,table,'INSERT'];
      log.record('proposedGrants',{proposals:[proposal]});
      await apply(proposal);
      await verify('migration','effectiveGrants');
    });
  } finally {
    for (const {role,revoke} of undo) {
      log.record('revokeIntent',{revoke});
      await admin.query(revoke);
      expected[role].pop();
      log.record('revoked',{revoke});
    }
    for (const role of Object.keys(expected)) await verify(role, 'finalGrants');
  }
}

export async function inventory(conn, db=schema) {
  check(db === schema || recoveryNames.includes(db), 'inventory target');
  const [rows] = await conn.query('SELECT TABLE_NAME, TABLE_TYPE FROM information_schema.tables '+
    'WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME', [db]);
  check(rows.every(row => row.TABLE_TYPE === 'BASE TABLE'), 'unexpected schema object');
  return rows.map(row => row.TABLE_NAME);
}

export async function cleanMetadata(admin, db=schema) {
  for (const name of ['triggers','routines','events']) {
    const [data] = await admin.query('SELECT 1 FROM information_schema.'+name+' WHERE '+
      name.slice(0,-1)+'_schema=? LIMIT 1',[db]);
    check(!data.length, 'unexpected '+name);
  }
}

export async function verifyRecoveryScope(admin) {
  const db = 's04restore05';
  const [rows] = await admin.query('SELECT SCHEMA_NAME,DEFAULT_CHARACTER_SET_NAME,DEFAULT_COLLATION_NAME FROM information_schema.schemata WHERE SCHEMA_NAME=?',[db]);
  check(rows.length === 1 && rows[0].SCHEMA_NAME === db && rows[0].DEFAULT_CHARACTER_SET_NAME === 'utf8mb4' &&
    rows[0].DEFAULT_COLLATION_NAME === 'utf8mb4_0900_ai_ci',
  'unexpected recovery schema');
  await cleanMetadata(admin,db);
  for (const table of ['db','tables_priv','columns_priv','procs_priv']) {
    const [found] = await admin.query('SELECT 1 FROM mysql.'+table+' WHERE ? LIKE Db LIMIT 1',[db]);
    check(!found.length, 'unexpected recovery grants');
  }
}

export async function verifyEmptyRecovery(admin) {
  await verifyRecoveryScope(admin);
  check(!(await inventory(admin,'s04restore05')).length,'unexpected recovery tables');
}

// Only small, independently verified disposable tables are eligible for capture.
// The stored data is used only after comparing the readback with the in-memory snapshot.
export async function capture(conn, db=schema) {
  const snapshot = {};
  for (const name of await inventory(conn,db)) {
    const full = quote(db)+'.'+quote(name);
    const [[row]] = await conn.query('SHOW CREATE TABLE '+full);
    const ddl = row['Create Table'];
    check(ddl.startsWith('CREATE TABLE '+quote(name)+' (') && !/;|\/\*|\\|\b(?:TRIGGER|TABLESPACE|DIRECTORY)\b/i.test(ddl),
      'unsupported recovery definition '+name);
    const [rows] = await conn.query('SELECT * FROM '+full+' ORDER BY 1 LIMIT 101');
    check(rows.length <= 100, 'unbounded fixture');
    snapshot[name] = {ddl, rows};
  }
  return snapshot;
}

export const historyOf = snapshot => snapshot.schema_migrations?.rows.map(r => r.version) ?? [];

export function checkpoint(log, label, snapshot) {
  const saved = log.save(label,snapshot);
  log.record('checkpoint',{label,history:historyOf(saved),counts:Object.fromEntries(Object.entries(saved)
    .map(([name,t])=>[name,t.rows.length])),fingerprint:digest(JSON.stringify(saved))});
  return saved;
}

export async function createRecovery(admin, log, target) {
  check(recoveryNames.includes(target), 'unapproved restore');
  const [existing] = await admin.query('SELECT 1 FROM information_schema.schemata WHERE SCHEMA_NAME=?',[target]);
  check(!existing.length, 'recovery target already exists');
  log.record('createRecovery',{target});
  await admin.query('CREATE DATABASE '+quote(target)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci');
  check(!(await inventory(admin,target)).length,'recovery target not empty');
}

export function recoveryGrants(db) {
  check(recoveryNames.includes(db),'unapproved recovery grants');
  return [['migration',db,null,'CREATE, INSERT, REFERENCES'],['verification',db,null,'SELECT']];
}

export function comparableDDL(ddl) {
  // The default at table level and the collation on each string remain exact.
  if (!ddl.endsWith('DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci')) return ddl;
  return ddl.replace(/^(  \x60\w+\x60 (?:varchar\(\d+\)|char\(\d+\)|text|enum\([^\n]+\))) CHARACTER SET utf8mb4(?= COLLATE utf8mb4_unicode_ci\b)/gm,'$1');
}

export function compareCopy(original, restored, names) {
  check(JSON.stringify(Object.keys(restored).sort())===JSON.stringify([...names].sort()),'restore inventory mismatch');
  for (const name of names) {
    check(Object.hasOwn(original,name) && comparableDDL(original[name].ddl)===comparableDDL(restored[name].ddl) &&
      JSON.stringify(original[name].rows)===JSON.stringify(restored[name].rows),'restore mismatch '+name);
  }
}

export function checkDisplayWarnings(sql, count, warnings) {
  check(count===warnings.length && count<=(sql.match(/^  \x60\w+\x60 tinyint\(1\)/gm)??[]).length &&
    warnings.every(w=>Number(w.Code)===1681 && w.Level==='Warning' && /^Integer display width is deprecated\b/.test(w.Message)),
  'restore DDL warning');
}

export async function restore(snapshot, db, migrator, verifier, log, prefix=[]) {
  check(recoveryNames.includes(db), 'nonempty restore');
  if (!prefix.length) check(!(await inventory(verifier,db)).length,'nonempty restore');
  else {
    check(db==='s04restore05' && prefix.join(',')==='destination_collections,image_provider_usage,images',
      'unapproved restore prefix');
    compareCopy(snapshot,await capture(verifier,db),prefix);
    log.record('verifiedPrefix',{db,prefix});
  }
  const remaining = new Set(Object.keys(snapshot));
  for (const name of prefix) remaining.delete(name);
  while (remaining.size) {
    const name = [...remaining].find(n=>[...snapshot[n].ddl.matchAll(/REFERENCES \x60(\w+)\x60/g)]
      .every(([,parent])=>Object.hasOwn(snapshot,parent) && !remaining.has(parent)));
    check(name, 'unresolved dependency in restore');
    const {ddl,rows} = snapshot[name];
    const full = quote(db)+'.'+quote(name);
    const sql = ddl.replace('CREATE TABLE '+quote(name),'CREATE TABLE '+full)
      .replace(/REFERENCES (\x60\w+\x60)/g,'REFERENCES '+quote(db)+'.$1');
    log.record('restoreTable',{db,name,rows:rows.length});
    const [result] = await migrator.query(sql);
    const [warnings] = await migrator.query('SHOW WARNINGS');
    log.record('restoreWarnings',{db,name,warnings});
    checkDisplayWarnings(sql,result.warningStatus,warnings);
    for (const row of rows) {
      const fields = Object.keys(row).map(quote).join(',');
      const params = Object.keys(row).map(()=>'?').join(',');
      const values=Object.entries(row).map(([key,value])=>{
        if (db==='s04freeze09' && name==='cache_invalidation_retention_state' && key==='target_database') {
          check(value.type==='Buffer' && Array.isArray(value.data) && Buffer.from(value.data).equals(Buffer.from(schema)),
            'unexpected binary target');
          return Buffer.from(value.data);
        }
        check(!value || typeof value!=='object','unsupported restore field');
        return value;
      });
      const [insert] = await migrator.execute('INSERT INTO '+full+' ('+fields+') VALUES ('+params+')',values);
      check(insert.affectedRows === 1 && !insert.warningStatus, 'restore insert');
    }
    remaining.delete(name);
  }
  const copy = await capture(verifier,db);
  const fingerprint = digest(JSON.stringify(snapshot));
  compareCopy(snapshot,copy,Object.keys(snapshot));
  log.record('verifiedRestore',{db,fingerprint,restored:digest(JSON.stringify(copy)),history:historyOf(copy),tables:Object.keys(copy).length});
}
