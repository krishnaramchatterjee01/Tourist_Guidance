import test from 'node:test';
import assert from 'node:assert/strict';
import { activation,cleanupPolicy } from '../../src/cache/controlled/activation.js';
import { fixture } from './streamFixture.js';
import { target } from '../../src/cache/controlled/session.js';

function setup(){
  const f=fixture(), {db,independent,safety}=f;
  f.add('18446744073709551601');
  db.commits[0].evidence_source='BASELINE';
  f.seal();db.commits.length=0;
  Object.assign(f.boundary,{version:db.state.v,root:f.book.root,count:1});
  db.state.activated_at=null;db.state.activation_id=null;
  f.ready={schema:true,history:true,backup:true,roster:true,quiesced:true,drained:true,protectedWriters:true,roles:true,healthy:true};
  independent.cutover=()=>f.ready;
  independent.confirmCutover=()=>f.ready.drained;
  independent.cleanup=()=>({target,id:f.boundary.id,version:db.state.v,enabled:f.approved});
  f.write=(tx,sql,a,ok)=>{
    if(sql.startsWith('INSERT INTO cache_invalidation_commits')){
      assert.ok(sql.includes("'BASELINE'"));
      tx.commits.push({target_database:Buffer.from(a[0]),outbox_id:a[1],operation_id:a[2],
        operation_type:a[3],event_id:a[4],event_digest:a[5],evidence_source:'BASELINE'});
      return ok(1);
    }
    if(sql.includes(' SET activation_id=')){
      Object.assign(tx.state,{activation_id:a[0],activated_at:a[1]});
      return ok(1);
    }
    if(sql.includes(' SET cleanup_enabled=')){
      tx.state.cleanup_enabled=Number(sql.includes('SET cleanup_enabled=1'));
      return ok(1);
    }
  };
  const service=activation({writer:f.role('activate'),monitor:f.role('monitor'),independent,safety});
  return {...f, ...service, f};
}
test('B14 explicit activation, independent approval, serialized duplicate and conflicting IDs',async()=>{
  assert.throws(()=>activation(),/DISABLED/);
  const {activate,f,db,boundary}=setup();
  assert.equal(f.connections,0);
  assert.equal((await activate({...boundary,id:'f'.repeat(32)})).status,'DENIED');
  const pair=await Promise.all([activate(boundary),activate(boundary)]);
  assert.deepEqual(pair.map(p=>p.duplicate),[false,true]);
  assert.equal(db.commits.length,1);
  assert.equal(db.state.cleanup_enabled,0);
  assert.deepEqual(f.errors,[]);
  f.boundary={...boundary,id:'b'.repeat(32)};
  assert.equal((await activate(f.boundary)).status,'DENIED');
  assert.equal(db.state.activation_id.toString('hex'),boundary.id);
});
test('B14 missing prerequisites, old transactions, changed roster and capacity',async()=>{
  for(const key of Object.keys(setup().ready)){
    const {activate,boundary,ready,db}=setup();ready[key]=false;
    assert.equal((await activate(boundary)).status,'DENIED');
    assert.equal(db.commits.length,0);
  }
  for(const mutate of [f=>f.db.state.integrity_hold=1,f=>f.db.state.n='0',f=>f.db.state.v='2',
    f=>f.sample.used=90,f=>f.sample.at=0,f=>f.book.root='0'.repeat(64)]){
    const {activate,boundary,f}=setup();mutate(f);
    assert.equal((await activate(boundary)).status,'DENIED');
    assert.equal(f.db.state.activation_id,null);
  }
});
test('B14 baseline rollback and independent latched hold after failed activation',async()=>{
  const {f,activate,db,boundary}=setup();
  f.fail='UPDATE cache_invalidation_retention_state SET activation_id';
  await assert.rejects(activate(boundary),/HOLD/);
  assert.equal(db.state.integrity_hold,1);
  assert.equal(db.commits.length,0);
  assert.equal(db.state.activation_id,null);
});
test('B14 uncertain activation reconciles without replay or enabling cleanup',async()=>{
  const {f,activate,resolve,db,boundary}=setup();
  assert.equal((await resolve(boundary)).status,'OUTCOME_UNKNOWN');
  f.lost='activate';
  assert.equal((await activate(boundary)).status,'CONFIRMED_COMMITTED');
  assert.equal(db.commits.length,1);
  assert.equal(db.state.cleanup_enabled,0);
});
test('B14 late lower commit and new registration owe the entire retained set',async()=>{
  const {f,activate,db,boundary}=setup();
  assert.equal((await activate(boundary)).status,'CONFIRMED_COMMITTED');
  f.add('1');
  f.addMember('B','1','REGISTERING');
  f.seal();
  const r=await f.safety.inspect();
  assert.equal(r.outstanding,4);
  assert.ok(r.consumers.every(m=>m.missing===2));
  const policy=cleanupPolicy({writer:f.role('enable'),independent:f.independent,safety:f.safety});
  assert.equal(await policy(true),false);
  f.approved=true;
  assert.equal(await policy(true),true);
  await policy(false);
  assert.equal(db.state.cleanup_enabled,0);
});
test('B14 duplicate after roster and event growth verifies the original sealed subset',async()=>{
  const {f,activate,boundary,db}=setup();
  await activate(boundary);
  f.add('2');
  f.addMember('B','1','REGISTERING');
  f.seal();
  f.book.event('18446744073709551601').atBoundary=true;
  const again=await activate(boundary);
  assert.equal(again.status,'CONFIRMED_COMMITTED');
  assert.equal(again.duplicate,true);
  assert.equal(db.commits.length,2);
  assert.equal(db.state.integrity_hold,0);
  f.book.event('2').atBoundary=true;
  await assert.rejects(activate(boundary),/HOLD/);
  assert.equal(db.state.integrity_hold,1);
});
