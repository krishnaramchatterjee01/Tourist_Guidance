// Passive controlled installer. No connection factory, CLI, environment loading or automatic invocation.
// Caller owns a fresh dedicated mysql2 connection and must close it even on lock or DDL failure.
import { readFileSync } from 'node:fs';

const isolatedSchema = 'explore_india_phase5_test';
const dependency = '010_ctdms_cache_invalidation_outbox.sql';
export const version011 = '011_ctdms_consumer_retention.sql';
const lockName = 'ctdms.phase5.schema.' + isolatedSchema;
const state = 'cache_invalidation_retention_state';
const expectedNames = [state, 'cache_invalidation_consumers', 'cache_invalidation_membership_audit',
  'cache_invalidation_commits', 'cache_invalidation_consumer_acks', 'cache_invalidation_purges'];

function require011(ok, message) {
  if (!ok) throw new Error('CTDMS_011: ' + message);
}

function sql(path) {
  return readFileSync(new URL(path, import.meta.url), 'utf8').replace(/^\s*--.*$/gm, '').trim();
}

const original = sql('../' + dependency).replace(/;$/, '');
const statements = sql(version011).split(';').map(s => s.trim()).filter(Boolean);
require011(statements.length === expectedNames.length, 'Unexpected DDL count');
const tables = statements.map((ddl, i) => {
  const name = expectedNames[i];
  require011(ddl.startsWith('CREATE TABLE ' + name + ' (') && !/\b(?:ALTER|DROP|SELECT|GRANT|REVOKE|USE|REFERENCES\s+\w+\.)\b/i.test(ddl),
    'Unexpected DDL shape');
  return { name, ddl };
});

// Strict subset of SHOW CREATE for the pinned migration files. Unknown rendering blocks installation.
// Preserve literal case, column order, key names/order within indexes, expression grouping and table options.
function canonicalLine(line) {
  let normalized = line.trim().replace(/,$/, '').replace(/DEFAULT '(\d+)'/gi, 'DEFAULT $1')
    .replace(/_utf8mb4'/gi, "'").replace(/_utf8mb3'/gi, "'")
    .replace(/\bOCTET_LENGTH\(/gi, 'length(')
    .replace(/\b(DATETIME\(3\)|VARCHAR\(\d+\)) NULL$/i, '$1 DEFAULT NULL')
    .replace(/\b(tinyint|bigint|int)\(\d+\)/gi, '$1')
    .replace(/\bCHECK \((.+)\)$/i, (_, expr) => {
      // MySQL prints one extra pair of parentheses around the complete expression.
      let depth = 0;
      if (expr.startsWith('(') && expr.endsWith(')')) {
        for (let i = 0; i < expr.length; i++) {
          if (expr[i] === '(') depth++;
          if (expr[i] === ')') depth--;
          if (depth === 0 && i < expr.length - 1) return 'CHECK (' + expr + ')';
        }
        return 'CHECK ' + expr;
      }
      return 'CHECK (' + expr + ')';
    });
  return normalized.split(/('[^']*')/).map((part, i) => i % 2 ? part :
    part.toLowerCase().replace(/[\s\x60]/g, '')).join('');
}

function signature(ddl) {
  const lines = ddl.trim().split(/\r?\n/);
  const header = canonicalLine(lines.shift().replace(/ IF NOT EXISTS/i, ''));
  const options = canonicalLine(lines.pop().replace(/\sAUTO_INCREMENT=\d+\b/i, ''));
  const columns = [], keys = [];
  for (const line of lines) {
    const dest = /^\s*(?:PRIMARY KEY|UNIQUE KEY|KEY |CONSTRAINT )/i.test(line) ? keys : columns;
    dest.push(canonicalLine(line));
  }
  return JSON.stringify([header, columns, keys.sort(), options]);
}

async function structure(conn, name, ddl) {
  // Name is from the fixed list above, never caller input.
  const [[row]] = await conn.query('SHOW CREATE TABLE ' + name);
  require011(row?.['Create Table'] && signature(row['Create Table']) === signature(ddl),
    'Structure mismatch for ' + name + '. Stop and inspect SHOW CREATE.');
}

async function inspectLocked(conn) {
  const [versions] = await conn.query('SELECT version FROM schema_migrations ORDER BY version');
  const names = versions.map(r => r.version);
  require011(names.includes(dependency) && names.filter(v => v.startsWith('010')).length === 1,
    'Missing or conflicting Migration 010');
  require011(names.every(v => /^00[1-9]_/.test(v) || v === dependency || v === version011),
    'Unrecognized migration history');
  const recorded = names.includes(version011);
  await structure(conn, 'cache_invalidation_outbox', original);
  const [objects] = await conn.query(
    "SELECT TABLE_NAME AS name FROM information_schema.tables WHERE TABLE_SCHEMA = DATABASE() AND LEFT(TABLE_NAME,19) = 'cache_invalidation_'");
  const existing = new Set(objects.map(row => row.name));
  require011(existing.has('cache_invalidation_outbox') && [...existing].every(n =>
    n === 'cache_invalidation_outbox' || expectedNames.includes(n)), 'Unexpected stream object');
  const [triggers] = await conn.query(
    "SELECT TRIGGER_NAME FROM information_schema.triggers WHERE TRIGGER_SCHEMA = DATABASE() AND LEFT(EVENT_OBJECT_TABLE,19) = 'cache_invalidation_'");
  require011(!triggers.length, 'Unexpected stream triggers');
  let count = 0;
  for (const { name, ddl } of tables) {
    if (!existing.has(name)) continue;
    require011(name === tables[count].name, 'Non-prefix partial installation');
    await structure(conn, name, ddl);
    count++;
  }
  let initialized = false;
  if (count) {
    const [rows] = await conn.query(
      'SELECT target_database = CAST(DATABASE() AS BINARY) AS scoped, ' +
      '(cleanup_enabled=0 AND integrity_hold=1 AND membership_version=0 AND protected_count=0 ' +
      'AND activation_id IS NULL AND activated_at IS NULL) AS pristine FROM ' + state + ' LIMIT 2');
    initialized = rows.length === 1 && Number(rows[0].scoped) === 1;
    require011(!rows.length || (initialized && (recorded || (count === tables.length && Number(rows[0].pristine) === 1))),
      'Unexpected state or target');
    if (!recorded) {
      for (const { name } of tables.slice(1, count)) {
        const [data] = await conn.query('SELECT 1 FROM ' + name + ' LIMIT 1');
        require011(!data.length, 'Unrecorded installation has data');
      }
    }
  }
  require011(!recorded || (count === tables.length && initialized), 'Recorded installation incomplete');
  return { phase: recorded ? 'installed' : count ? 'partial' : 'absent', count, initialized };
}

export async function consumerRetention011(conn, mode = 'inspect') {
  require011(['inspect', 'install', 'resume'].includes(mode) && conn && !conn.getConnection, 'Dedicated connection and explicit mode required');
  const [[session]] = await conn.query(
    'SELECT DATABASE() AS db, VERSION() AS server_version, @@session.autocommit AS ac, ' +
    '@@session.foreign_key_checks AS fk, @@session.unique_checks AS uq, ' +
    '@@session.sql_mode AS modes, @@session.time_zone AS tz');
  const mysql = /^8\.(0|4)\.(\d+)/.exec(session.server_version);
  require011(session.db === isolatedSchema && mysql && (mysql[1] === '4' || Number(mysql[2]) >= 22) &&
    [session.ac, session.fk, session.uq].every(v => Number(v) === 1) &&
    session.tz === '+00:00' && /STRICT_(TRANS|ALL)_TABLES/.test(session.modes), 'Unsupported schema, MySQL version or session');
  const [[lock]] = await conn.execute('SELECT GET_LOCK(?, 0) AS acquired', [lockName]);
  require011(Number(lock.acquired) === 1, 'Schema lock unavailable');
  try {
    const before = await inspectLocked(conn);
    if (mode === 'inspect' || before.phase === 'installed') return before;
    require011(before.phase === (mode === 'install' ? 'absent' : 'partial'), 'Explicit install or resume required');
    for (const { name, ddl } of tables.slice(before.count)) {
      await conn.query(ddl);
      await structure(conn, name, ddl);
    }
    if (!before.initialized) {
      await conn.execute('INSERT INTO ' + state + ' (target_database) VALUES (?)', [isolatedSchema]);
    }
    const ready = await inspectLocked(conn);
    require011(ready.phase === 'partial' && ready.count === tables.length && ready.initialized, 'Incomplete installation');
    await conn.execute('INSERT INTO schema_migrations (version) VALUES (?)', [version011]);
    return await inspectLocked(conn);
  } finally {
    const [[lock]] = await conn.execute('SELECT RELEASE_LOCK(?) AS released', [lockName]);
    require011(Number(lock.released) === 1, 'Close connection and inspect schema lock');
  }
}
