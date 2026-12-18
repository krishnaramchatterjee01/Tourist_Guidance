import test from 'node:test';
import assert from 'node:assert/strict';
import { approved011 } from '../../database/stage04/foundation011.js';
import { stage04History } from '../../database/stage04/urlEvolution.js';
import { schema } from '../../database/stage04/disposable.js';
import { expectedInspection, foundationNames, interruptionPoint, nextWrite, verifyBoundary, reconcileInstallerWrite }
  from '../support/stage04InstallerRecovery.js';

const { definitions } = approved011();
const table = (ddl,rows=[]) => ({ddl,rows});
const history = n => table('tracking-'+n,stage04History.slice(0,n).map((version,i) =>
  ({id:i+1,version,applied_at:'2026-01-01 00:00:00'})));
const pre = { schema_migrations: history(11), states: table('states',[{id:1}]) };
const reference = {...pre,schema_migrations:history(12)};
for (const [i,name] of foundationNames.entries()) reference[name] = table(definitions[i]);
const state = {target_database:Buffer.from(schema),singleton:1,cleanup_enabled:0,integrity_hold:1,
  membership_version:'0',protected_count:'0',activation_id:null,activated_at:null};
reference[foundationNames[0]].rows = [state];

test('each DDL prefix is exact and permits only its next pinned statement',()=>{
  const actual={...pre};
  for (let i=0;i<6;i++) {
    verifyBoundary(pre,reference,actual,i);
    assert.equal(nextWrite(i,'query',definitions[i]),foundationNames[i]);
    assert.throws(()=>nextWrite(i,'query',definitions[(i+1)%6]));
    actual[foundationNames[i]]=table(definitions[i]);
    assert.deepEqual(expectedInspection(i+1),{phase:'partial',count:i+1,initialized:false});
  }
  verifyBoundary(pre,reference,actual,6);
  assert.throws(()=>verifyBoundary(pre,reference,{...actual,unexpected:table('extra')},6));
  delete actual[foundationNames[1]];
  assert.throws(()=>verifyBoundary(pre,reference,actual,6));
});

test('only the pristine singleton and exactly one genuine history completion are accepted',()=>{
  const init='INSERT INTO cache_invalidation_retention_state (target_database) VALUES (?)';
  const record='INSERT INTO schema_migrations (version) VALUES (?)';
  assert.equal(nextWrite(6,'execute',init,[schema]),'initialize');
  assert.throws(()=>nextWrite(6,'execute',init,['wrong']));
  assert.equal(nextWrite(7,'execute',record,[stage04History[11]]),'record');
  assert.throws(()=>nextWrite(7,'execute',record,[stage04History[10]]));
  assert.throws(()=>nextWrite(8,'execute',record,[stage04History[11]]));
  const ready={...reference,schema_migrations:history(11)};
  verifyBoundary(pre,reference,ready,7);
  verifyBoundary(pre,reference,reference,8);
  const changed={...ready,[foundationNames[0]]:table(definitions[0],[{...state,integrity_hold:0}])};
  assert.throws(()=>verifyBoundary(pre,reference,changed,7));
  assert.throws(()=>verifyBoundary(pre,reference,ready,8));
});

test('changed historical rows, structure, order and unexpected data fail closed',()=>{
  for(const edit of [
    a=>a.schema_migrations.rows.reverse(),
    a=>{a.schema_migrations.rows[1].applied_at='2026-01-01 00:01:00';},
    a=>{a[foundationNames[3]].ddl+=' EXTRA';},
    a=>a[foundationNames[1]].rows.push({id:1}),
    a=>a.states.rows.pop()
  ]) {
    const a={...reference,schema_migrations:history(12),states:table('states',[{id:1}])};
    for(const name of foundationNames.slice(1)) a[name]=table(reference[name].ddl);
    edit(a);
    assert.throws(()=>verifyBoundary(pre,reference,a,8));
  }
});

test('separate pre-record and eight acknowledged-write boundaries',()=>{
  const labels=Array.from({length:8},(_,i)=>interruptionPoint(i+1).label);
  assert.equal(new Set([...labels,interruptionPoint(7,true).label]).size,9);
  for(const bad of [0,9,1.5,'1',NaN]) assert.throws(()=>interruptionPoint(bad));
  assert.throws(()=>interruptionPoint(6,true));
});

test('missing acknowledgment requires both a fresh inspection and the exact independent image',()=>{
  const ready={...reference,schema_migrations:history(11)};
  const reconcile=(i,image)=>reconcileInstallerWrite(pre,reference,7,i,image);
  assert.equal(reconcile(undefined,reference),'OUTCOME_UNKNOWN');
  assert.equal(reconcile(expectedInspection(7),null),'OUTCOME_UNKNOWN');
  assert.equal(reconcile(expectedInspection(7),ready),'CONFIRMED_NOT_EXECUTED');
  assert.equal(reconcile(expectedInspection(8),reference),'CONFIRMED_COMPLETED');
  assert.throws(()=>reconcile(expectedInspection(8),ready));
  assert.throws(()=>reconcile(expectedInspection(7),reference));
  assert.throws(()=>reconcile(expectedInspection(6),ready),/progress/);
  assert.throws(()=>reconcile(expectedInspection(8),{...reference,states:table('altered')}));
  const first=foundationNames[0];
  const prefix={...pre,[first]:table(reference[first].ddl)};
  assert.equal(reconcileInstallerWrite(pre,reference,0,expectedInspection(1),prefix),'CONFIRMED_COMPLETED');
  assert.throws(()=>reconcileInstallerWrite(pre,reference,8,expectedInspection(8),reference));
});
