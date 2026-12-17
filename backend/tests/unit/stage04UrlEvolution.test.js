// Synthetic metadata and repository inputs only. No driver, network, dotenv or database fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runMigrations } from '../../database/migrations/migrate.js';
import { manifest, previewTarget } from '../../database/migrations/controlled/migrationPolicy.js';
import {
  classifyUrlColumns, evolution, inspectEvolution, requireHistoryThrough, stage04History,
  verifyEvolutionBytes
} from '../../database/stage04/urlEvolution.js';

const read = name => readFileSync(new URL('../../database/' + name, import.meta.url));
const artifact = read('stage04/catalog_url_text_v1.sql');
const baseline = manifest.slice(0, 9).map(entry => entry.version);
const evolved = [...baseline, 'catalog_url_text_v1.sql'];
const outbox = [...evolved, '010_ctdms_cache_invalidation_outbox.sql'];
const complete = [...outbox, '011_ctdms_consumer_retention.sql'];
const targets = {
  states: ['image_url', 'hero_image_url'],
  districts: ['image_url', 'hero_image_url'],
  tourist_places: ['image_url'],
  collection_items: ['image_url']
};

// Independently derive the original definitions and the effect of 005 on column order.
// This reads the pinned single-line column declarations and never prepares executable SQL.
function historicalRows() {
  const initial = read('migrations/' + baseline[0]).toString();
  const enrichment = read('migrations/' + baseline[4]).toString().replaceAll('\r\n', '\n');
  return Object.entries(targets).flatMap(([table, urls]) => {
    const body = initial.split('CREATE TABLE IF NOT EXISTS ' + table + ' (')[1].split(') ENGINE=')[0];
    const columns = [...body.matchAll(/^  ([a-z_]+) /gm)].map(match => match[1]);
    const additions = enrichment.split('ALTER TABLE ' + table + '\n').at(1)?.split(/^\S/m)[0];
    if (additions) {
      for (const [, name, after] of additions.matchAll(/^  ADD COLUMN (\w+) .* AFTER (\w+)[,;]/gm)) {
        assert.ok(columns.includes(after));
        columns.splice(columns.indexOf(after) + 1, 0, name);
      }
    }
    return urls.map(name => {
      assert.ok(body.includes('\n  ' + name + ' VARCHAR(500),'));
      return {
        TABLE_NAME: table, COLUMN_NAME: name, ORDINAL_POSITION: columns.indexOf(name) + 1,
        IS_NULLABLE: 'YES', COLUMN_DEFAULT: null, CHARACTER_SET_NAME: 'utf8mb4',
        COLLATION_NAME: 'utf8mb4_unicode_ci', COLUMN_TYPE: 'varchar(500)',
        COLUMN_KEY: '', EXTRA: '', GENERATION_EXPRESSION: '', COLUMN_COMMENT: ''
      };
    });
  });
}

const historical = historicalRows();
const compatible = historical.map(row => ({ ...row, COLUMN_TYPE: 'text' }));

test('B04 exact six declarations survive 001 through 009, including reordered columns', () => {
  const initial = read('migrations/' + baseline[0]).toString();
  assert.equal(initial.match(/ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;/g).length, 6);
  assert.equal(classifyUrlColumns(historical), 'historical');
  assert.equal(classifyUrlColumns(compatible.toReversed()), 'compatible');
});

test('B04 class B is excluded from automatic inspection and execution', () => {
  const request = { mode: 'inspect', history: [], target: previewTarget, executionClass: 'A' };
  const plan = runMigrations(request);
  assert.equal(plan.executionAuthorized, false);
  assert.deepEqual(plan.steps.map(step => step.version), baseline);
  assert.equal(evolution.executionClass, 'B');
  for (const mode of ['inspect', 'execute']) {
    assert.throws(() => runMigrations({ ...request, mode, executionClass: 'B' }), /class excluded/);
  }
  assert.throws(() => runMigrations({ ...request, target: {
    ...previewTarget, database: 'explore_india_phase5_test'
  } }), /unapproved/);
});

test('B04 raw digest accepts only the reviewed LF and Windows bytes', () => {
  const lf = artifact.toString().replaceAll('\r\n', '\n');
  assert.equal(verifyEvolutionBytes(Buffer.from(lf)), evolution.gitSha256);
  assert.equal(verifyEvolutionBytes(Buffer.from(lf.replaceAll('\n', '\r\n'))), evolution.checkoutSha256);
  for (const changed of [lf.replace('\n', '\r\n'), lf.replace('TEXT', 'VARCHAR(500)'),
    lf.replace('NULL', 'NOT NULL'), lf + 'USE explore_india;', lf + ' ']) {
    assert.throws(() => verifyEvolutionBytes(Buffer.from(changed)), /digest/);
  }
  assert.throws(() => verifyEvolutionBytes(lf), /raw bytes/);
});

test('B04 exact DDL only widens the six nullable columns, no narrowing or incidental changes', () => {
  const expected = Object.entries(targets).map(([table, urls]) => 'ALTER TABLE ' + table + '\n' +
    urls.map(url => '  MODIFY COLUMN ' + url + ' TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL')
      .join(',\n') + ';').join('\n\n') + '\n';
  assert.equal(artifact.toString().replaceAll('\r\n', '\n'), expected);
});

test('B04 exact history binds the evolution between 009 and 010 with no filename sorting', () => {
  assert.deepEqual(stage04History, complete);
  assert.ok(Object.isFrozen(stage04History) && Object.isFrozen(evolution));
  assert.equal(new Set(complete.map(name => name.toLowerCase())).size, complete.length);
  assert.ok(complete.every(name => name.length <= 100));
  requireHistoryThrough([], null);
  complete.forEach((name, i) => requireHistoryThrough(complete.slice(0, i + 1), name));
  for (const history of [complete.toSorted(), [...baseline, ...complete.slice(-2)],
    [...outbox, evolution.version], [...complete, '012_other.sql'], complete.slice(1),
    complete.with(0, '001_other.sql'), complete.with(4, complete[3]), complete.with(9, 'CATALOG_URL_TEXT_V1.SQL')]) {
    assert.throws(() => requireHistoryThrough(history, complete.at(-1)), /history/);
  }
  assert.throws(() => requireHistoryThrough([], 'missing'), /history/);
  assert.throws(() => requireHistoryThrough(baseline, evolution.version), /history/);
});

test('B04 fresh upgrade requires 009, recorded history requires six TEXT columns', () => {
  assert.equal(inspectEvolution(artifact, baseline, historical).action, 'widen');
  assert.throws(() => inspectEvolution(artifact, baseline.slice(0, 8), historical), /history/);
  for (const history of [evolved, outbox, complete]) {
    assert.throws(() => inspectEvolution(artifact, history, historical), /disagrees/);
    assert.equal(inspectEvolution(artifact, history, compatible).action, 'already-recorded');
  }
});

test('B04 compatible but untracked is observation only, never evidence for 010', () => {
  const result = inspectEvolution(artifact, baseline, compatible);
  assert.equal(result.action, 'compatible-unrecorded');
  assert.equal(baseline.length, 9);
  assert.throws(() => requireHistoryThrough(baseline, evolution.version), /history/);
  assert.throws(() => inspectEvolution(artifact, [...baseline, outbox.at(-1)], compatible), /history/);
});

test('B04 reject partial DDL, missing, extra, duplicate or substituted columns', () => {
  for (let i = 1; i < 6; i++) {
    assert.throws(() => inspectEvolution(artifact, baseline,
      [...compatible.slice(0, i), ...historical.slice(i)]), /partial/);
  }
  for (const rows of [historical.slice(1), [...historical, historical[0]], historical.with(0, historical[1]),
    historical.with(5, { ...historical[5], TABLE_NAME: 'accommodations' })]) {
    assert.throws(() => classifyUrlColumns(rows), /STAGE04_URL/);
  }
});

test('B04 reject type, order, dependency and attribute drift on every column', () => {
  for (const rows of [historical, compatible]) {
    for (const [index, row] of rows.entries()) {
      for (const [key, value] of Object.entries({
        COLUMN_TYPE: 'varchar(499)', COLUMN_NAME: 'map_url', ORDINAL_POSITION: 99,
        IS_NULLABLE: 'NO', COLUMN_DEFAULT: '', CHARACTER_SET_NAME: 'latin1',
        COLLATION_NAME: 'utf8mb4_bin', COLUMN_KEY: 'MUL', EXTRA: 'INVISIBLE',
        GENERATION_EXPRESSION: '1', COLUMN_COMMENT: 'unexpected'
      })) {
        assert.throws(() => classifyUrlColumns(rows.with(index, { ...row, [key]: value })), /STAGE04_URL/);
      }
    }
  }
  assert.throws(() => classifyUrlColumns(historical.map(row => ({ ...row, COLUMN_TYPE: 'longtext' }))), /unsupported/);
});
