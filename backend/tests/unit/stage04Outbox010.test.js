import test from 'node:test';
import assert from 'node:assert/strict';
import { classify010, installedModel, probeOutbox010 } from '../../database/stage04/outbox010.js';
import { stage04History } from '../../database/stage04/urlEvolution.js';
import { journalEntry } from '../../database/stage04/nativeEvidence.js';

test('only exact predecessor permits installation and tracked complete is a no-op',()=>{
  const pre=stage04History.slice(0,10), done=stage04History.slice(0,11);
  assert.equal(classify010(pre,false),'install');
  assert.equal(classify010(done,true),'complete');
  for (const args of [[pre,true],[done,false],[done.filter((_,i)=>i!==9),true],[stage04History,true]]) {
    assert.throws(()=>classify010(...args),/history/);
  }
});

test('pinned outbox model retains physical semantics',()=>{
  const t=installedModel().cache_invalidation_outbox;
  assert.equal(t.columns.length,19);
  assert.deepEqual(t.columns[0],{name:'id',type:'bigint unsigned',nullable:'NO',dflt:null,extra:'auto_increment'});
  assert.equal(t.columns[18].extra,'DEFAULT_GENERATED on update CURRENT_TIMESTAMP(3)');
  assert.deepEqual(t.indexes.idx_outbox_poll.parts,['delivery_status','next_retry_at','id']);
  assert.equal(Object.values(t.indexes).filter(k=>k.unique).length,3);
});

test('B07 duplicate probes keep the event label separate from each colliding key',async()=>{
  const entries=[],attempts=[];
  const stamp='2026-01-01 00:00:00.123';
  const db={
    async query(sql) {
      if(sql.startsWith('SELECT *,')) return [[{id:'1',highValue:'18446744073709551615',attempt_count:0,
        delivery_status:'pending',contract_version:'1.0.0',next_retry_at:stamp,created_at:stamp,updated_at:stamp}]];
      if(sql.startsWith('SELECT id ')) return [[]];
      assert.ok(['START TRANSACTION','ROLLBACK'].includes(sql));
    },
    async execute(sql,args) {
      assert.match(sql,/^INSERT INTO cache_invalidation_outbox/);
      attempts.push(args.slice(0,3));
      if(attempts.length>1) throw Object.assign(new Error('duplicate'),{errno:1062});
      return [{affectedRows:1,warningStatus:0}];
    }
  };
  await probeOutbox010(db,{record(event,details) {
    const {seq,time,batch,...entry}=journalEntry(entries.length+1,'B07',event,details);
    assert.equal(seq,entries.length+1);
    assert.equal(batch,'B07');
    assert.ok(Number.isFinite(Date.parse(time)));
    entries.push(entry);
  }});
  assert.deepEqual(attempts,[[1,'first','synthetic'],[2,'second','synthetic'],[3,'first','other']]);
  assert.deepEqual(entries,[
    {event:'duplicateRejected',eventId:'second',operationId:'synthetic',duplicateKey:'operation_id',errno:1062},
    {event:'duplicateRejected',eventId:'first',operationId:'other',duplicateKey:'event_id',errno:1062},
    {event:'outboxRollback'}
  ]);
});

test('B07 journal rejects collisions with all reserved metadata fields',()=>{
  for(const field of ['seq','time','batch','event']) {
    assert.throws(()=>journalEntry(1,'B07','duplicateRejected',{[field]:'second'}),/reserved journal field/);
  }
});
