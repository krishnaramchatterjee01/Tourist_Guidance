import test from 'node:test';
import assert from 'node:assert/strict';
import { approved011, safeState } from '../../database/stage04/foundation011.js';
import { schema } from '../../database/stage04/disposable.js';
import { freezeStatements, authorityPlan, fixtureInsert, verifyAllocation, verifyFixtureSource, probeProducer } from '../../database/stage04/authority011.js';
import { digest } from '../../database/stage04/historical.js';
import { requireGrants } from '../../database/stage04/recovery.js';

test('B09 only pinned, column-limited authorization and recovery-only synthetic graph',()=>{
  const plan=authorityPlan();
  assert.deepEqual(Object.values(plan).map(g=>g.length),[1,3,6,6]);
  for(const parts of Object.values(plan)) {
    const grants=parts.map(p=>'GRANT '+p+' TO \x60stage04_receipts\x60@\x60127.0.0.1\x60');
    requireGrants(grants,grants.toReversed());
  }
  assert.ok(plan.fixture.slice(1).every(p=>p.includes('s04freeze09')));
  assert.throws(()=>fixtureInsert('INSERT INTO cache_invalidation_purges VALUES ()'));
  assert.ok(plan.membership[1].includes('\x60principal_sha256\x60'));
  assert.doesNotMatch(plan.receipts.join(' '),/principal_sha256|membership_version/);
  assert.doesNotMatch(plan.membership.join(' '),/owner_epoch|consumer_acks/);
  assert.doesNotMatch(plan.writer.join(' '),/commits|acknowledged_at/);
});

const key='cache_invalidation_outbox';
function view(next,rows=[],engine='InnoDB',charset='',collation='utf8mb4_unicode_ci',size=64) {
  return {[key]:{ddl:'CREATE TABLE \x60'+key+'\x60 (\n  \x60id\x60 bigint unsigned NOT NULL AUTO_INCREMENT,\n'+
    '  \x60event_id\x60 varchar('+size+')'+charset+' COLLATE '+collation+' NOT NULL,\n  PRIMARY KEY (\x60id\x60)'+
    '\n) ENGINE='+engine+' AUTO_INCREMENT='+next+' DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',rows}};
}
function evidence(start,end,pairs=[[start,end]],before=view(start)) {
  return {database:schema,table:key,source:digest(JSON.stringify(before)),started:true,initial:start,inserts:pairs.length,
    allocations:pairs.map(([id,counterAfter])=>({id,counterAfter})),observed:end,outcome:'ROLLED_BACK'};
}

test('B09 observed counter gap after rollback permits no other drift',()=>{
  const proof=evidence('2','4');
  verifyAllocation(view(2),view(4),proof);
  for(const changed of [view(3),view(5),view(4,[1]),view(4,[],'MyISAM')]) {
    assert.throws(()=>verifyAllocation(view(2),changed,proof));
  }
  assert.throws(()=>verifyAllocation(view(4),view(2),evidence('4','2')));
});

test('B09 independent counter observations permit exact zero and non-unit multiple reservations',()=>{
  for(const [start,end,steps] of [
    ['1','1',[]],['17','17',[]],['12','13',[['12','13']]],['12','27',[['12','27']]],
    ['5','111',[['6','20'],['21','111']]],
    ['9007199254740993','18446744073709551615',[['9007199254740993','18446744073709551615']]]
  ]) verifyAllocation(view(start),view(end),evidence(start,end,steps));
  for(const steps of [[],[['12','12']],[['11','27']],[['12','20'],['19','27']],[['12','28']]]) {
    assert.throws(()=>verifyAllocation(view(12),view(27),evidence('12','27',steps)));
  }
});

test('B09 missing, ambiguous, unsafe or cross-fixture observations fail closed',()=>{
  const good=evidence('2','4');
  const verify=obs=>verifyAllocation(view(2),view(4),obs);
  for(const field of Object.keys(good)) assert.throws(()=>verify({...good,[field]:undefined}));
  for(const bad of [undefined,null,'4',{},...['UNKNOWN','COMMITTED','STARTED'].map(outcome=>({...good,outcome})),
    {...good,source:'wrong'},{...good,started:false},{...good,table:'wrong'},{...good,database:'other'},
    {...good,initial:'3'},{...good,observed:'5'},{...good,inserts:2}]) assert.throws(()=>verify(bad));
  for(const bad of [2,2n,'0','-2','02','2.0','2e1',' 2','18446744073709551616',null,undefined]) {
    assert.throws(()=>verify(evidence('2','4',[[bad,'4']])));
    assert.throws(()=>verifyAllocation(view(2),view(bad),evidence('2',bad)));
  }
  for(const replacement of ['','AUTO_INCREMENT=2 AUTO_INCREMENT=2','AUTO_INCREMENT=02']) {
    const pre=view(2);
    pre[key].ddl=pre[key].ddl.replace('AUTO_INCREMENT=2',replacement);
    assert.throws(()=>verifyAllocation(pre,view(4),evidence('2','4',undefined,pre)));
  }
});

test('B09 unrelated DDL, migration history and preexisting or persisted rows must match',()=>{
  const history={ddl:'tracking',rows:[{id:1,version:'original'}]};
  const source={...view(7),schema_migrations:history};
  const proof=evidence('7','19',undefined,source);
  const current={...view(19),schema_migrations:history};
  verifyAllocation(source,current,proof);
  for(const altered of [view(19),{...current,extra:history},{...current,schema_migrations:{...history,rows:[]}},
    {...current,schema_migrations:{...history,ddl:'changed'}},{...current,...view(19,[{id:'7'}])}]) {
    assert.throws(()=>verifyAllocation(source,altered,proof));
  }
  assert.throws(()=>verifyAllocation(view(7,[1]),view(19,[1]),evidence('7','19',undefined,view(7,[1]))));
});

test('B09 restored explicit charset and known allocation gap preserve strict collation and type checks',()=>{
  const table=(n,...args)=>view(n,[],'InnoDB',...args);
  const extra=' CHARACTER SET utf8mb4';
  const proof={fixture:'s04freeze09',before:table(2),observation:evidence('2','4')};
  verifyFixtureSource(table(4),table(2,extra),proof);
  verifyFixtureSource(table(53),table(25,extra),{...proof,before:table(25),observation:evidence('25','53')});
  for(const wrong of [table(3,extra),table(2,extra,'utf8mb4_bin'),table(2,extra,undefined,63)]) {
    assert.throws(()=>verifyFixtureSource(table(4),wrong,proof));
  }
  for(const bad of [undefined,{...proof,fixture:'wrong'},{...proof,before:table(3)}]) {
    assert.throws(()=>verifyFixtureSource(table(4),table(2,extra),bad));
  }
  assert.throws(()=>verifyFixtureSource(table(5),table(2,extra),proof));
});

function producerDouble(fault) {
  const events=[],rows=[];
  let next=17,active=false;
  const packet=affectedRows=>[{affectedRows,serverStatus:active?3:2,warningStatus:0}];
  const verifier={async reverify(){return {db:schema,serverUuid:'synthetic',account:'reader',cid:'9'};},async query(sql) {
    assert.equal(active,false);
    if(sql.startsWith('SELECT TABLE_NAME')) return [[{TABLE_NAME:key,TABLE_TYPE:'BASE TABLE'}]];
    if(sql.startsWith('SHOW CREATE')) return [[{'Create Table':view(next)[key].ddl}]];
    assert.match(sql,/^SELECT \* FROM .*ORDER BY 1 LIMIT 101$/);
    return [rows.slice()];
  }};
  const writer={
    async reverify(){return {db:schema,serverUuid:fault==='server'?'other':'synthetic',
      account:'writer',cid:fault==='shared'?'9':'7'};},
    async query(sql) {
      if(sql==='SHOW CREATE TABLE '+key) return [[{'Create Table':view(next)[key].ddl}]];
      if(sql==='START TRANSACTION') {
        active=true;
        return fault==='begin'?[{affectedRows:0,serverStatus:2,warningStatus:0}]:packet(0);
      }
      if(sql==='ROLLBACK') {
        active=false;
        if(fault==='lost') throw new Error('missing rollback response');
        if(fault!=='persisted') rows.length=0;
        if(fault==='drift') next++;
        if(fault==='active') return [{affectedRows:0,serverStatus:3,warningStatus:0}];
        return packet(0);
      }
      assert.ok(active);
      assert.match(sql,/CAST\(LAST_INSERT_ID\(\) AS CHAR\).*ORDER BY id$/);
      return [rows.map(row=>({...row,inserted:fault==='id'?'999':rows.at(-1).id}))];
    },
    async execute(sql,args) {
      assert.ok(active);
      if(sql.startsWith('INSERT INTO '+key)) {
        assert.equal(args.length,4);
        const [event_id,operation_id,target_database]=args;
        rows.push({id:String(next),event_id,operation_id,target_database,attempt_count:0});
        next+=3;
      } else {
        assert.equal(sql,'UPDATE '+key+' SET attempt_count=1 WHERE operation_id=?');
        assert.equal(rows.at(-1).operation_id,args[0]);
        rows.at(-1).attempt_count=1;
      }
      return fault==='warning'?[{affectedRows:1,serverStatus:3,warningStatus:1}]:packet(1);
    }
  };
  return {events,run:()=>probeProducer(writer,verifier,{record:event=>events.push(event)},view(17),2)};
}

test('B09 producer records observed IDs and rollback only after acknowledged transaction boundaries',async()=>{
  const probe=producerDouble();
  assert.deepEqual(await probe.run(),evidence('17','23',[['17','20'],['20','23']]));
  assert.deepEqual(probe.events,['testTransaction','producerStarted','allocated','allocated','testRollback','producerVerified']);
});

test('B09 producer cannot report success on warnings, lost response, open transaction, row or counter drift',async()=>{
  for(const [fault,reason] of [['server',/identity/],['shared',/identity/],['begin',/status/],['warning',/status/],['lost',/missing rollback/],['active',/status/],
    ['id',/row mismatch/],['persisted',/left evidence/],['drift',/final counter/]]) {
    const probe=producerDouble(fault);
    await assert.rejects(probe.run(),reason);
    assert.ok(!probe.events.includes('producerVerified'));
    if(['lost','active'].includes(fault)) assert.ok(!probe.events.includes('testRollback'));
  }
});

test('B09 pinned freeze preserves evidence and is scoped to the selected binary target',()=>{
  const plan=freezeStatements();
  assert.ok(plan[1].endsWith('FOR UPDATE'));
  assert.ok(plan[2].endsWith('WHERE target_database = CAST(DATABASE() AS BINARY)'));
  assert.doesNotMatch(plan.join(' '),/DELETE|TRUNCATE|DROP|ALTER|cleanup_enabled = 1/);
});

test('B09 pins all six reviewed definitions and enforced check count',()=>{
  const {definitions}=approved011();
  assert.equal(definitions.length,6);
  assert.equal(definitions.join('\n').match(/ CHECK \(/g).length,17);
  assert.equal(definitions.join('\n').match(/ FOREIGN KEY \(/g).length,8);
  const fields=definitions.flatMap(s=>s.split(/\r?\n/).filter(l=>/^  [a-z]/.test(l)));
  for(const col of fields) assert.match(col.trim(),/^(\w+) (\S+?(?: UNSIGNED)?) (NOT NULL.*|DEFAULT NULL|GENERATED ALWAYS.*),$/);
});

test('B09 exact binary scope and disabled singleton values',()=>{
  const good={target_database:Buffer.from(schema),singleton:1,cleanup_enabled:0,integrity_hold:1,
    membership_version:'0',protected_count:'0',activation_id:null,activated_at:null};
  safeState([good]);
  for(const key of Object.keys(good)) assert.throws(()=>safeState([{...good,[key]:undefined}]));
  for(const rows of [[],[good,good],[{...good,target_database:Buffer.from(schema.toUpperCase())}]]) {
    assert.throws(()=>safeState(rows));
  }
});
