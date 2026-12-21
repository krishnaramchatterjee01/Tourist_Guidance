import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { fixture,hour } from './streamFixture.js';
import { target } from '../../src/cache/controlled/session.js';
import { delivery,verifyRecovery } from '../../src/cache/controlled/delivery.js';
import { unresolved } from '../../src/cache/controlled/reconcile.js';

function situation() {
  const f=fixture();
  const owner={consumerId:'A',generation:'1',epoch:'1',target,capability:randomBytes(32).toString('hex')};
  const expected={...owner},order=[];
  const options={owner,reader:f.role('delivery'),safety:f.safety,independent:f.independent,limit:1,
    current:()=>!f.fenced,
    cache:{clear({markKilled}){assert.equal(markKilled,true);order.push('clear');return 1},setRecoveryDegraded(){order.push('bypass')}},
    persist:async()=>{order.push('persist');return !f.noPersist},
    checkpoint:async()=>{order.push('checkpoint');return !f.noCheckpoint},
    send:async r=>{
      if(f.wrongCertificate || !Object.keys(expected).every(k=>r[k]===expected[k]))return {ok:false};
      if(r.action==='HEARTBEAT'){f.fenced=f.loseOwnership;return {ok:true,result:{epoch:expected.epoch}}}
      assert.equal(r.action,'ACK');
      const o=f.db.outbox.find(x=>x.id===r.receipt.outboxId);
      assert.equal(r.receipt.digest,o.event_digest);
      assert.equal(r.receipt.eventId,o.event_id);
      assert.deepEqual(order.slice(-2),['clear','persist']);
      order.push('ACK');f.ack(o);
      return {ok:true,result:{outboxId:o.id}};
    }};
  f.independent.quarantine=d=>{f.quarantine=d;return true};
  f.independent.recovery=()=>({...f.book,verifiedBackup:true,verifiedJournal:true,id:f.boundary.id,version:f.db.state.v});
  return {f,options,expected,owner,order,worker:delivery(options)};
}

for(const [n,days] of [[1,8],[2,30],[3,365]])test('IX-10-0'+n+' controlled downtime '+days+' days',async()=>{
  const {f,worker,options}=situation();
  for(const id of ['1','2','3'])f.add(id,days*24*hour);
  f.seal();
  for(let i=0;i<4;i++)await worker.poll({forward:'3'});
  assert.equal(f.db.consumer_acks.length,3);
  assert.ok((await verifyRecovery(options)).covered);
  assert.deepEqual(f.errors,[]);
});
for(const [id,gap] of [['04','1'],['05','99'],['06',null]])test('IX-10-'+id+' lower commit and retired gap '+gap,async()=>{
  const {f,worker}=situation();
  f.add('8');f.seal();
  if(id==='06'){const empty=situation();assert.deepEqual((await empty.worker.poll()).acknowledged,[])}
  await worker.poll();
  f.add('2',365*24*hour);f.seal();
  assert.deepEqual((await worker.poll({forward:'8',gap})).acknowledged,['2']);
});
test('IX-10-07 sustained writes cannot starve a lower ID',async()=>{
  const {worker,f}=situation();
  f.add('5');f.add('9');f.seal();
  await worker.poll({forward:'100',gap:'100'});
  f.add('1');
  for(let i=10;i<17;i++){
    f.add(String(i));f.seal();
    await worker.poll({forward:String(i-1),gap:'100'});
  }
  assert.ok(f.db.consumer_acks.some(x=>x.outbox_id==='1'));
});
for(const [id,flag] of [['08','loseOwnership'],['09','noPersist'],['10','noCheckpoint']])
test('IX-10-'+id+' interrupted processing '+flag,async()=>{
  const {worker,f,options,order}=situation();f.add();f.seal();
  f[flag]=true;
  await assert.rejects(worker.poll(),/UNCONFIRMED/);
  assert.equal(f.db.consumer_acks.length,id==='10'?1:0);
  f[flag]=false;f.fenced=false;
  await delivery(options).poll();
  assert.equal(f.db.consumer_acks.length,1);
  assert.equal(order.filter(x=>x==='ACK').length,1);
  if(id==='09')assert.equal(order.filter(x=>x==='persist').length,2);
});
test('IX-10-11 missing or corrupt checkpoint is only a hint',async()=>{
  const {worker,f,options}=situation();f.add();f.add('2');f.seal();
  await worker.poll({gap:'NaN',forward:'-1'});
  const next=delivery(options);await next.poll(null);await next.poll();
  assert.equal(f.db.consumer_acks.length,2);
});
test('IX-10-12 takeover keeps obligations and rejects the previous epoch',async()=>{
  const {worker,f,expected,options}=situation();f.add();f.seal();
  expected.epoch='2';f.db.members[0].owner_epoch='2';
  await assert.rejects(worker.poll(),/UNCONFIRMED/);
  assert.equal(f.db.consumer_acks.length,0);
  await delivery({...options,owner:expected}).poll();
  assert.equal(f.db.consumer_acks[0].owner_epoch,'2');
});
test('IX-10-13 reject wrong authenticated identity, generation, epoch and capability',async()=>{
  for(const field of ['wrongCertificate','generation','epoch','capability']){
    const {worker,f,expected}=situation();f.add();f.seal();
    if(field==='wrongCertificate')f.wrongCertificate=true;
    else expected[field]='2';
    await assert.rejects(worker.poll(),/UNCONFIRMED/);
    assert.equal(f.db.consumer_acks.length,0);
  }
});
test('IX-10-14 unsigned keys preserve exact adjacent identities',async()=>{
  const {worker,f}=situation();
  const ids=['9007199254740992','9007199254740993','18446744073709551614','18446744073709551615'];
  ids.forEach(id=>f.add(id));f.seal();
  for(const id of ids)assert.deepEqual((await worker.poll()).acknowledged,[id]);
  assert.deepEqual(f.db.consumer_acks.map(x=>x.outbox_id),ids);
  assert.deepEqual(f.db.consumer_acks.map(x=>x.event_digest),f.db.commits.map(x=>x.event_digest));
});
for(const id of ['15','16'])test('IX-10-'+id+' missing interior live row or orphan disposition',async()=>{
  const {worker,f}=situation();f.add();f.add('2');f.add('3');f.seal();
  if(id==='15')f.db.outbox.splice(1,1);
  else f.db.purges.push({...f.db.commits[0],outbox_id:'4'});
  await assert.rejects(worker.poll({forward:id==='15'?'1':'3'}),/UNCONFIRMED/);
  assert.equal(f.db.state.integrity_hold,1);
  assert.equal(f.notes.length,1);
});
test('IX-10-17 missing evidence never proves rollback or authorizes dispatch',()=>{
  const r=unresolved('probe','NO_POSITIVE_EVIDENCE');
  assert.equal(r.outcome,'OUTCOME_UNKNOWN');
  assert.equal(r.retryAllowed,false);
  assert.equal(r.dispatchResult,null);
});
test('IX-10-18 quarantine stays outstanding through repair and replay',async()=>{
  const {worker,f}=situation();const row=f.add();
  row.delivery_status='failed_permanent';f.seal();
  await worker.poll();
  assert.deepEqual(f.quarantine.ids,['1']);
  assert.equal(f.db.consumer_acks.length,0);
  row.delivery_status='pending';
  await worker.poll();
  assert.equal(f.db.consumer_acks.length,1);
});
test('IX-10-19 independently checked backup and journal continuity',async()=>{
  const {options,f}=situation();
  f.add();f.seal();
  const snapshot=await f.independent.recovery();
  f.independent.recovery=()=>snapshot;
  assert.equal((await verifyRecovery(options)).covered,false);
  f.db.outbox=[];f.db.commits=[];
  await assert.rejects(verifyRecovery(options),/HOLD/);
  assert.equal(f.notes.length,1);
});
test('B15 independent quarantine or uncertain producer status forbids ACK even when published',async()=>{
  for(const flags of [{quarantined:true},{disposition:'unknown'}]){
    const {worker,f}=situation();f.add();f.seal();Object.assign(f.book.event('1'),flags);
    assert.deepEqual((await worker.poll()).quarantined,['1']);
    assert.equal(f.db.consumer_acks.length,0);
  }
});
test('IX-10-07 one failing first item cannot starve the rest of a short page',async()=>{
  const {f,options,order}=situation();
  f.add('1');f.add('2');f.seal();
  const worker=delivery({...options,limit:32,persist:async r=>{
    order.push('persist');
    return r.outboxId!=='1';
  }});
  await assert.rejects(worker.poll(),/UNCONFIRMED/);
  assert.equal(f.db.consumer_acks.length,0);
  // No forward or gap hints. A failed event is still owed on every wrap.
  await assert.rejects(worker.poll(),/UNCONFIRMED/);
  assert.deepEqual(f.db.consumer_acks.map(r=>r.outbox_id),['2']);
  await assert.rejects(worker.poll(),/UNCONFIRMED/);
  assert.equal(f.db.consumer_acks.length,1);
});
test('IX-10-07 a failing hint cannot stall a cycle on already acknowledged rows',async()=>{
  const {f,options,order}=situation();
  f.ack(f.add('1'));f.add('2');f.add('3');f.seal();
  const worker=delivery({...options,persist:async r=>{
    order.push('persist');
    return r.outboxId!=='3';
  }});
  await assert.rejects(worker.poll({forward:'2'}),/UNCONFIRMED/);
  await assert.rejects(worker.poll({forward:'2'}),/UNCONFIRMED/);
  assert.deepEqual(f.db.consumer_acks.map(r=>r.outbox_id),['1','2']);
});
