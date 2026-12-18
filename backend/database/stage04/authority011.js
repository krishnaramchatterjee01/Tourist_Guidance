import { readFileSync } from 'node:fs';
import { schema, openSession } from './disposable.js';
import { check, digest } from './historical.js';
import { verifyInstalled, safeState } from './foundation011.js';
import { capture, checkpoint, compareCopy, cleanMetadata, createRecovery, recoveryGrants,
  restore, withGrants, verifyAccounts, requireGrants } from './recovery.js';
import { dedicated, expectDenied, withLock } from './reconstruction.js';

const fixture = 's04freeze09';
const stream = 'cache_invalidation_';
const state = stream+'retention_state';
const names = ['outbox','consumers','membership_audit','commits','consumer_acks'];
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

function pinned(path,hash) {
  const bytes=readFileSync(new URL('../'+path,import.meta.url));
  check(digest(bytes)===hash,'unreviewed authority or freeze input');
  return bytes.toString().replace(/^\s*--.*$/gm,'').trim();
}
export function freezeStatements() {
  const sql=pinned('rollbacks/phase-05/011_ctdms_consumer_retention_rollback.sql',
    '003502c827b05ed6b38a18766f41a27ad73ebdddb7ede9eeb280afa9232bbe22');
  const statements=sql.split(';').map(s=>s.trim()).filter(Boolean);
  check(statements.length===5 && statements[0]==='START TRANSACTION' && statements[3]==='COMMIT' &&
    statements[2].includes('SET cleanup_enabled = 0, integrity_hold = 1'),'freeze script');
  return statements;
}

// Dedicated administrative freeze only. Never issue a grant to change these flags.
export async function verifyFreeze(admin,connect,log) {
  return withLock(admin,async()=>{
    const [begin,lock,hold,commit,read]=freezeStatements();
    await cleanMetadata(admin);
    const before=await verifyInstalled(admin,log,'freeze-metadata');
    const snapshot=checkpoint(log,'before-freeze',before);
    await createRecovery(admin,log,fixture);
    const rights=[...recoveryGrants(fixture),...['migration','verification'].map(role=>[role,schema,'schema_migrations','SELECT'])];
    await withGrants(admin,log,rights,()=>dedicated(connect,['migration','verification'],
      (m,v)=>restore(snapshot,fixture,m,v,log)));
    check(same(before,await capture(admin)),'freeze snapshot drift');
    log.record('freezeIntent');
    await admin.query(begin);
    try {
      const [locked]=await admin.query(lock);
      check(locked.length===1 && locked[0].target_database.equals(Buffer.from(schema)) &&
        locked[0].membership_version==='0' && locked[0].protected_count==='0','freeze target');
      const [result]=await admin.query(hold);
      check(!result.warningStatus && !result.changedRows,'unexpected freeze changes');
    } catch(e) {
      await admin.query('ROLLBACK');
      throw e;
    }
    await admin.query(commit);
    const [rows]=await admin.query(read);
    check(rows.length===1 && rows[0].cleanup_enabled===0 && rows[0].integrity_hold===1 &&
      rows[0].activated_at===null && rows[0].target_database.equals(Buffer.from(schema)),'freeze state');
    const after=await capture(admin);
    safeState(after[state].rows);
    check(same(before,after),'freeze evidence changed');
    log.record('freezeVerified',{fingerprint:digest(JSON.stringify(after))});
  });
}

const max='18446744073709551615';
const insertCommit='INSERT INTO cache_invalidation_commits '+
  '(target_database,outbox_id,operation_id,operation_type,event_id,event_digest,evidence_source,recorded_at) '+
  'VALUES (?,?,?,\'ctdms_apply\',?,?,\'BASELINE\',UTC_TIMESTAMP(3))';

export function fixtureInsert(sql) {
  check([consumer,receipt,audit,insertCommit,outbox].includes(sql),'unknown synthetic insert');
  // The restored outbox is empty. Use an explicit key below its next allocation.
  if(sql===outbox) sql=sql.replace('(event_id,','(id,event_id,').replace('VALUES (','VALUES (1,');
  return sql.replace(/^INSERT INTO cache_invalidation_/, 'INSERT INTO '+fixture+'.cache_invalidation_');
}
const key=stream+'outbox';
const options=/\n\) ENGINE=InnoDB AUTO_INCREMENT=(\d+) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci$/;

function unsigned(value) {
  check(typeof value==='string' && /^[1-9]\d{0,19}$/.test(value) && BigInt(value)<=BigInt(max),
    'invalid unsigned allocation');
  return BigInt(value);
}

function counter(ddl) {
  const next=options.exec(ddl)?.[1];
  check(ddl.startsWith('CREATE TABLE \x60'+key+'\x60 (') && ddl.match(/AUTO_INCREMENT\s*=/gi)?.length===1 && next,
    'unsupported outbox definition or missing counter');
  unsigned(next);
  return next;
}

function allocatedDDL(ddl,next) {
  unsigned(next);
  return ddl.replace(options,tail=>tail.replace(/AUTO_INCREMENT=\d+/,'AUTO_INCREMENT='+next));
}

export function verifyAllocation(before,after,observation) {
  const {database,table,source,started,initial,inserts,allocations,observed,outcome}=observation ?? {};
  const ddl=before[key].ddl;
  check(database===schema && table===key && source===digest(JSON.stringify(before)) &&
    same(before[key].rows,[]) && started===true && outcome==='ROLLED_BACK' &&
    initial===counter(ddl) && Array.isArray(allocations) && inserts===allocations.length,
    'missing or ambiguous producer evidence');
  let next=initial;
  for(const {id,counterAfter} of allocations) {
    // A reservation can span more than one value. Only observed IDs and
    // counters on the same transaction justify a change.
    check(unsigned(id)>=unsigned(next) && unsigned(id)<unsigned(counterAfter),'unreconciled allocation');
    next=counterAfter;
  }
  check(next===observed && counter(after[key].ddl)===observed,'unreconciled final counter');
  const expected={...before,[key]:{...before[key],ddl:allocatedDDL(ddl,next)}};
  check(same(expected,after),'role probes left evidence');
}

export function verifyFixtureSource(current,saved,proof) {
  check(proof?.fixture===fixture && proof.observation?.allocations?.length>0,'missing fixture proof');
  verifyAllocation(proof.before,current,proof.observation);
  // Compare the restored copy with the actual pre-probe image, counter included.
  compareCopy(proof.before,saved,Object.keys(proof.before));
}
export async function verifyConstraints(admin,connect,log,proof) {
  await withLock(admin,async()=>{
    const before=await capture(admin);
    safeState(before[state].rows);
    const saved=await capture(admin,fixture);
    verifyFixtureSource(before,saved,proof);
    check(unsigned(counter(saved[key].ddl))>1n,'explicit fixture key would advance counter');
    await cleanMetadata(admin,fixture);
    checkpoint(log,'constraint-copy',saved);
    await scoped(admin,connect,log,['fixture'],async({fixture:db})=>{
      await expectDenied(db,log,'SELECT * FROM cache_invalidation_consumers LIMIT 0');
      await expectDenied(db,log,'DELETE FROM '+fixture+'.cache_invalidation_membership_audit WHERE 0');
      await transaction(db,log,'fixture',async()=>{
        const reject=(sql,values,errno,probe)=>expectError(db,log,fixtureInsert(sql),values,errno,probe);
        const add=(sql,values)=>write(db,fixtureInsert(sql),values);
        await reject(consumer,[schema,'Synthetic',0,binary],3819,'zero generation');
        await reject(consumer,[schema,'',1,binary],3819,'empty binary identity');
        await reject(consumer,[schema,'Synthetic',1,Buffer.alloc(33)],1406,'oversize principal');
        await add(consumer,member);
        await reject(consumer,[schema,'Synthetic',1,Buffer.alloc(32,8)],1062,'exact identity');
        await reject(consumer,[schema,'Synthetic',2,Buffer.alloc(32,8)],1062,'current generation');
        await reject(consumer,[schema,'other',1,binary],1062,'duplicate principal');
        await add(consumer,[schema,'synthetic',max,Buffer.alloc(32,8)]);
        await reject(audit,[...auditRow.slice(0,-1),'  '],3819,'empty audit reason');
        await add(audit,auditRow);
        await reject(audit,auditRow,1062,'duplicate audit');
        await expectDenied(db,log,'DELETE FROM '+fixture+'.cache_invalidation_membership_audit');
        const dest=fixture+'.cache_invalidation_';
        const [[auditCount]]=await db.query('SELECT COUNT(*) AS n FROM '+dest+'membership_audit');
        check(Number(auditCount.n)===1,'audit preservation');
        await add(outbox,[schema,binary.toString('hex')]);
        const [[event]]=await db.query('SELECT id FROM '+dest+'outbox');
        const commit=[schema,event.id,'probe','probe',binary];
        const receiptRow=[schema,'Synthetic','1',event.id,binary,max];
        await reject(receipt,receiptRow,1452,'absent commit');
        await reject(insertCommit,[schema,0,'probe','probe',binary],3819,'zero commit id');
        await reject(insertCommit,[schema,event.id,'probe','probe',Buffer.alloc(33)],1406,'oversize digest');
        await add(insertCommit,commit);
        await add(insertCommit,[schema,max,'large','large',binary]);
        await reject(receipt,[...receiptRow.slice(0,5),0],3819,'zero epoch');
        await reject(receipt,[schema,'Synthetic',1,event.id,Buffer.alloc(32,5),1],1452,'incorrect digest');
        await reject(receipt,[schema,'Synthetic',2,event.id,binary,1],1452,'absent generation');
        await reject(receipt,[schema,'Synthetic',1,max,binary,1],1452,'absent live event');
        await add(receipt,receiptRow);
        await reject(receipt,receiptRow,1062,'duplicate receipt');
        const [[values]]=await db.query('SELECT (SELECT MAX(registration_generation) FROM '+dest+
          'consumers) AS generation,(SELECT MAX(outbox_id) FROM '+dest+'commits) AS evidence,owner_epoch,event_digest FROM '+dest+'consumer_acks');
        check(values.generation===max && values.evidence===max && values.owner_epoch===max &&
          values.event_digest.equals(binary),'unsigned boundary or digest');
        log.record('exactBoundary',{max});
      });
    });
    const restored=await capture(admin,fixture);
    compareCopy(saved,restored,Object.keys(saved));
    check(same(before,await capture(admin)),'fixture escaped recovery target');
    log.record('constraintsVerified');
  });
}

const quote=s=>{
  check(/^[a-z0-9_]+$/.test(s),'unapproved identifier');
  return '\x60'+s+'\x60';
};
const principal=user=>quote(user)+'@\x60127.0.0.1\x60';
const qualified=(db,table)=>quote(db)+'.'+quote(table);
const users={writer:'stage04_writer',membership:'stage04_membership',receipts:'stage04_receipts',fixture:'stage04_fixture'};

export function authorityPlan() {
  const authority=pinned('security/phase05_consumer_authority.template.sql',
    'b725aa41098b030c52b8d0b9ff9af6a0b7e7c800df74b97d37eb466894ba062d');
  const previous=pinned('security/phase05_privilege_separation.template.sql',
    '98097313a45cd8de75d4def94b9fd9c95bc5070a75e33f5321fcd288494e1fd5');
  const plan={writer:[],membership:[],receipts:[],fixture:[]};
  const normalize=privileges=>privileges.replace(/\s+/g,' ').replace(/\(([a-z0-9_, ]+)\)/g,
    (_,list)=>'('+list.split(',').map(c=>quote(c.trim())).join(', ')+')');
  // Compile the column lists only, never execute template statements or their targets.
  for(const statement of authority.split(';').map(s=>s.trim()).filter(Boolean)) {
    const [,privileges,table,role]=/^GRANT ([^;]+?)\s+ON \x60<verified_schema>\x60\.(cache_invalidation_\w+) TO 'ctdms_011_(membership|receipts)'$/.exec(statement)??[];
    check(role,'unsupported template statement');
    plan[role].push(normalize(privileges)+' ON '+qualified(schema,table));
  }
  const outbox=previous.split(';').filter(s=>s.includes('cache_invalidation_outbox'));
  check(outbox.length===4 && outbox[0].trim().startsWith('GRANT SELECT ON '),'public template');
  const write=outbox.slice(1).map(s=>/^GRANT ([^;]+?)\s+ON explore_india\.cache_invalidation_outbox TO /.exec(s.trim())?.[1]);
  check(write[0] && new Set(write).size===1,'producer templates');
  plan.writer.push(normalize(write[0])+' ON '+qualified(schema,stream+'outbox'));
  // Only the separate restored copy can receive the linked multi-table test graph.
  plan.fixture.push('SELECT ON '+qualified(schema,'schema_migrations'));
  for(const name of names) plan.fixture.push('SELECT, INSERT ON '+qualified(fixture,stream+name));
  check(plan.membership.length===3 && plan.receipts.length===6 &&
    !/DELETE|cleanup_enabled|integrity_hold|activation_id|activated_at|GRANT OPTION/.test(JSON.stringify(plan)),'unsafe authority');
  return plan;
}

async function scoped(admin,connect,log,roles,work) {
  const plan=authorityPlan();
  const credentials=new Map(), created=[],undo=[],baseline={},sessions={};
  async function absent(user) {
    const [rows]=await admin.query('SELECT 1 FROM mysql.user WHERE User=?',[user]);
    check(!rows.length,'temporary identity collision');
  }
  async function verify(role,event,parts=[]) {
    const who=principal(users[role]);
    const [rows]=await admin.query('SHOW GRANTS FOR '+who);
    const actual=rows.map(row=>Object.values(row)[0]);
    log.record(event,{role,actual});
    requireGrants(actual,[...baseline[role],...parts.map(part=>'GRANT '+part+' TO '+who)]);
  }
  for(const role of roles) if(role!=='writer') await absent(users[role]);
  try {
    for(const role of roles) {
      const user=users[role],who=principal(user);
      baseline[role]=['GRANT USAGE ON *.* TO '+who];
      if(role==='writer') {
        baseline[role].push('GRANT SELECT, INSERT, UPDATE, DELETE ON \x60explore\\_india\\_stage04\\_disposable\\_test\x60.* TO '+who);
      } else {
        log.record('createUserIntent',{role,user});
        const [rows]=await admin.query('CREATE USER '+who+' IDENTIFIED BY RANDOM PASSWORD REQUIRE SSL');
        created.push(user);
        log.record('createdUser',{user});
        check(rows.length===1 && rows[0].user===user && rows[0].host==='127.0.0.1' &&
          typeof rows[0]['generated password']==='string' && rows[0]['generated password'].length>=16,'temporary identity result');
        credentials.set(role,rows[0]['generated password']);
      }
      await verifyAccounts(admin,[user]);
      await verify(role,'originalGrants');
      log.record('proposedGrants',{role,parts:plan[role]});
      for(const part of plan[role]) {
        const grant='GRANT '+part+' TO '+who, revoke='REVOKE '+part+' FROM '+who;
        log.record('grantIntent',{grant,revoke});
        await admin.query(grant);
        undo.unshift(revoke);
        log.record('granted',{grant});
      }
      await verify(role,'effectiveGrants',plan[role]);
      sessions[role]=role==='writer'?await connect('writer'):
        await openSession(role,credentials.get(role),schema,log.record);
      credentials.delete(role);
    }
    await work(sessions);
  } finally {
    credentials.clear();
    await Promise.allSettled(Object.values(sessions).map(c=>c.end()));
    for(const revoke of undo) {
      log.record('revokeIntent',{revoke});
      await admin.query(revoke);
      log.record('revoked',{revoke});
    }
    for(const role of Object.keys(baseline)) await verify(role,'finalGrants');
    for(const user of created) {
      log.record('dropUserIntent',{user});
      await admin.query('DROP USER '+principal(user));
      await absent(user);
      log.record('droppedUser',{user});
    }
  }
}

async function transaction(db,log,role,work) {
  log.record('testTransaction',{role});
  await db.query('START TRANSACTION');
  try {await work();}
  finally {
    await db.query('ROLLBACK');
    log.record('testRollback',{role});
  }
}

async function expectError(db,log,sql,args,expected,probe) {
  let errno;
  try {await db.execute(sql,args);} catch(e){errno=e.errno;}
  check(errno===expected,'expected constraint '+probe);
  log.record('constraintRejection',{probe,errno});
}

async function write(db,sql,args=[]) {
  const [r]=await db.execute(sql,args);
  check(r.affectedRows===1 && !r.warningStatus,'synthetic write');
}
const consumer='INSERT INTO cache_invalidation_consumers '+
  '(target_database,consumer_id,registration_generation,principal_sha256,registered_at) VALUES (?,?,?,?,UTC_TIMESTAMP(3))';
const audit='INSERT INTO cache_invalidation_membership_audit '+
  '(target_database,membership_version,consumer_id,registration_generation,principal_sha256,action_type,'+
  'actor_sha256,approval_ref,reason,recorded_at) VALUES (?,?,?,?,?,\'REGISTER\',?,?,?,UTC_TIMESTAMP(3))';
const receipt='INSERT INTO cache_invalidation_consumer_acks '+
  '(target_database,consumer_id,registration_generation,outbox_id,event_digest,owner_epoch,acknowledged_at) '+
  'VALUES (?,?,?,?,?,?,UTC_TIMESTAMP(3))';
const outboxColumns='INSERT INTO cache_invalidation_outbox '+
  '(event_id,operation_id,operation_type,target_database,event_digest,payload_json) ';
const outbox=outboxColumns+"VALUES ('probe','probe','ctdms_apply',?,?,JSON_OBJECT())";
const producerInsert=outboxColumns+"VALUES (?,?,'ctdms_apply',?,?,JSON_OBJECT())";
const binary=Buffer.alloc(32,7);
const member=[schema,'Synthetic','1',binary];
const auditRow=[schema,'1','Synthetic','1',binary,Buffer.alloc(32,9),'fixture','synthetic'];
const ack=[schema,'Synthetic','1','1',binary,'1'];

async function permitted(db,sql) {
  const [result]=await db.query(sql);
  check(Array.isArray(result)?result.length===0:result.affectedRows===0,'permission probe');
}

// Caller supplies independently verified, dedicated sessions under the schema
// lock, with the producer grant from authorityPlan and a read-only verifier.
export async function probeProducer(writer,verifier,log,before,count=1) {
  check([1,2].includes(count) && writer!==verifier,'invalid producer probe');
  // Both pinned adapters validate endpoint, peer, principal and physical ID.
  const w=await writer.reverify(), v=await verifier.reverify();
  const writerId=w.connectionId ?? w.cid, verifierId=v.connectionId ?? v.cid;
  check(w.db===schema && v.db===schema && w.serverUuid && w.serverUuid===v.serverUuid &&
    w.account && v.account && w.account!==v.account && writerId && verifierId &&
    String(writerId)!==String(verifierId),'producer fixture identity');
  const ddl=before[key].ddl;
  const initial=counter(ddl);
  check(same(before[key].rows,[]) && same(before,await capture(verifier)),'unexpected producer fixture');
  async function observe() {
    const [rows]=await writer.query('SHOW CREATE TABLE cache_invalidation_outbox');
    const actual=rows[0]?.['Create Table'];
    const next=counter(actual);
    check(rows.length===1 && actual===allocatedDDL(ddl,next),'producer definition drift');
    return next;
  }
  function acknowledged(result,inTransaction,affected) {
    // MySQL OK packet SERVER_STATUS_IN_TRANS, checked on the physical writer.
    check(result.warningStatus===0 && result.affectedRows===affected &&
      Number.isInteger(result.serverStatus) && Boolean(result.serverStatus & 1)===inTransaction,
    'unexpected producer transaction status');
  }
  const observation={database:schema,table:key,source:digest(JSON.stringify(before)),initial,inserts:count,allocations:[]};
  check(await observe()===initial,'producer counter changed before start');
  log.record('testTransaction',{role:'producer',initial,source:observation.source,serverUuid:w.serverUuid,writerId,verifierId});
  const [begin]=await writer.query('START TRANSACTION');
  try {
    acknowledged(begin,true,0);
    observation.started=true;
    log.record('producerStarted',{initial});
    for(const name of ['probe','probe2'].slice(0,count)) {
      const [inserted]=await writer.execute(producerInsert,[name,name,schema,binary.toString('hex')]);
      acknowledged(inserted,true,1);
      const [updated]=await writer.execute('UPDATE cache_invalidation_outbox SET attempt_count=1 WHERE operation_id=?',[name]);
      acknowledged(updated,true,1);
      const [rows]=await writer.query('SELECT id,event_id,operation_id,target_database,attempt_count,'+
        'CAST(LAST_INSERT_ID() AS CHAR) AS inserted FROM cache_invalidation_outbox ORDER BY id');
      const row=rows.at(-1);
      check(rows.length===observation.allocations.length+1 && row.event_id===name && row.operation_id===name &&
        row.target_database===schema && row.attempt_count===1 && row.id===row.inserted,'producer row mismatch');
      const allocation={id:row.id,counterAfter:await observe()};
      observation.allocations.push(allocation);
      log.record('allocated',allocation);
    }
    observation.observed=await observe();
  } finally {
    const [rollback]=await writer.query('ROLLBACK');
    acknowledged(rollback,false,0);
    observation.outcome='ROLLED_BACK';
    log.record('testRollback',{role:'producer'});
  }
  const after=await capture(verifier);
  verifyAllocation(before,after,observation);
  log.record('producerVerified',{observation,final:digest(JSON.stringify(after))});
  return observation;
}

export async function verifyRoles(admin,connect,log) {
  return withLock(admin,async()=>{
    await cleanMetadata(admin);
    const pre=await verifyInstalled(admin,log,'role-structure');
    checkpoint(log,'before-roles',pre);
    const rights=[['verification',schema,null,'SELECT'],['reader',schema,stream+'outbox','SELECT']];
    let observation;
    await withGrants(admin,log,rights,()=>dedicated(connect,['reader','verification'],async(reader,v)=>{
      await scoped(admin,connect,log,['membership','receipts','writer'],async({membership,receipts,writer})=>{
        for(const db of [reader,v,writer,membership,receipts]) {
          await expectDenied(db,log,'DELETE FROM schema_migrations WHERE 0');
          await expectDenied(db,log,'UPDATE '+state+' SET cleanup_enabled=1 WHERE 0');
          await expectDenied(db,log,'UPDATE '+state+' SET activation_id=NULL WHERE 0');
          for(const t of ['commits','membership_audit','consumer_acks','purges','outbox']) {
            await expectDenied(db,log,'DELETE FROM '+stream+t+' WHERE 0');
          }
          await expectDenied(db,log,'SELECT 1 FROM s04restore09.schema_migrations LIMIT 0',[1142,1044]);
        }
        await permitted(reader,'SELECT id FROM cache_invalidation_outbox');
        await expectDenied(reader,log,'UPDATE cache_invalidation_outbox SET attempt_count=1 WHERE 0');
        await expectDenied(reader,log,'SELECT * FROM '+state+' LIMIT 0');
        await expectDenied(writer,log,'UPDATE cache_invalidation_outbox SET event_digest=\'x\' WHERE 0');
        await expectDenied(writer,log,'SELECT * FROM cache_invalidation_commits LIMIT 0');
        await expectDenied(v,log,'UPDATE cache_invalidation_consumers SET owner_epoch=1 WHERE 0');
        await expectDenied(membership,log,'UPDATE cache_invalidation_consumers SET owner_epoch=1 WHERE 0');
        await expectDenied(membership,log,'SELECT * FROM cache_invalidation_consumer_acks LIMIT 0');
        await expectDenied(receipts,log,'UPDATE cache_invalidation_consumers SET principal_sha256=NULL WHERE 0');
        await expectDenied(receipts,log,'UPDATE cache_invalidation_consumer_acks SET owner_epoch=1 WHERE 0');
        await expectDenied(receipts,log,'UPDATE '+state+' SET membership_version=1 WHERE 0');
        observation=await probeProducer(writer,v,log,pre);
        await transaction(membership,log,'membership',async()=>{
          await write(membership,consumer,member);
          await write(membership,audit,auditRow);
          await write(membership,'UPDATE '+state+' SET membership_version=1,protected_count=1 WHERE singleton=1');
          await write(membership,'UPDATE cache_invalidation_consumers SET lifecycle=\'OFFLINE\' WHERE consumer_id=\'Synthetic\'');
          await expectDenied(membership,log,'DELETE FROM cache_invalidation_membership_audit');
        });
        await transaction(receipts,log,'receipts',async()=>{
          for(const suffix of ['outbox','consumers','consumer_acks','purges','commits','retention_state']) {
            await permitted(receipts,'SELECT * FROM '+stream+suffix+' LIMIT 0');
          }
          await permitted(receipts,'UPDATE cache_invalidation_consumers SET owner_epoch=1 WHERE 0');
          await expectError(receipts,log,receipt,ack,1452,'receipt authorized, parents absent');
        });
        const post=await capture(v);
        verifyAllocation(pre,post,observation);
        log.record('counterAdvanced',{before:counter(pre[key].ddl),after:counter(post[key].ddl)});
        log.record('verifiedRoles');
      });
    }));
    return {fixture,before:pre,observation};
  });
}
