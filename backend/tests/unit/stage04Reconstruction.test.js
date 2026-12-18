import test from 'node:test';
import assert from 'node:assert/strict';
import { boundaries, historicalStep, digest } from '../../database/stage04/historical.js';
import { stage04History } from '../../database/stage04/urlEvolution.js';
import { modelThrough, reconstruct } from '../../database/stage04/reconstruction.js';
import { verifyProfile, schema } from '../../database/stage04/disposable.js';
import { createRecovery, restore, compareCopy, checkDisplayWarnings } from '../../database/stage04/recovery.js';

test('identity, selection and dependency drift stop before opening a session', async () => {
  for (const role of ['root','public_api',undefined]) assert.throws(()=>verifyProfile(role,schema,'sample'));
  for (const db of ['explore_india','explore_india_stage04_disposable_test',null]) {
    assert.throws(()=>verifyProfile('migration',db,'sample'));
  }
  assert.equal(verifyProfile('migration',schema,'sample'),'stage04_migrator');
  for (const id of ['../001','010','011','catalog_url_text_v1.sql',1,'002']) {
    assert.throws(()=>historicalStep(id,[]));
  }
  await assert.rejects(reconstruct(null,null,null,['001']), /exact baseline/);
});

test('all nine pinned steps retain every statement and remove only three reviewed selectors', () => {
  const counts = [6,6,2,1,5,1,1,1,6];
  counts.forEach((n,i)=>{
    const {plan,statements} = historicalStep(stage04History[i].slice(0,3),stage04History.slice(0,i));
    assert.equal(statements.length,n);
    assert.equal(digest(statements.join('')),plan.effectiveSha256);
    assert.equal(plan.originalSha256 !== plan.effectiveSha256,[1,2,3].includes(i));
    assert.doesNotMatch(statements.join(''),/^\s*USE\s+/im);
  });
});

test('literals and comments preserve semicolons and quotes, directives fail closed', () => {
  const sql = "--\n/* test; */ CREATE TABLE IF NOT EXISTS t (id INT, c VARCHAR(80) DEFAULT 'a;it''s');";
  assert.deepEqual(boundaries(sql+sql),[sql,sql]);
  for (const bad of ['USE other;', 'CREATE DATABASE x;', 'DROP DATABASE x;', '/*! SET x=1 */',
    'DELIMITER $$\n', 'ALTER TABLE other.t ADD x INT;', 'INSERT INTO t VALUES (1);', '/*']) {
    assert.throws(()=>boundaries(bad+sql), /MIGRATION_POLICY/);
  }
});

test('source model includes column positions, FK changes and ordered indexes', () => {
  const model = modelThrough(9);
  assert.equal(Object.keys(model).length,16);
  assert.equal(model.tourist_places.columns[19].name,'image_url');
  assert.equal(model.districts.columns[10].name,'image_url');
  assert.equal(model.states.indexes.idx_states_slug,undefined);
  assert.equal(model.states.indexes.slug.unique,true);
  assert.equal(model.tourist_places.indexes.idx_places_district_list.parts[1],'is_popular DESC');
  assert.equal(model.accommodations.foreign.fk_acc_state.at(-1),'RESTRICT');
  assert.equal(model.images.columns.find(c=>c.name==='license_name').dflt,'CC BY-SA');
  assert.equal(model.images.columns.find(c=>c.name==='is_locked').type,'tinyint(1)');
});

test('no canonical restore and no overwrite of a nonempty recovery schema', async () => {
  const noWrites = {query:async sql=>{assert.match(sql,/^SELECT/);return [[{TABLE_TYPE:'BASE TABLE',TABLE_NAME:'states'}]];}};
  await assert.rejects(createRecovery(noWrites,null,schema),/unapproved/);
  await assert.rejects(restore({},schema,null,noWrites,null),/nonempty/);
  await assert.rejects(restore({},'s04restore05',null,noWrites,null),/nonempty/);
});

test('008 restore allows explicit matching charset but rejects collation, data and object drift',()=>{
  const ddl='  \x60slug\x60 varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
  const copy=ddl.replace(' COLLATE',' CHARACTER SET utf8mb4 COLLATE');
  const original={states:{ddl,rows:[]}};
  const check=(text,rows=[])=>compareCopy(original,{states:{ddl:text,rows}},['states']);
  check(copy);
  assert.throws(()=>check(copy.replace('utf8mb4_unicode_ci','utf8mb4_bin')));
  assert.throws(()=>check(copy,[{id:1}]));
  assert.throws(()=>compareCopy(original,{},['states']));
});

test('display width diagnostics require the exact warning and a matching boolean column',()=>{
  const w={Level:'Warning',Code:1681,Message:'Integer display width is deprecated and will be removed in a future release.'};
  const col='  \x60is_locked\x60 tinyint(1)';
  checkDisplayWarnings(col,1,[w]);
  assert.throws(()=>checkDisplayWarnings(col,1,[{...w,Code:1265}]));
  assert.throws(()=>checkDisplayWarnings('  \x60id\x60 int',1,[w]));
  assert.throws(()=>checkDisplayWarnings(col,2,[w]));
});
