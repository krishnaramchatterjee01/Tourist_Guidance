import { createHash } from 'node:crypto';

export const executionClasses = Object.freeze({
  A: 'historical baseline',
  B: 'individually approved evolution',
  C: 'controlled outbox',
  D: 'dedicated consumer retention installer',
  E: 'separately authorized rollback'
});

// This is a synthetic inspection profile. No server or execution authority is registered.
export const previewTarget = Object.freeze({
  host: '127.0.0.1',
  port: 13306,
  database: 'explore_india_stage04_disposable_test'
});

function requirePolicy(ok, reason) {
  if (!ok) throw new Error('MIGRATION_POLICY: ' + reason);
}

// Checkpoint 34ebe9eb4292797beda3342eaaba740181984d4e.
// ID, exact schema_migrations.version, class, baseline DDL count, Git blob SHA-256,
// observed Windows checkout SHA-256 where different. Never normalize bytes before hashing.
const reviewed = [
  ['001', '001_initial_schema.sql', 'A', 6,
    'c81823958cfa08bb832c59e6db4fb722e481154de707b8f952884e0cd85be76e',
    '186cb6def52871d2e3e1d0b47e461e0cea351cbda4820b5490d7dbf8c18efd71'],
  ['002', '002_centralized_image_system.sql', 'A', 6,
    '48a31c3a22a8c715729d2caba01def70af4293a51769be9a9cb27348e84e1f65',
    'f3d0598afee2fa9c4a9fdc463cb7cbf779df70ba5e4191dc991b374ff3577eb1'],
  ['003', '003_ai_enhanced_cims.sql', 'A', 2,
    'a7d5c369259d63d47f9fe5a3fc17caf84f57ba7dd71d9fe22f225ffc9759daa2',
    'ed1a74d8145c1d26ce1a06d7b7de87e78ceaec260d9a55ee6916471baa4ff8d4'],
  ['004', '004_cims_phase5_ai_generation.sql', 'A', 1,
    '47adf57b7a6f2d103414c714dfb5a91a5fe84249a66aca99fe260df4bf88e5f5',
    'a8ccabb275ce4b1814d5837f0e14ee38d087ff890be24981057c85f518b56c34'],
  ['005', '005_purulia_pilot_enrichment.sql', 'A', 5,
    '2858692612b7625a5ef875fa83261aad532e66a9d2b20c0119bf815ce7041d16',
    '66fe9a555a3244dfa43e3a7e81eda5322a5b7679c8ebdda4acd869790c07d8d7'],
  ['006', '006_ctdms_cims_lookup_indexes.sql', 'A', 1,
    '024ca665e64361f4d244962a6796043a419966ce5772d6dc826696cfeb548668'],
  ['007', '007_ctdms_district_listing_indexes.sql', 'A', 1,
    'ac07f8924e6beb6c0693a906e96762fb9aceaa25d732f815f6b5bae9f62c369e'],
  ['008', '008_ctdms_redundant_index_cleanup.sql', 'A', 1,
    '0dfeda39da921accbd2f7a90f4b0843a940525454f004d2c39e100ea863a88c8'],
  ['009', '009_ctdms_admin_fk_integrity.sql', 'A', 6,
    '4b0565a12e1e6d38a3544ffe9a8f7a35011329de91fe1fa8c12028aecbdcca40'],
  ['010', '010_ctdms_cache_invalidation_outbox.sql', 'C', 0,
    'b5df685c590d78bebe06bfc7b216dbcf0ebaae278e5dba43496d14776f38cdb5'],
  ['011', '011_ctdms_consumer_retention.sql', 'D', 0,
    '4dc04d4879772ef0297524abfc41b3041b3b781a015732aa22b3bfafe066224d']
];

export const manifest = Object.freeze(reviewed.map(([id, version, executionClass, ddlCount, git, windows], index) => {
  requirePolicy(id === String(index + 1).padStart(3, '0') && version.startsWith(id + '_'), 'manifest order');
  return Object.freeze({
    id, version, executionClass, ddlCount, order: index + 1,
    requires: index ? reviewed[index - 1][1] : null,
    path: executionClass === 'D' ? 'controlled/' + version : version,
    targetPolicy: executionClass === 'A' ? 'offline-preview' : 'dedicated-only',
    gitSha256: git, checkoutSha256: windows ?? git
  });
}));

// History is supplied explicitly in installation order, never read from a database.
// Recognize the exact 010/011 chain for inspection without offering either as a step.
export function validateHistory(history) {
  requirePolicy(Array.isArray(history), 'expected ordered version names');
  const seen = new Set();
  for (const [index, version] of history.entries()) {
    const entry = manifest.find(item => item.version === version);
    requirePolicy(entry, 'unknown or conflicting installed version');
    requirePolicy(!seen.has(version), 'duplicate installed version');
    requirePolicy(!entry.requires || seen.has(entry.requires), 'missing dependency or invalid order');
    requirePolicy(entry.order === index + 1, 'invalid history order');
    seen.add(version);
  }
  return seen.size;
}

function exactFields(value, names) {
  return value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype &&
    Reflect.ownKeys(value).length === names.length &&
    names.every(name => Object.hasOwn(Object.getOwnPropertyDescriptor(value, name) ?? {}, 'value'));
}

export function validateRequest(request) {
  requirePolicy(exactFields(request, ['mode', 'executionClass', 'target', 'history']), 'invalid request');
  requirePolicy(request.executionClass === 'A', 'class excluded from generic workflow');
  requirePolicy(request.mode === 'inspect', 'execution disabled pending authorization and verified isolation');
  const { target } = request;
  requirePolicy(exactFields(target, ['host', 'port', 'database']), 'missing or ambiguous target');
  requirePolicy(typeof target.database === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(target.database),
    'invalid database identifier');
  requirePolicy(target.database === previewTarget.database && target.host === previewTarget.host &&
    target.port === previewTarget.port, 'unapproved preview destination');
  return validateHistory(request.history);
}

// Directory enumeration detects drift only. Input paths always come from the pinned manifest.
export function validateInventory(names, controlled) {
  const expected = controlled ? ['consumerRetention011.js', 'migrationPolicy.js'] : ['migrate.js', 'controlled'];
  const entries = manifest.filter(item => item.path.startsWith('controlled/') === controlled);
  const remaining = new Set([...expected, ...entries.map(item => item.version)]);
  const ids = new Set();
  for (const name of names) {
    requirePolicy(typeof name === 'string' && /^[A-Za-z0-9_]+(?:\.(?:sql|js))?$/.test(name), 'invalid file name');
    const id = /^(\d+)_/.exec(name)?.[1];
    if (id) {
      requirePolicy(!ids.has(id), 'duplicate migration version');
      ids.add(id);
    }
    requirePolicy(remaining.delete(name), 'unrecognized or misplaced migration input');
  }
  requirePolicy(remaining.size === 0, 'missing required migration input');
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const legacyUse = 'USE explore_india;';

// Restricted lexical check for the pinned historical DDL. This is not a general SQL parser.
// Never accept new SQL on the strength of this check. Backslash escapes and double quotes
// depend on session SQL modes, so reject them rather than guess their interpretation.
function scan(sql, expectUse) {
  requirePolicy(typeof sql === 'string' && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|\r(?!\n)/.test(sql), 'ambiguous SQL');
  let i = 0;
  let start = -1;
  let useOffset = -1;
  let count = 0;
  let depth = 0;
  let tokens = [];
  const word = /[A-Za-z0-9_]+/y;
  const forbidden = /^(?:USE|DATABASE|SCHEMA|DELIMITER|SOURCE|PREPARE|EXECUTE|CALL|SELECT|INSERT|REPLACE|TRUNCATE|RENAME|GRANT|REVOKE|OUTFILE|DUMPFILE|LOAD|TRIGGER|PROCEDURE|FUNCTION|EVENT|VIEW|TABLESPACE|DIRECTORY)$/;

  while (i < sql.length) {
    const c = sql[i];
    if (/[ \t\r\n]/.test(c)) { i++; continue; }
    if (c === '#' || sql.startsWith('--', i)) {
      if (c !== '#') requirePolicy(/[ \t\r\n]/.test(sql[i + 2] ?? ''), 'ambiguous dash comment');
      const newline = sql.indexOf('\n', i);
      i = newline === -1 ? sql.length : newline + 1;
      continue;
    }
    if (sql.startsWith('/*', i)) {
      const end = sql.indexOf('*/', i + 2);
      requirePolicy(end !== -1 && !/^\/\*(?:!|\+|M!)/i.test(sql.slice(i, i + 4)) &&
        !sql.slice(i + 2, end).includes('/*'), 'executable or ambiguous comment');
      i = end + 2;
      continue;
    }
    if (start < 0) start = i;
    if (c === ';') {
      requirePolicy(depth === 0 && tokens.length, 'empty or incomplete statement');
      if (expectUse && !count && useOffset < 0 && sql.slice(start, i + 1) === legacyUse) {
        useOffset = start;
      } else {
        const create = tokens.slice(0, 5).join(' ') === 'CREATE TABLE IF NOT EXISTS';
        const alter = tokens[0] === 'ALTER' && tokens[1] === 'TABLE';
        const table = tokens[create ? 5 : 2];
        requirePolicy((create && tokens[6] === '(' || alter && ['ADD', 'DROP'].includes(tokens[3])) &&
          /^[A-Z_][A-Z0-9_]*$/.test(table ?? ''), 'unsupported statement');
        for (const [n, token] of tokens.entries()) {
          requirePolicy(!forbidden.test(token) && !(n > 1 && ['CREATE', 'ALTER', 'TABLE'].includes(token)) &&
            (token !== 'DROP' || ['INDEX', 'FOREIGN'].includes(tokens[n + 1])) &&
            (token !== 'SET' || tokens[n + 1] === 'NULL'), 'unsupported directive');
        }
        count++;
      }
      i++;
      start = -1;
      tokens = [];
      continue;
    }
    if (c === "'" || c === '\x60') {
      const begin = i++;
      for (;;) {
        requirePolicy(i < sql.length && sql[i] !== '\\', 'ambiguous or unterminated quote');
        if (sql[i++] !== c) continue;
        if (sql[i] !== c) break;
        i++; // doubled quote
      }
      if (c === "'") tokens.push('<literal>');
      else {
        const name = sql.slice(begin + 1, i - 1);
        requirePolicy(/^[A-Za-z_][A-Za-z0-9_]*$/.test(name), 'unsupported quoted identifier');
        tokens.push(name.toUpperCase());
      }
      continue;
    }
    word.lastIndex = i;
    const match = word.exec(sql);
    if (match) {
      tokens.push(match[0].toUpperCase());
      i = word.lastIndex;
      continue;
    }
    // No dots outside literals/comments, including after quoted identifiers.
    requirePolicy('(),='.includes(c), 'qualified name or unsupported SQL token');
    if (c === '(') depth++;
    if (c === ')') requirePolicy(--depth >= 0, 'unbalanced SQL');
    tokens.push(c);
    i++;
  }
  requirePolicy(start === -1 && count > 0 && (!expectUse || useOffset >= 0), 'incomplete historical SQL');
  return { count, useOffset };
}

// Diagnostic only. Synthetic input can never opt into the historical USE exception.
export function inspectSql(sql) {
  const { count } = scan(sql, false);
  return { statementCount: count, sha256: sha256(sql) };
}

export function inspectInputs(readBytes, installedCount) {
  const steps = [];
  let gitProfile = true;
  let checkoutProfile = true;
  for (const entry of manifest) {
    const bytes = readBytes(entry.path);
    requirePolicy(Buffer.isBuffer(bytes), 'expected raw migration bytes');
    const originalSha256 = sha256(bytes);
    gitProfile &&= originalSha256 === entry.gitSha256;
    checkoutProfile &&= originalSha256 === entry.checkoutSha256;
    requirePolicy(gitProfile || checkoutProfile, 'digest mismatch or mixed checkout profiles');
    if (entry.executionClass !== 'A') continue; // inventory and fingerprint only
    const sql = bytes.toString('utf8');
    const hasUse = ['002', '003', '004'].includes(entry.id);
    const { count, useOffset } = scan(sql, hasUse);
    requirePolicy(count === entry.ddlCount, 'unexpected statement count');
    const effective = hasUse ? sql.slice(0, useOffset) + sql.slice(useOffset + legacyUse.length) : sql;
    if (hasUse) requirePolicy(scan(effective, false).count === count, 'invalid effective input');
    steps.push(Object.freeze({
      version: entry.version, order: entry.order, requires: entry.requires,
      suppliedAsInstalled: entry.order <= installedCount, statementCount: count,
      originalSha256, effectiveSha256: sha256(effective), removedHistoricalUse: hasUse
    }));
  }
  return Object.freeze(steps);
}
