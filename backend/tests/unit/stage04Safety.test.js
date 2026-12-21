import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture,now,stamp } from './streamFixture.js';
import { fixture as producerFixture,request } from './stage04Double.js';
import { producer } from '../../src/cache/controlled/producer.js';
import { capacity,syntheticLimits } from '../../src/cache/controlled/safety.js';

test('B13 inclusive thresholds, hysteresis, explicit recovery and freshness',()=>{
  const {sample}=fixture();
  const read=opts=>capacity({...sample,...opts},syntheticLimits,now);
  for(const [used,level] of [[69,'healthy'],[70,'warning'],[84,'warning'],[85,'critical'],[89,'critical'],[90,'suspended']])
    assert.equal(read({used}).level,level);
  assert.equal(read({previous:'warning',used:65}).level,'warning');
  assert.equal(read({previous:'critical',used:81}).level,'critical');
  assert.equal(read({previous:'suspended',used:84}).admit,false);
  assert.equal(read({previous:'suspended',used:85,recoveryApproved:true}).admit,false);
  assert.equal(read({previous:'suspended',used:84,recoveryApproved:true}).admit,true);
  assert.equal(read({at:now-30000}).admit,true);
  for(const invalid of [{used:NaN},{used:101},{drain:-1},{at:now+1},{at:now-30001},{total:0},{growth:Infinity},{previous:null}]){
    assert.equal(read(invalid).clean,false);
    assert.equal(read(invalid).delivery,true);
  }
  assert.equal(capacity(null,syntheticLimits,now).admit,false);
});

test('B13 protected producer cannot use missing, forged, stale, held or suspended admission',async()=>{
  const f=fixture(),db=producerFixture();
  db.state={...f.db.state};db.stamp=stamp();
  const submit=safety=>producer({...db.policy('images'),safety})(request);
  for(const s of [undefined,{admit:async()=>true}])assert.equal((await submit(s)).outcome,'CONFIRMED_ROLLED_BACK');
  for (const at of [now-40000,now]) {
    f.sample.at=at;f.sample.used=at===now?90:60;
    assert.equal((await submit(f.safety)).outcome,'CONFIRMED_ROLLED_BACK');
  }
  f.sample.used=60;db.state.integrity_hold=1;
  assert.equal((await submit(f.safety)).outcome,'CONFIRMED_ROLLED_BACK');
  assert.equal(db.value.writes,0);
  db.state.integrity_hold=0;
  assert.equal((await submit(f.safety)).outcome,'COMMIT_ACKNOWLEDGED');
});

test('B13 healthy telemetry and expired leases count all outstanding obligations',async()=>{
  const f=fixture();f.add();f.addMember('B','1','OFFLINE');f.seal();f.at+=1200;
  const r=await f.safety.inspect();
  assert.equal(r.outstanding,2);
  assert.equal(r.consumers[0].lifecycle,'OFFLINE');
  assert.ok(r.oldestMs>0 && r.capacity.available===40);
  assert.doesNotMatch(JSON.stringify(r),/payload|token|password|capability|goa/i);
  assert.deepEqual(f.errors,[]);
});
test('B13 a drained unactivated stream or an empty roster cannot admit a producer',async()=>{
  for(const state of [{activation_id:null,activated_at:null},{n:'0'},{integrity_hold:1},{v:'2'}]){
    const db=producerFixture();
    db.state=state;
    assert.equal((await producer(db.policy('images'))(request)).outcome,'CONFIRMED_ROLLED_BACK');
    assert.equal(db.value.writes,0);
    assert.equal(db.value.commits.length,0);
  }
});
for(const [what,tamper] of Object.entries({
  audit:f=>f.db.audit.pop(),pin:f=>f.db.members[0].principal_sha256=Buffer.alloc(32),
  digest:f=>f.db.outbox[0].event_digest='f'.repeat(64),version:f=>f.db.state.v='2',
  partial:f=>{f.db.outbox=[];f.db.commits=[];f.db.consumer_acks=[]},
  epoch:f=>f.db.consumer_acks[0].owner_epoch='2',commit:f=>f.db.commits=[],
  orphan:f=>f.db.purges.push({...f.db.commits[0],outbox_id:'2'})
})) test('B13 durable incident on '+what,async()=>{
  const f=fixture();f.ack(f.add());f.seal();tamper(f);
  await assert.rejects(f.safety.inspect(),/HOLD/);
  assert.equal(f.db.state.integrity_hold,1);
  assert.equal(f.db.state.cleanup_enabled,0);
  assert.equal(f.notes.length,1);
  assert.deepEqual(f.errors,[]);
  assert.ok(!f.log.some(sql=>sql.startsWith('DELETE')));
});
test('B13 incident survives rollback, concurrent reporting and channel failure',async()=>{
  const f=fixture();f.db.state.cleanup_enabled=1;
  await Promise.all([f.safety.incident(),f.safety.incident()]);
  assert.equal(f.log.filter(s=>s.startsWith('UPDATE')).length,1);
  assert.equal(f.notes.length,2);
  f.unavailable=true;
  await assert.rejects(f.safety.incident(),/UNCONFIRMED/);
  await assert.rejects(f.safety.inspect(),/STOPPED/);
  assert.equal(f.db.state.integrity_hold,1);
  const other=fixture();other.fail='UPDATE';
  await assert.rejects(other.safety.incident(),/UNCONFIRMED/);
  assert.equal(other.notes.length,1);
  await assert.rejects(other.safety.budget(stamp()),/STOPPED/);
});
