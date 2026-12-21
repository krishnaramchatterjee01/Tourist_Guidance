import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computeDatabaseFingerprint } from '../../src/ctdms/ctdmsRepository.js';
import { computeDeterministicPlanHash } from '../../src/ctdms/transactionalApplier.js';
import { loadManifest } from '../../src/ctdms/manifestLoader.js';
import { producer } from '../../src/cache/controlled/producer.js';
import { dedicated, stage, target } from '../../src/cache/controlled/session.js';
import { canonicalJson } from '../../src/ctdms/ctdmsRepository.js';
import { fixture, request, copy, confirmed } from './stage04Double.js';

function submit(db, req = request, options) { return producer(db.policy('images'))(req,options); }
function clean(db) {
  assert.equal(db.closed,db.sessions);
  assert.deepEqual(db.unexpected,[]);
}
test('B10-T01 business, outbox, ledger and descriptor', async () => {
  const db = fixture();
  const r = await confirmed(db)(request);
  clean(db);
  assert.equal(r.outcome,'CONFIRMED_COMMITTED');
  assert.equal(db.value.writes,2);
  assert.equal(db.value.live.length,1);
  assert.equal(db.value.commits.length,1);
  assert.deepEqual(db.saved[0].proof,r.proof);
  assert.equal(db.value.commits[0].event_digest.toString('hex'),db.value.live[0].event_digest);
});
for (const [id,fail] of [['02','UPDATE images'],['03','INSERT INTO cache_invalidation_outbox'],
  ['04','INSERT INTO cache_invalidation_commits'],['05',null],['11','FROM cache_invalidation_outbox'],
  ['12','FROM cache_invalidation_commits']]) {
  test('B10-T'+id+' preserves preimage on '+(fail || 'explicit rollback'), async () => {
    const db = fixture(), before = copy(db.value);
    db.fail = fail;
    const r = await submit(db,request,{rollback:!fail});
    clean(db);
    assert.equal(r.outcome,'CONFIRMED_ROLLED_BACK');
    assert.deepEqual(db.value,before);
    assert.equal(db.log.at(-1).sql,'ROLLBACK');
    if (fail) assert.ok(db.log.some(x => x.sql.includes(fail)));
    else assert.ok(r.proof);
    if (['11','12'].includes(id)) assert.ok(!db.log.some(x => x.sql.startsWith('INSERT')));
  });
}
test('B10-T06 nested code cannot commit, restart, release or retain access', async () => {
  const db = fixture(), c = await dedicated(db.policy('images')).getConnection();
  await c.beginTransaction();
  let child;
  await stage(c, async tx => {
    child = tx;
    assert.deepEqual(Object.keys(tx),['query']);
    await tx.query('UPDATE images SET status=? WHERE id=?',['verified',3]);
  });
  assert.throws(() => child.query('SELECT 1'),/CLOSED/);
  await assert.rejects(c.beginTransaction(),/OWNERSHIP/);
  await c.rollback();
  c.destroy();
  assert.equal(db.value.writes,0);
  clean(db);
});
test('B10-T07 one physical session for all work, reject pooled connections', async () => {
  const db = fixture();
  await submit(db);
  assert.equal(db.sessions,1);
  assert.ok(db.log.every(x => x.cid === '1'));
  assert.equal(db.log.at(-1).sql,'COMMIT');
  const p = db.policy('images');
  await assert.rejects(dedicated({...p,open:async () => ({release(){}})}).getConnection(),/DEDICATED/);
  clean(db);
});
for (const [id,concurrent] of [['08',false],['10',true]]) {
  test('B10-T'+id+' duplicate is idempotent under '+(concurrent?'contention':'retry'),async () => {
    const db = fixture();
    const [a,b] = concurrent ? await Promise.all([submit(db),submit(db)]) : [await submit(db),await submit(db)];
    clean(db);
    assert.equal(a.duplicate,false);
    assert.equal(b.duplicate,true);
    assert.deepEqual(a.proof,b.proof);
    assert.equal(db.value.writes,2);
    assert.equal(db.value.commits.length,1);
  });
}
test('B10-T09 command conflict under same identity',async () => {
  const db = fixture();
  await submit(db);
  const next = copy(request);
  next.input.observation.status = 204;
  assert.equal((await submit(db,next)).outcome,'INTEGRITY_DISCREPANCY');
  assert.equal(db.value.writes,2);
});
test('B10-T13 reject incorrect event or digest before commit',async () => {
  for (const change of [d=>d.live[0].event_id='x',d=>d.commits[0].event_digest.fill(9),d=>d.live[0].payload_json='{}']) {
    const db = fixture();
    db.corrupt = change;
    assert.equal((await submit(db)).outcome,'CONFIRMED_ROLLED_BACK');
    assert.equal(db.value.writes,0);
    clean(db);
  }
});
test('B10-T14 maximum unsigned outbox ID is exact',async () => {
  const db = fixture();
  db.next = 18446744073709551615n;
  const result = await submit(db);
  assert.equal(result.proof.bindings[0].id,'18446744073709551615');
  const insert = db.log.find(e=>e.sql.startsWith('INSERT INTO cache_invalidation_commits'));
  assert.ok(insert.sql.includes('VALUES (?,CAST(CAST(? AS CHAR) AS UNSIGNED),'));
  assert.ok(!insert.sql.includes(result.proof.bindings[0].id));
});
test('B10-T15 unauthorized account, role or target cannot submit',async () => {
  const db = fixture();
  assert.throws(() => producer(db.policy('receipts')),/AUTHORITY/);
  await assert.rejects(producer(db.policy('apply'))(request),/AUTHORITY/);
  db.identity = { account:'other' };
  assert.equal((await submit(db)).outcome,'CONFIRMED_NOT_EXECUTED');
  assert.equal(db.log.length,0);
});
test('B10-T16 commit response loss keeps descriptor and forbids blind replay',async () => {
  const db = fixture();
  db.lost = 'COMMIT';
  const r = await submit(db);
  assert.equal(r.outcome,'OUTCOME_UNKNOWN');
  assert.deepEqual(r.proof, db.saved[0].proof);
  assert.equal(db.value.writes,2);
  assert.equal(db.sessions,1);
  assert.equal(db.log.at(-1).sql,'COMMIT');
});
test('B10-T17 prepared recovery, collection, rollback and CTDMS staging paths',async () => {
  const common = { entityType:'state',entityId:1,oldImageId:3,reason:'synthetic' };
  for (const [kind,input] of [
    ['promote',{ ...common,backupId:2,backupImageId:4,verifiedUrl:'https://images.example.org/backup.jpg' }],
    ['replace',{ ...common,candidate:{originalUrl:'https://images.example.org/image.jpg',displayUrl:'https://images.example.org/image.jpg',
      licenseName:'test',photographerName:'synthetic'},context:{entityName:'test',country:'India'},confidence:'verified_monument' }],
    ['collect',{ items:[{ ...common, image:{title:'test',originalUrl:'https://images.example.org/1.jpg',displayUrl:'https://images.example.org/1.jpg'} }] }]
  ]) {
    const db = fixture();
    const r = await confirmed(db)({ kind,input,id:'unit' });
    clean(db);
    assert.equal(r.outcome,'CONFIRMED_COMMITTED',kind);
    assert.ok(db.value.writes >= 2);
    assert.equal(db.value.commits.length,1);
  }
  const db = fixture();
  const core = { targetDatabase:target,stateSlug:'goa',districtSlug:'south',districtId:2,
    districtAboutUpdated:true, districtBeforeAbout:'original',districtAfterAbout:'before',beforeRows:{ district:{ id:2,state_id:1 } } };
  const artifact = {...core,rollbackSha256:createHash('sha256').update(canonicalJson(core)).digest('hex')};
  const r = await confirmed(db,{...db.policy('rollback'),artifacts:{approvedRollback:artifact.rollbackSha256}})(
    {kind:'rollback',input:{artifact},id:'revert'});
  clean(db);
  assert.equal(r.outcome,'CONFIRMED_COMMITTED');
  assert.equal(db.value.writes,1);
  assert.equal(db.value.commits[0].operation_type,'ctdms_rollback');
  const src = readFileSync(new URL('../../src/ctdms/transactionalApplier.js',import.meta.url),'utf8');
  assert.match(src,/if \(!staged\) await conn.beginTransaction/);
  assert.match(src,/if \(staged\) return \{ rollbackArtifact, scopes:/);
});
test('B10-T18 removing one complete scope cannot make the remainder valid',async () => {
  const db = fixture();
  db.maps.push({ state_slug:'assam',resolved_state_id:2 });
  const first = await submit(db);
  assert.equal(first.proof.bindings.length,2);
  db.value.live.pop();
  db.value.commits.pop();
  assert.equal((await submit(db)).outcome,'INTEGRITY_DISCREPANCY');
  assert.equal(db.value.writes,2);
});
test('B10-T19 no implicit adapter, wrong history or missing scope',async () => {
  const db = fixture();
  assert.throws(() => producer({}));
  db.history = [];
  assert.equal((await submit(db)).outcome,'CONFIRMED_NOT_EXECUTED');
  db.history = null;
  db.maps = [];
  assert.equal((await submit(db)).outcome,'CONFIRMED_ROLLED_BACK');
  assert.equal(db.value.writes,0);
});

test('B10-T17a approved district update preserves backup and staged rollback bundle',async () => {
  const db = fixture(), p = db.policy('apply');
  const artifactDir = mkdtempSync(join(tmpdir(),'ctdms-offline-'));
  const backupFilePath = join(artifactDir,'synthetic.bin'), manifestPath = join(artifactDir,'manifest.json');
  const backup = Buffer.alloc(1024,42);
  writeFileSync(backupFilePath,backup);
  const approvedRoots = [artifactDir];
  const inputs = Object.fromEntries(['destinations','accommodations','distances','imageCandidates','sources','reconciliationRules']
    .map(name => [name,'blank.json']));
  writeFileSync(join(artifactDir,'blank.json'),'[]');
  writeFileSync(manifestPath,JSON.stringify({manifestVersion:'1.0.0',inputs,stateSlug:'goa',districtSlug:'south',
    districtIdExpected:2,districtAbout:'after',legacyReconciliation:[],policyFlags:{
      allowSchemaMigration:false,allowNewDistrictInsertion:false,activateCimsMappings:false,requireDryRunApproval:true }}));
  const { compositeInputChecksum } = loadManifest(manifestPath,{approvedRoots});
  const c = await dedicated(db.policy('verify')).getConnection();
  await c.beginTransaction();
  const { fingerprintSha256 } = await computeDatabaseFingerprint(c,target,2);
  await c.rollback();
  c.destroy();
  const plan = { canApply:true,validationValid:true,hasBlockingConflicts:false,
    summaryCounts:{rejectedPlaces:0,blockedPlaces:0,blockedAccommodations:0},
    targetDatabase:target,stateSlug:'goa',districtSlug:'south',districtId:2,
    districtUpdate:{ districtId:2,after:'after' },accommodations:[],places:[],
    compositeInputChecksum,baselineFingerprintSha256:fingerprintSha256 };
  plan.planHash = computeDeterministicPlanHash(plan);
  p.artifacts = { artifactDir,backupFilePath,manifestPath,approvedRoots,approvedPlan:plan.planHash,
    backupSha256:createHash('sha256').update(backup).digest('hex') };
  const result = await confirmed(db,p)({ kind:'apply',id:'apply-1',input:{plan,approvalHash:plan.planHash,confirmApproval:true} });
  clean(db);
  assert.equal(result.outcome,'CONFIRMED_COMMITTED');
  assert.equal(db.value.writes,1);
  assert.equal(db.saved[0].rollbackArtifact.districtBeforeAbout,'before');
  assert.equal(db.value.commits[0].operation_type,'ctdms_apply');
  const other = fixture();
  const unapproved = {...other.policy('apply'),artifacts:{...p.artifacts,approvedPlan:'0'.repeat(64)}};
  const refused = await producer(unapproved)({kind:'apply',id:'other',input:{plan,approvalHash:plan.planHash,confirmApproval:true}});
  assert.equal(refused.outcome,'CONFIRMED_ROLLED_BACK');
  assert.equal(other.value.writes,0);
  clean(other);
});

test('P13 only active dedicated producer sessions can stage DML', async () => {
  const db = fixture();
  await assert.rejects(stage({ execute() {} }, async () => {}), /OWNERSHIP/);
  const reader = await dedicated(db.policy('verify')).getConnection();
  await reader.beginTransaction();
  await assert.rejects(stage(reader, async () => {}), /OWNERSHIP/);
  await reader.rollback();
  reader.destroy();
  const writer = await dedicated(db.policy('images')).getConnection();
  await assert.rejects(stage(writer, async () => {}), /OWNERSHIP/);
  await writer.beginTransaction();
  await stage(writer, async () => {
    await assert.rejects(stage(writer, async () => {}), /OWNERSHIP/);
    await assert.rejects(writer.commit(), /OWNERSHIP/);
  });
  await writer.rollback();
  writer.destroy();
  clean(db);
});

test('P13 unconfirmed preservation rolls back before commit', async () => {
  const db = fixture();
  const run = producer({...db.policy('images'), preserve:async () => false});
  assert.equal((await run(request)).outcome,'CONFIRMED_ROLLED_BACK');
  assert.equal(db.value.writes,0);
  assert.equal(db.log.at(-1).sql,'ROLLBACK');
});

test('P13 controlled replacement and collection reject invalid schema inputs', async () => {
  const db = fixture();
  const common = {entityType:'state', entityId:1,oldImageId:3,reason:'synthetic'};
  const candidate = {originalUrl:'https://images.example.org/1.jpg',displayUrl:'https://images.example.org/1.jpg',
    licenseName:'test',photographerName:'synthetic'};
  const valid = {...common, candidate, context:{entityName:'test',country:'India'}, confidence:'verified_monument'};
  for (const input of [{...valid,confidence:'verified'}, {...valid,candidate:{...candidate,licenseName:null}}]) {
    assert.equal((await submit(db,{kind:'replace',id:'replacement',input})).outcome,'CONFIRMED_ROLLED_BACK');
  }
  const items = [{...common,image:{displayUrl:'https://images.example.org/1.jpg'}}];
  assert.equal((await submit(db,{kind:'collect',id:'collection',input:{items}})).outcome,'CONFIRMED_ROLLED_BACK');
  assert.equal(db.value.writes,0);
  clean(db);
});

test('P13 controlled CTDMS entry rejects a raw connection before the legacy probe', async () => {
  const { executeScopedRollback } = await import('../../src/ctdms/rollbackGenerator.js');
  const seen = [];
  const conn = { async query(sql) { seen.push(sql); return [[{db:target}]]; } };
  await assert.rejects(executeScopedRollback(conn,{targetDatabase:target}), /OWNERSHIP/);
  assert.deepEqual(seen,[]);
});

test('P13 transaction acknowledgment alone does not claim independent confirmation',async()=>{
  const db = fixture();
  const result = await submit(db);
  assert.equal(result.outcome,'COMMIT_ACKNOWLEDGED');
  assert.equal(db.sessions,1);
  assert.equal(db.value.commits.length,1);
});

test('P13 promotion rejects a changed or ineligible backup before modifying the primary', async () => {
  for (const change of [{is_locked:1},{review_status:'rejected'},{geographic_confidence:'unverified'},
    {display_url:'changed'}, {image_id:99}]) {
    const db = fixture();
    db.backup = change;
    const result = await submit(db,{kind:'promote',id:'stale',input:{entityType:'state',entityId:1,oldImageId:3,
      reason:'synthetic',backupId:2,backupImageId:4,verifiedUrl:'https://images.example.org/backup.jpg'}});
    assert.equal(result.outcome,'CONFIRMED_ROLLED_BACK');
    assert.equal(db.log.some(r=>r.sql.startsWith('UPDATE')),false);
    clean(db);
  }
});

test('P13 CTDMS rollback refuses wrong district scope even with a matching artifact hash',async()=>{
  const db = fixture();
  const core = { targetDatabase:target,stateSlug:'wrong',districtSlug:'south',districtId:2,
    districtAboutUpdated:true,districtBeforeAbout:'original',districtAfterAbout:'before',beforeRows:{district:{id:2,state_id:1}} };
  const artifact = {...core,rollbackSha256:createHash('sha256').update(canonicalJson(core)).digest('hex')};
  const result = await producer({...db.policy('rollback'),artifacts:{approvedRollback:artifact.rollbackSha256}})(
    {kind:'rollback',input:{artifact},id:'scope'});
  assert.equal(result.outcome,'CONFIRMED_ROLLED_BACK');
  assert.equal(db.value.writes,0);
  clean(db);
});

test('P13 exact session numbers and bounded lock wait before BEGIN',async()=>{
  const db = fixture();
  db.identity = {port:'13307',sid:'13307',ac:'1',fk:'1',uq:'1',secureTransport:'1',localFiles:'0',waitSeconds:'50'};
  const c = await dedicated(db.policy('images')).getConnection();
  assert.deepEqual(db.log.map(e=>e.sql),['SET SESSION innodb_lock_wait_timeout=5']);
  await c.beginTransaction();
  await c.rollback();
  c.destroy();
  clean(db);
  for (const bad of [{secureTransport:0},{sid:'013307'},{localFiles:'1'},{waitSeconds:'5.0'},{roles:'extra'}]) {
    const denied = fixture();
    denied.identity = bad;
    await assert.rejects(dedicated(denied.policy('verify')).getConnection(),/IDENTITY/);
    assert.equal(denied.log.length,0);
    clean(denied);
  }
});

test('P13 compensation rejects unapproved and stale district postimages',async()=>{
  for(const stale of [false,true]) {
    const db = fixture(), p = db.policy('rollback');
    const core = {targetDatabase:target,stateSlug:'goa',districtSlug:'south',districtId:2,
      districtAboutUpdated:true,districtBeforeAbout:'original',districtAfterAbout:stale?'old':'before',
      beforeRows:{district:{id:2,state_id:1}}};
    const artifact = {...core,rollbackSha256:createHash('sha256').update(canonicalJson(core)).digest('hex')};
    if (stale) p.artifacts = {approvedRollback:artifact.rollbackSha256};
    const result = await producer(p)({kind:'rollback',input:{artifact},id:'guard'});
    assert.equal(result.outcome,'CONFIRMED_ROLLED_BACK');
    assert.equal(db.value.writes,0);
    clean(db);
  }
});

test('P13 legacy verifier rolls back both writes before a failed handoff',async()=>{
  const { registerHooks } = await import('node:module');
  const stub = registerHooks({resolve(name,ctx,next) {
    if (name.endsWith('/config/db.js') || name === './imageProviderManager.js') {
      return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(
        'export default {}; export function getPool(){throw Error("no pool")} export const getCimsServicePool=getPool;')};
    }
    return next(name,ctx);
  }});
  try {
    const { ImageVerifier } = await import('../../src/services/images/imageVerifier.js');
    const calls = [];
    const conn = {
      beginTransaction(){ calls.push('begin'); }, rollback:async()=>{ calls.push('rollback'); },
      commit(){ calls.push('commit'); }, release(){ calls.push('release'); },
      async query(sql,args) {
        if (sql.startsWith('INSERT INTO image_verification_logs')) {
          assert.deepEqual(args,[3,'manual',200,true,0,null]);
          calls.push('log');
        } else if (sql.startsWith('UPDATE images SET')) {
          assert.deepEqual(args,[3]); calls.push('update');
        } else if (sql.includes('FROM entity_images')) return [[{entity_type:'state',resolved_state_id:1,state_slug:'goa'}]];
        else if (sql.includes('INFORMATION_SCHEMA.TABLES')) return [[{ok:1}]];
        else if (sql === 'SELECT DATABASE() AS db') return [[{db:'offline_test'}]];
        else assert.fail('unexpected query');
        return [{affectedRows:1}];
      }
    };
    const pool = {query:async()=>[[{id:3,display_url:'synthetic'}]],getConnection:async()=>conn};
    const providerManager = {trackUsage:async()=>calls.push('usage'),
      getProvider:()=>({verifyUrl:async()=>({isAccessible:true,status:200})})};
    await assert.rejects(new ImageVerifier().verifyImage(3,'manual',{
      pool,providerManager,beforeOutboxHook:async c=>{assert.equal(c,conn);throw Error('outbox fault');}
    }),/outbox fault/);
    assert.deepEqual(calls,['usage','begin','log','update','rollback','release']);
  } finally { stub.deregister(); }
});

test('P13 controller adapters reject disabled, unscoped and unpinned input before any I/O',async()=>{
  const { nativeOpener, brokerClient } = await import('../support/stage04Transport.mjs');
  const { rootCertificates } = await import('node:tls');
  assert.throws(()=>nativeOpener(),/S4_DISABLED/);
  assert.throws(()=>brokerClient(),/S4_DISABLED/);
  const config = {...fixture().policy('images'),authorized:true,password:'placeholder',record:()=>assert.fail(),
    caPem:rootCertificates[0],serverPem:rootCertificates[1]};
  assert.throws(()=>nativeOpener({...config,role:'public_api'}),/S4_POLICY/);
  for (const role of ['public','publish']) {
    assert.throws(()=>nativeOpener({...config,role}),/S4_PIN/);
    assert.throws(()=>dedicated(fixture().policy(role)),/S4_POLICY/);
  }
  assert.throws(()=>nativeOpener(config),/S4_PIN/);
  assert.throws(()=>brokerClient({...config,role:'receipts',key:'invalid',cert:'invalid'}),/S4_PIN/);
});

test('P13 legacy collector and recovery preserve caller boundaries on handoff faults',async()=>{
  const { registerHooks } = await import('node:module');
  const stub = registerHooks({resolve(name,ctx,next) {
    if (name.endsWith('/config/db.js') || ['./imageProviderManager.js','./imageDeduplicator.js','./aiQualityAssessor.js'].includes(name)) {
      return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(
        'export default {}; export function getPool(){throw Error("no pool")} export const getCimsServicePool=getPool;')};
    }
    return next(name,ctx);
  }});
  try {
    const { ImageCollectorService } = await import('../../src/services/images/imageCollector.js');
    const { ImageRecoveryService } = await import('../../src/services/images/imageRecovery.js');
    const calls = [], fault = ()=>{throw Error('handoff failed');};
    const conn = {
      beginTransaction(){calls.push('begin');},commit(){calls.push('commit');},
      rollback:async()=>{calls.push('rollback');},release(){calls.push('release');},
      async query(sql) {
        if (sql.includes('INFORMATION_SCHEMA.TABLES')) return [[{ok:1}]];
        if (sql === 'SELECT DATABASE() AS db') return [[{db:'offline_test'}]];
        if (sql.includes('FROM states')) return [[{id:1,slug:'goa',name:'Goa'}]];
        if (sql.includes('AS primary_is_locked')) return [[{id:1,image_id:3,primary_is_locked:0}]];
        if (sql.includes("ei.image_role = 'backup'")) return [[{id:2,image_id:4,display_url:'synthetic'}]];
        if (sql.trim().startsWith('SELECT')) return [[]];
        calls.push(sql.trim().split(/\s+/).slice(0,2).join(' '));
        return [{insertId:4,affectedRows:1}];
      }
    };
    const collector = new ImageCollectorService();
    const {imageId} = await collector.upsertImageWithChangeStatus(conn,{originalUrl:'a',displayUrl:'b'});
    assert.equal(imageId,4);
    const mapping = await collector.upsertEntityImage(conn,{entityType:'state',stateId:1,imageId});
    assert.equal(mapping.action,'added');
    await assert.rejects(collector.commitStateCollectionWithOutbox(conn,{stateId:1,stateSlug:'goa',beforeOutboxHook:fault}),/handoff failed/);
    assert.deepEqual(calls,['INSERT INTO','INSERT INTO']);
    calls.length = 0;
    const result = await new ImageRecoveryService().recoverEntityImage('state',1,3,'test',{
      pool:{getConnection:async()=>conn},beforeOutboxHook:fault,
      providerManager:{getProvider:()=>({verifyUrl:async()=>({isAccessible:true})})}
    });
    assert.deepEqual(result,{recovered:false,error:'handoff failed'});
    assert.deepEqual(calls,['begin','commit','release','begin','UPDATE entity_images','UPDATE images',
      'UPDATE entity_images','INSERT INTO','rollback','release']);
  } finally { stub.deregister(); }
});

test('P15 C loopback login and authenticated grant host have distinct exact pins',async()=>{
  const db = fixture();
  db.identity={login:'s412_images@localhost'};
  const conn = await dedicated(db.policy('images')).getConnection();
  conn.destroy();
  clean(db);
  for (const bad of [{account:'s412_images@localhost'}, {login:'s412_images@127.0.0.1'},
    {login:'s412_verify@localhost'}, {login:'s412_images@other'}]) {
    const denied = fixture();
    denied.identity = {login:'s412_images@localhost',...bad};
    await assert.rejects(dedicated(denied.policy('images')).getConnection(),/IDENTITY/);
    clean(denied);
  }
});
