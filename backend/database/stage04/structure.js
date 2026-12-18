// Source model for the reviewed, single-definition-per-line historical migrations.
// Interpret only pinned statements, never generate executable DDL from this model.
import { check } from './historical.js';

function column(line) {
  const m = /^(\w+) (ENUM\([^)]+\)|\w+(?:\([0-9, ]+\))?(?: UNSIGNED)?)(.*)$/.exec(line);
  check(m, 'unknown column');
  const [, name, definition, rest] = m;
  const type = definition.replace(/ /g, '').replace(/UNSIGNED$/, ' UNSIGNED')
    .toLowerCase().replace(/^boolean$/, 'tinyint(1)');
  const auto = rest.includes('AUTO_INCREMENT');
  const value = / DEFAULT ('[^']*'|\S+)/.exec(rest)?.[1];
  const dflt = value === undefined || value === 'NULL' ? null :
    value === 'TRUE' ? '1' : value === 'FALSE' ? '0' : value.replace(/^'|'$/g, '');
  const extra = auto ? 'auto_increment' : [
    value?.startsWith('CURRENT_TIMESTAMP') && 'DEFAULT_GENERATED',
    /ON UPDATE (\S+)/.exec(rest)?.[1] && 'on update ' + rest.split(' ON UPDATE ')[1]
  ].filter(Boolean).join(' ');
  return { name, type, nullable: auto || rest.includes('NOT NULL') ? 'NO' : 'YES', dflt, extra };
}

export function extendModel(model, statements) {
  for (const statement of statements) {
    const sql = statement.replace(/^[ \t]*--[^\n]*/gm, '').trim();
    const lines = sql.split(/\r?\n/);
    const [, operation, table] = /^(CREATE TABLE IF NOT EXISTS|ALTER TABLE) (\w+)/.exec(lines.shift()) ?? [];
    check(table, 'unknown pinned table');
    if (operation.startsWith('CREATE')) {
      check(!model[table] && lines.pop() === ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;',
        'table options');
      model[table] = { columns: [], indexes: {}, foreign: {} };
    }
    const { columns, indexes, foreign } = model[table];
    for (const raw of lines) {
      const line = raw.trim().replace(/[,;]$/, '').replace(/^ADD (?:COLUMN )?/, '');
      if (/^(LOCK|ALGORITHM)=/.test(line)) continue;
      if (line.startsWith('DROP INDEX ')) { delete indexes[line.slice(11)]; continue; }
      if (line.startsWith('DROP FOREIGN KEY ')) { delete foreign[line.slice(17)]; continue; }
      const key = /^(UNIQUE )?(?:INDEX|KEY) (\w+) \((.+)\)$/.exec(line);
      if (key) {
        indexes[key[2]] = { unique: !!key[1], parts: key[3].split(/,\s*/).map(s => s.replace(/ ASC$/, '')) };
        continue;
      }
      const fk = /^CONSTRAINT (\w+) FOREIGN KEY \((\w+)\) REFERENCES (\w+)\s*\((\w+)\) ON DELETE (CASCADE|SET NULL|RESTRICT)(?: ON UPDATE NO ACTION)?$/.exec(line);
      if (fk) { foreign[fk[1]] = fk.slice(2); continue; }
      const [spec, after] = line.split(' AFTER ');
      const col = column(spec);
      const at = after ? columns.findIndex(c => c.name === after) + 1 : columns.length;
      check(!after || at, 'unknown column position');
      columns.splice(at, 0, col);
      if (spec.endsWith(' PRIMARY KEY')) indexes.PRIMARY = { unique: true, parts: [col.name] };
      if (spec.endsWith(' UNIQUE')) indexes[col.name] = { unique: true, parts: [col.name] };
    }
  }
  return model;
}

const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const keys = obj => Object.keys(obj).sort();
const action = value => value === 'NO ACTION' ? 'RESTRICT' : value;

export function verifyStructure(model, actual) {
  check(same(keys(model), keys(actual)), 'table inventory');
  for (const [table, expected] of Object.entries(model)) {
    const t = actual[table];
    check(t.engine === 'InnoDB' && t.collation === 'utf8mb4_unicode_ci', table + ' options');
    check(t.columns.length === expected.columns.length, table + ' column count');
    expected.columns.forEach((col, i) => {
      const c = t.columns[i];
      const label = table + '.' + col.name;
      check(c.COLUMN_NAME === col.name && Number(c.ORDINAL_POSITION) === i+1, label + ' position');
      check(c.COLUMN_TYPE === col.type, label + ' type');
      check(c.IS_NULLABLE === col.nullable && c.COLUMN_DEFAULT === col.dflt, label + ' null/default');
      check(c.EXTRA === col.extra && !c.GENERATION_EXPRESSION && !c.COLUMN_COMMENT, label + ' extra');
      const text = /^(?:enum|text|varchar|char)/.test(col.type);
      check(c.CHARACTER_SET_NAME === (text ? 'utf8mb4' : null) &&
        c.COLLATION_NAME === (text ? 'utf8mb4_unicode_ci' : null), label + ' charset');
    });
    const indexes = {};
    for (const r of t.statistics) {
      const index = indexes[r.INDEX_NAME] ??= { unique: !Number(r.NON_UNIQUE), parts: [] };
      check(r.INDEX_TYPE === 'BTREE' && r.SUB_PART === null && r.IS_VISIBLE === 'YES' &&
        r.EXPRESSION === null && Number(r.SEQ_IN_INDEX) === index.parts.length+1, table + ' key attributes');
      index.parts.push(r.COLUMN_NAME + (r.COLLATION === 'D' ? ' DESC' : ''));
    }
    for (const [name, spec] of Object.entries(expected.indexes)) {
      check(same(indexes[name], spec), table + ' index ' + name);
    }
    // InnoDB can omit a generated FK index once a declared key covers its leading column.
    for (const name of keys(indexes).filter(n => !expected.indexes[n])) {
      const fk = expected.foreign[name];
      check(fk && same(indexes[name], { unique: false, parts: [fk[0]] }), table + ' unknown index ' + name);
    }
    check(t.foreign.length === keys(expected.foreign).length, table + ' foreign key count');
    for (const f of t.foreign) {
      check(same(expected.foreign[f.CONSTRAINT_NAME], [f.COLUMN_NAME, f.REFERENCED_TABLE_NAME,
        f.REFERENCED_COLUMN_NAME, action(f.DELETE_RULE)]) && action(f.UPDATE_RULE) === 'RESTRICT' &&
        Number(f.local_ref) === 1 && Object.values(indexes).some(k => k.parts[0] === f.COLUMN_NAME),
      table + ' foreign key ' + f.CONSTRAINT_NAME);
    }
    const types = Object.entries(expected.indexes).filter(([, spec]) => spec.unique)
      .map(([n]) => n + (n === 'PRIMARY' ? ':PRIMARY KEY' : ':UNIQUE'))
      .concat(keys(expected.foreign).map(n => n + ':FOREIGN KEY')).sort();
    check(same(types, t.constraints.map(c => c.CONSTRAINT_NAME + ':' + c.CONSTRAINT_TYPE).sort()),
      table + ' constraint set');
  }
}

export async function metadata(conn) {
  const rows = async (view, fields, tail='') => (await conn.query('SELECT ' + fields +
    ' FROM information_schema.' + view + ' WHERE TABLE_SCHEMA=DATABASE() ' + tail))[0];
  const result = {};
  for (const r of await rows('tables','TABLE_NAME, ENGINE, TABLE_COLLATION','ORDER BY TABLE_NAME')) {
    check(/^[a-z_]+$/.test(r.TABLE_NAME) && r.ENGINE === 'InnoDB','unexpected object');
    result[r.TABLE_NAME] = {engine:r.ENGINE, collation:r.TABLE_COLLATION, columns:[], statistics:[], foreign:[], constraints:[]};
  }
  const groups = [
    ['columns','columns','COLUMN_NAME,ORDINAL_POSITION,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA,CHARACTER_SET_NAME,COLLATION_NAME,GENERATION_EXPRESSION,COLUMN_COMMENT,COLUMN_KEY','ORDINAL_POSITION'],
    ['statistics','statistics','INDEX_NAME,NON_UNIQUE,SEQ_IN_INDEX,COLUMN_NAME,COLLATION,SUB_PART,INDEX_TYPE,IS_VISIBLE,EXPRESSION','INDEX_NAME,SEQ_IN_INDEX'],
    ['constraints','table_constraints','CONSTRAINT_NAME,CONSTRAINT_TYPE','CONSTRAINT_NAME']
  ];
  for (const [key,view,fields,order] of groups) {
    for (const r of await rows(view,'TABLE_NAME,'+fields,'ORDER BY TABLE_NAME,'+order)) result[r.TABLE_NAME][key].push(r);
  }
  const [relations] = await conn.query('SELECT k.TABLE_NAME,k.CONSTRAINT_NAME,k.COLUMN_NAME,k.REFERENCED_TABLE_NAME,' +
    'k.REFERENCED_COLUMN_NAME,k.REFERENCED_TABLE_SCHEMA=DATABASE() AS local_ref,r.DELETE_RULE,r.UPDATE_RULE ' +
    'FROM information_schema.key_column_usage k JOIN information_schema.referential_constraints r ' +
    'ON r.CONSTRAINT_SCHEMA=k.TABLE_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME ' +
    'WHERE k.TABLE_SCHEMA=DATABASE() ORDER BY k.TABLE_NAME,k.CONSTRAINT_NAME,k.ORDINAL_POSITION');
  for (const r of relations) result[r.TABLE_NAME].foreign.push(r);
  return result;
}
