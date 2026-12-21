import test from 'node:test';
import assert from 'node:assert/strict';
import { producer, verifiedProducer } from '../../src/cache/controlled/producer.js';
import { reconciler } from '../../src/cache/controlled/reconcile.js';
import { target } from '../../src/cache/controlled/session.js';
import { unsignedParameter } from '../../src/cache/consumerAuthority.js';
import { reconcileOperationOutcome } from '../../src/cache/invalidationOutbox.js';
import { fixture, request, copy } from './stage04Double.js';

function controls(db, extra = {}) {
  const failures = [], incidents = [];
  const inspect = reconciler({ ...db.policy('verify'), incident:async x=>{incidents.push(x);return true;}, ...extra });
  const submit = verifiedProducer({...db.policy('images'),recordFailure:async f=>{failures.push(f);return true;}},inspect);
  return {db,submit,inspect,failures,incidents};
}
async function ready(multi = false) {
  const db = fixture();
  if(multi) db.maps.push({state_slug:'assam',resolved_state_id:2});
  const {proof,session} = await producer(db.policy('images'))(request);
  const expected = {request,operationId:request.id,targetDatabase:target,proof,previousSession:session};
  const ctx = controls(db);
  return {...ctx,expected,read:(overrides={})=>reconcileOperationOutcome(ctx.inspect,{...expected,...overrides})};
}
const unknown = r => {
  assert.equal(r.outcome,'OUTCOME_UNKNOWN');
  assert.equal(r.retryAllowed,false);
};
const discrepancy = r => {
  assert.equal(r.outcome,'INTEGRITY_DISCREPANCY');
  assert.equal(r.committedInDb,null);
  assert.equal(r.retryAllowed,false);
  assert.equal(r.cleanupAllowed,false);
  assert.ok(r.stop);
};

test('B12-T01 durable proof independent of local dispatch',async()=>{
  const {read} = await ready();
  const r = await read();
  assert.equal(r.outcome,'CONFIRMED_COMMITTED');
  assert.equal(r.committedInDb,true);
  assert.equal(r.dispatchResult,null);
});
test('B12-T02 positive rollback from owning transaction only',async()=>{
  const {db,submit} = controls(fixture());
  const r = await submit(request,{rollback:true});
  assert.equal(r.outcome,'CONFIRMED_ROLLED_BACK');
  assert.deepEqual(db.log.at(-1),{cid:r.session,sql:'ROLLBACK'});
  assert.equal(db.value.writes,0);
});
test('B12-T03 verified pre-send rejection before any transaction',async()=>{
  const {db,submit} = controls(fixture());
  db.transport = {ipVerified:false};
  assert.equal((await submit(request)).outcome,'CONFIRMED_NOT_EXECUTED');
  assert.equal(db.log.length,0);
});
test('B12-T04 empty snapshot never proves rollback',async()=>{
  const {db,read} = await ready();
  db.value.live = db.value.commits = [];
  unknown(await read());
});
test('B12-T05 query failure preserves uncertainty',async()=>{
  const {db,read} = await ready();
  db.fail = 'FROM cache_invalidation_commits';
  unknown(await read());
});
test('B12-T06 actual commit in double followed by lost reply and fresh read',async()=>{
  const {db,submit,failures} = controls(fixture());
  const original = db.policy;
  // Withhold only the writer response. A verifier failure would also be unknown.
  const policy = original('images');
  const inspect = reconciler({...original('verify'),incident:async()=>true});
  const run = verifiedProducer({...policy,recordFailure:async f=>{failures.push(f);db.lost=null;return true;}},inspect);
  db.lost='COMMIT';
  const r = await run(request);
  assert.equal(failures[0].phase,'commit');
  assert.equal(r.outcome,'CONFIRMED_COMMITTED');
  assert.equal(db.sessions,2);
  assert.equal(db.value.writes,2);
  assert.equal(db.log.filter(x=>x.sql.startsWith('INSERT INTO cache_invalidation_commits')).length,1);
});
test('B12-T07 rollback response lost remains unknown',async()=>{
  const {db,submit} = controls(fixture());
  db.lost='ROLLBACK';
  unknown(await submit(request,{rollback:true}));
  assert.equal(db.value.writes,0);
});
test('B12-T08 fresh distinct verifier physical identity',async()=>{
  const {db,read} = await ready();
  db.identity={cid:'1'};
  unknown(await read());
  db.identity={account:'wrong'};
  unknown(await read());
  assert.equal(db.sessions,db.closed);
});
test('B12-T09 target identity rejected before reading evidence',async()=>{
  const {db,read} = await ready();
  unknown(await read({targetDatabase:'foreign'}));
  db.identity={db:'foreign'};
  unknown(await read());
  assert.equal(db.log.at(-1).cid,'1');
});
test('B12-T10 each reconciliation starts a fresh consistent snapshot',async()=>{
  const {db,read} = await ready();
  assert.equal((await read()).committedInDb,true);
  db.value.commits=[];
  discrepancy(await read());
  assert.ok(db.log.some(r=>r.sql==='START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'));
  db.identity={isolation:'READ-COMMITTED'};
  unknown(await read());
});
for(const [n,description,corrupt] of [
  ['11','conflicting operation',d=>d.commits[0].operation_id+='x'],
  ['12','changed digest',d=>d.commits[0].event_digest.fill(0)],
  ['15','unexplained missing event',d=>d.live=[]],
  ['16','event without ledger',d=>d.commits=[]],
  ['17','orphan purge',d=>{d.purges.push({oid:d.commits[0].oid});d.live=[];d.commits=[];}]
]) test('B12-T'+n+' '+description,async()=>{
  const {db,read,incidents} = await ready();
  corrupt(db.value);
  const result = await read();
  discrepancy(result);
  assert.ok(result.holdVerified);
  assert.equal(incidents.length,1);
  assert.equal(db.unexpected.length,0);
});
test('B12-T13 multi-scope requires all bindings and matching live records',async()=>{
  const {db,read} = await ready(true);
  assert.equal((await read()).live,2);
  db.value.commits.shift();
  db.value.live.shift();
  discrepancy(await read());
});
test('B12-T14 matched independent synthetic purge, missing approval and double disposition',async()=>{
  const {db,expected,read} = await ready(true);
  const [b] = expected.proof.bindings;
  const a = {target,id:b.id,digest:b.digest,version:'1',reference:'authorized',purgedAt:'2026-01-02 00:00:00.000'};
  const {inspect} = controls(db,{approvedPurges:[a]});
  const [event] = db.value.live.splice(0,1);
  db.value.purges.push({oid:b.id,target_database:Buffer.from(target),event_digest:Buffer.from(b.digest,'hex'),
    version:a.version,authorization_ref:Buffer.from(a.reference),purged_at:a.purgedAt});
  discrepancy(await read());
  const r = await inspect(expected);
  assert.equal(r.outcome,'CONFIRMED_COMMITTED');
  assert.equal(r.purged,1);
  db.value.live.unshift(event);
  discrepancy(await inspect(expected));
});
test('B12-T21 bind across the signed boundary without converting through a JS number',()=>{
  assert.equal(unsignedParameter('9223372036854775807'),'CAST(? AS UNSIGNED)');
  for (const id of ['9223372036854775808','18446744073709551600','18446744073709551615'])
    assert.equal(unsignedParameter(id),'CAST(CAST(? AS CHAR) AS UNSIGNED)');
  for (const invalid of ['0','0001',1,1n,'-1','1.0','18446744073709551616','1) OR 1'])
    assert.throws(()=>unsignedParameter(invalid));
});
test('B12-T14 purge lookup and both identity probes preserve the upper unsigned range',async()=>{
  const db = fixture();
  db.next = 18446744073709551600n;
  const {proof,session} = await producer(db.policy('images'))(request);
  const [b] = proof.bindings;
  const a = {target,id:b.id,digest:b.digest,version:'1',reference:'approved',purgedAt:'2026-01-02 00:00:00.000'};
  const {inspect} = controls(db,{approvedPurges:[a]});
  db.value.live = [];
  db.value.purges.push({oid:b.id,target_database:Buffer.from(target),event_digest:Buffer.from(b.digest,'hex'),
    version:a.version,authorization_ref:Buffer.from(a.reference),purged_at:a.purgedAt});
  const expected = {request,operationId:request.id,targetDatabase:target,proof,previousSession:session};
  const start = db.log.length;
  const result = await inspect(expected);
  assert.equal(result.outcome,'CONFIRMED_COMMITTED');
  assert.equal(result.purged,1);
  const lookups = db.log.slice(start).filter(r=>r.sql.includes(' IN ('));
  assert.equal(lookups.length,3);
  for (const {sql} of lookups) assert.ok(sql.includes('id IN (CAST(CAST(? AS CHAR) AS UNSIGNED))'));
  db.value.purges[0].oid = '9223372036854775807';
  discrepancy(await inspect(expected));
});
test('B12-T18 no replay when both COMMIT and verifier responses uncertain',async()=>{
  const {db,submit} = controls(fixture());
  db.lost='COMMIT';
  unknown(await submit(request));
  assert.equal(db.value.writes,2);
  assert.equal(db.sessions,2);
});
test('B12-T19 confirmed retry has no second business effect',async()=>{
  const {db,submit} = controls(fixture());
  assert.ok((await submit(request)).committedInDb);
  const before = copy(db.value);
  assert.equal((await submit(request)).duplicate,true);
  assert.deepEqual(db.value,before);
});
test('B12-T20 two readers never share a session',async()=>{
  const {read,db} = await ready();
  const [a,b] = await Promise.all([read(),read()]);
  assert.equal(a.committedInDb,true);
  assert.deepEqual(a,b);
  assert.equal(db.sessions,3);
  assert.equal(db.closed,3);
});
test('B12-T21 adjacent high IDs never compare equal',async()=>{
  const {read,db} = await ready();
  db.value.live[0].oid='9007199254740992';
  discrepancy(await read());
});
test('B12-T22 missing freeze confirmation blocks success and cleanup',async()=>{
  const {db,read} = await ready();
  db.state = {integrity_hold:0};
  db.value.live=[];
  const result = await read();
  discrepancy(result);
  assert.equal(result.holdVerified,false);
  assert.ok(!db.log.some(r=>r.cid!=='1' && /UPDATE|DELETE|INSERT/.test(r.sql)));
});
test('B12-T23 historical outbox alone cannot prove either outcome or cause delivery',async()=>{
  let queries=0;
  for(const rows of [[],[{id:1}]]) {
    const result = await reconcileOperationOutcome({query(){queries++;return [rows];}},{operationId:'legacy'});
    unknown(result);
    assert.equal(result.committedInDb,null);
    assert.equal(result.reconciled,false);
    assert.equal(result.dispatchResult,null);
  }
  assert.equal(queries,0);
});
test('B12-T24 no unapproved verifier or mutation on missing expectation',async()=>{
  const {db,read} = await ready();
  assert.throws(()=>reconciler(db.policy('images')));
  unknown(await read({proof:null}));
  assert.equal(db.sessions,1);
  db.state={cleanup_enabled:1};
  unknown(await read());
});

test('P13 conflicting duplicate requests escalate to the freeze authority',async()=>{
  const {db,submit,incidents} = controls(fixture());
  assert.equal((await submit(request)).outcome,'CONFIRMED_COMMITTED');
  const conflict = copy(request);
  conflict.input.observation.status = 203;
  const r = await submit(conflict);
  discrepancy(r);
  assert.equal(incidents.length,1);
  assert.ok(r.holdVerified);
  assert.equal(db.value.writes,2);
});

test('P13 malformed live arrays cannot satisfy a durable proof',async()=>{
  const {db,read} = await ready();
  const live = db.value.live[0];
  const payload = JSON.parse(live.payload_json);
  delete payload.affectedAccommodationIds;
  live.payload_json = JSON.stringify(payload);
  discrepancy(await read());
});
