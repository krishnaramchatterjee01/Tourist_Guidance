import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture,stamp,hour,now } from './streamFixture.js';
import { copy } from './stage04Double.js';
import { fingerprint } from '../../src/cache/controlled/safety.js';
import { retention } from '../../src/cache/controlled/retention.js';
import { target } from '../../src/cache/controlled/session.js';
import { cleanupOutboxAndHandoffArtifacts } from '../../src/cache/invalidationOutbox.js';

function scenario(ack=true,age=168*hour) {
  const f=fixture(),{db,independent,safety}=f;
  db.state.cleanup_enabled=1;
  f.o=f.add('18446744073709551600',age);
  if(ack)f.ack(f.o);
  f.seal();
  f.hours=168;
  independent.cleanup=()=>({enabled:true,id:f.boundary.id,target,version:db.state.v,hours:f.hours});
  independent.authorizePurge=plan=>({...plan[0],reference:'approved',plan:fingerprint(plan)});
  independent.preparePurge=async (a,p)=>{f.intent={a,p};return true};
  independent.confirmPurge=()=>{f.seal();return true};
  f.write=(tx,sql,args,ok)=>{
    if(sql.startsWith('INSERT INTO cache_invalidation_purges')){
      const [t,id,digest,version,ref,time]=args;
      assert.ok(t===target && tx.commits.some(c=>c.outbox_id===id && c.event_digest.equals(digest)));
      assert.ok(f.intent.p.some(p=>p.id===id));
      tx.purges.push({target_database:Buffer.from(t),outbox_id:id,event_digest:digest,membership_version:version,
        authorization_ref:Buffer.from(ref),purged_at:time});
      return ok(1);
    }
    if(sql.startsWith('DELETE FROM cache_invalidation_consumer_acks')){
      const [t,id,digest]=args,prior=tx.consumer_acks.length;
      assert.ok(tx.purges.some(p=>p.outbox_id===id));
      tx.consumer_acks=tx.consumer_acks.filter(a=>a.target_database.toString()!==t || a.outbox_id!==id || !a.event_digest.equals(digest));
      return ok(prior-tx.consumer_acks.length);
    }
    if(sql.startsWith('DELETE FROM cache_invalidation_outbox')){
      const [id,t,event,digest,published,expiry]=args,prior=tx.outbox.length;
      assert.ok(sql.endsWith('LIMIT 1') && !tx.consumer_acks.some(a=>a.outbox_id===id));
      tx.outbox=tx.outbox.filter(r=>r.id!==id || t!==r.target_database || r.event_id!==event || r.event_digest!==digest ||
        r.published_at!==published || r.expires_at!==expiry);
      return ok(f.short?0:prior-tx.outbox.length);
    }
  };
  f.clean=retention({writer:f.role('cleanup'),safety,independent,limit:2});
  f.execute=()=>f.clean({dryRun:false});
  return f;
}
const blocked=async f=>{
  assert.deepEqual((await f.execute()).deleted,[]);
  assert.equal(f.db.outbox.length,1);
  assert.deepEqual(f.errors,[]);
};
const held=async f=>{
  await assert.rejects(f.execute(),/HOLD/);
  assert.equal(f.db.state.integrity_hold,1);
  assert.equal(f.db.state.cleanup_enabled,0);
  assert.equal(f.db.outbox.length,1);
  assert.equal(f.notes.length,1);
  assert.deepEqual(f.errors,[]);
};

test('IX-09-01 one missing ACK of two',async()=>{
  const f=scenario();f.addMember('B');f.seal();await blocked(f);
});
test('IX-09-02 all ACKs before minimum',()=>blocked(scenario(true,100*hour)));
test('IX-09-03 exact cutoff and one millisecond either side',async()=>{
  for(const d of [-1,0,1]){
    const f=scenario(true,168*hour+d);
    const r=await f.execute();
    assert.equal(r.deleted.length,Number(d>=0));
    assert.equal(f.db.commits.length,1);
    assert.equal(f.db.purges.length,Number(d>=0));
    assert.equal(f.db.consumer_acks.length,Number(d<0));
    if (d>=0) assert.equal((await f.safety.inspect()).live,0);
  }
});
test('IX-09-04 respect longer age and non-null expiry independently',async()=>{
  const f=scenario();f.hours=240;await blocked(f);
  for(const expires_at of [null,stamp(now+1)]){
    const g=scenario();g.o.expires_at=expires_at;await blocked(g);
  }
});
test('IX-09-05 lease expiry cannot release missing ACK',async()=>{
  const f=scenario(false);f.at+=5000;await blocked(f);
});
test('IX-09-06 registering and offline members both retain',async()=>{
  for(const status of ['REGISTERING','OFFLINE']){
    const f=scenario();f.addMember('B','1',status);f.seal();await blocked(f);
  }
});
test('IX-09-07 audited release and independent re-registration',async()=>{
  const f=scenario(),m=f.db.members[0];
  f.addMember('B');f.ack(f.o,f.db.members[1]);
  f.transition(m,'RETIRE');
  Object.assign(m,{retired_at:stamp(),owner_token_hash:null,lease_expires_at:null,lifecycle:'RETIRED'});
  f.db.state.n='1';f.seal();
  assert.equal((await f.clean()).eligible.length,1);
  f.addMember('A','2');f.seal();await blocked(f);
  const g=scenario();g.db.members[0].lifecycle='RETIRED';await held(g);
});
test('IX-09-08 registration invalidates a prior eligibility result',async()=>{
  const f=scenario();assert.equal((await f.clean()).eligible.length,1);
  f.addMember('B','1','REGISTERING');f.seal();await blocked(f);
});
test('IX-09-09 serialized cleaner interleaving cannot delete twice',async()=>{
  const f=scenario();
  const results=await Promise.all([f.execute(),f.execute()]);
  assert.equal(results.flatMap(r=>r.deleted).length,1);
  assert.equal(f.db.purges.length,1);
});
test('IX-09-10 ACK between decisions requires fresh locked eligibility',async()=>{
  const f=scenario(false);await blocked(f);f.ack(f.db.outbox[0]);
  assert.equal((await f.execute()).deleted.length,1);
  assert.ok(f.log.some(sql=>sql.startsWith('SELECT * FROM cache_invalidation_outbox ') && sql.endsWith('FOR UPDATE')));
  assert.ok(f.log.some(sql=>sql.includes('consumer_acks WHERE') && sql.endsWith('FOR SHARE')));
});
test('IX-09-11 missing receipt and wrong digest',async()=>{
  await blocked(scenario(false));
  const f=scenario();f.db.consumer_acks[0].event_digest.fill(0);await held(f);
});
test('IX-09-12 missing commit or inconsistent roster latches freeze',async()=>{
  const f=scenario();f.db.commits=[];await held(f);
  const g=scenario();g.db.state.n='2';await held(g);
});
const protectedRows=({outbox,consumer_acks,purges,commits})=>({outbox,consumer_acks,purges,commits});
const writes=['INSERT INTO cache_invalidation_purges','DELETE FROM cache_invalidation_consumer_acks','DELETE FROM cache_invalidation_outbox'];
for(const fail of [...writes,null]){
  test('IX-09-13 atomic rollback on '+(fail??'short event delete'),async()=>{
    const f=scenario(),before=copy(protectedRows(f.db));
    f.fail=fail;f.short=!fail;await held(f);
    const attempted=f.log.filter(sql=>/^(INSERT|DELETE) /.test(sql));
    const expected=fail?writes.slice(0,writes.indexOf(fail)+1):writes;
    assert.deepEqual(attempted.map(sql=>writes.find(prefix=>sql.startsWith(prefix))),expected);
    assert.equal(f.log[f.log.indexOf(attempted.at(-1))+1],'ROLLBACK');
    assert.deepEqual(protectedRows(f.db),before);
    assert.equal(f.db.consumer_acks.length,1);assert.equal(f.db.purges.length,0);
    assert.ok(f.log.indexOf('ROLLBACK')<f.log.findIndex(s=>s.startsWith('UPDATE')));
  });
}
test('IX-09-14 pending, quarantined, foreign and ambiguous records are protected',async()=>{
  for(const status of ['pending','failed_permanent','foreign_ignored','acknowledged']){
    const f=scenario();f.o.delivery_status=status;await blocked(f);
  }
  const f=scenario();f.o.target_database='elsewhere';await held(f);
  const g=scenario();g.book.event(g.o.id).disposition='unknown';await blocked(g);
});
test('IX-09-15 empty or unknown roster cannot authorize cleanup',async()=>{
  const f=scenario();f.db.state.n='0';await blocked(f);
  const g=scenario();delete g.book.roster;await held(g);
});
test('IX-09-15 empty roster blocks deletion even with cleanup enabled',async()=>{
  const f=scenario(false);
  f.db.members=[];f.db.audit=[];f.db.state.n='0';f.db.state.v='0';f.seal();
  assert.equal((await f.execute()).reason,'STATE');
  assert.equal(f.db.outbox.length,1);
  assert.equal(f.db.purges.length,0);
  assert.equal(f.intent,undefined);
  assert.ok(!f.log.some(sql=>/^(INSERT|DELETE) /.test(sql)));
});
test('IX-09-15 unavailable independent roster blocks an otherwise eligible purge',async()=>{
  const f=scenario(),before=copy(protectedRows(f.db));
  assert.deepEqual((await f.clean()).eligible,[f.o.id]);
  let requests=0;
  f.independent.book=async()=>{requests++;throw Error('signed evidence unavailable')};
  await held(f);
  assert.equal(requests,1);
  assert.equal(f.intent,undefined);
  assert.ok(f.log.includes('ROLLBACK'));
  assert.ok(!f.log.some(sql=>/^(INSERT|DELETE) /.test(sql)));
  assert.deepEqual(protectedRows(f.db),before);
  await assert.rejects(f.execute(),/STOPPED/);
});
test('IX-09-16 preview and execution share bounded selection',async()=>{
  const f=scenario();f.ack(f.add('2'));f.ack(f.add('3'));f.seal();
  const preview=await f.clean();
  assert.deepEqual(preview.eligible,['2','3']);
  assert.equal(f.intent,undefined);
  assert.deepEqual((await f.execute()).deleted,preview.eligible);
  assert.equal(f.db.outbox.length,1);
});
test('IX-09-17 capacity exhaustion and missing telemetry',async()=>{
  const f=scenario();f.sample.used=90;await blocked(f);
  const g=scenario();g.sample=null;await blocked(g);
});
test('B16 no automatic retry after lost commit, keep independent intent',async()=>{
  const f=scenario();f.lost='cleanup';
  await assert.rejects(f.execute(),/OUTCOME_UNKNOWN/);
  assert.ok(f.intent);assert.equal(f.db.purges.length,1);
  assert.equal(f.db.state.integrity_hold,1);
  await assert.rejects(f.execute(),/STOPPED/);
});
test('B16 legacy override and checkpoint cannot bypass protected identity',async()=>{
  const db={query:async()=>[[{db:target,foundation:1}]]};
  for(const targetDatabase of [target,target.toUpperCase(),null,'other'])
    await assert.rejects(cleanupOutboxAndHandoffArtifacts(db,{targetDatabase,allowUnverifiedTimeRetention:true}),/PROTECTED/);
  assert.throws(()=>retention(),/DISABLED/);
});
test('IX-09-03 binary DATETIME(3) whole seconds retain the exact cutoff and approved identity',async()=>{
  const f=scenario();
  for (const r of [f.db.state,f.o,f.db.consumer_acks[0],f.db.audit[0]]) {
    for(const name of Object.keys(r)) if(name.endsWith('_at') && r[name]?.endsWith('.000')) r[name]=r[name].slice(0,-4);
  }
  assert.deepEqual((await f.execute()).deleted,[f.o.id]);
  const g=scenario();g.o.published_at=g.o.published_at.slice(0,-1);
  await held(g);
});
