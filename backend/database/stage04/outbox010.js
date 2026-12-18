import { boundaries, check, digest, pinnedInput } from './historical.js';
import { schema } from './disposable.js';
import { evolvedModel, checkValues, short, long } from './urlVerification.js';
import { stage04History, requireHistoryThrough, evolution } from './urlEvolution.js';
import { extendModel, metadata, verifyStructure } from './structure.js';
import { dedicated, recordVersion, withLock } from './reconstruction.js';
import { capture, checkpoint, historyOf, recoveryGrants, restore, createRecovery,
  cleanMetadata, withGrants } from './recovery.js';

const table = 'cache_invalidation_outbox';
const version = stage04History[10];

function input() {
  const bytes = pinnedInput('010');
  const statements = boundaries(bytes.toString());
  check(statements.length === 1, '010 statement count');
  return { statements, sha256:digest(bytes) };
}

export const installedModel = () => extendModel(evolvedModel(),input().statements);

export function classify010(history, present) {
  requireHistoryThrough(history, present ? version : evolution.version);
  return present ? 'complete' : 'install';
}

export async function probeOutbox010(db, log) {
  const insert = (event,op) => db.execute('INSERT INTO cache_invalidation_outbox '+
    '(id,event_id,operation_id,operation_type,target_database,event_digest,payload_json) '+
    'VALUES (?,?,?,\'ctdms_apply\',?,?,JSON_OBJECT())',
  [event==='second'?2:op==='other'?3:1,event,op,schema,digest(event)]);
  await db.query('START TRANSACTION');
  try {
    const [r] = await insert('first','synthetic');
    check(!r.warningStatus && r.affectedRows===1,'synthetic insert');
    const [[row]] = await db.query('SELECT *,CAST(18446744073709551615 AS UNSIGNED) AS highValue FROM '+table);
    check(row.id==='1' && row.highValue==='18446744073709551615' && row.attempt_count===0 &&
      row.delivery_status==='pending' && row.contract_version==='1.0.0' &&
      row.next_retry_at===row.created_at && row.created_at===row.updated_at &&
      /\.\d{3}$/.test(row.created_at),'native outbox defaults');
    for (const [event,op,duplicateKey] of [['second','synthetic','operation_id'],['first','other','event_id']]) {
      let errno;
      try { await insert(event,op); } catch (e) {errno=e.errno;}
      check(errno===1062,'outbox uniqueness');
      log.record('duplicateRejected',{eventId:event,operationId:op,duplicateKey,errno});
    }
  } finally { await db.query('ROLLBACK'); }
  const [rows]=await db.query('SELECT id FROM '+table);
  check(!rows.length,'outbox rollback');
  log.record('outboxRollback');
}

export async function install010(admin,connect,log) {
  return withLock(admin,async()=>{
    await cleanMetadata(admin);
    const pre=await capture(admin);
    const state=classify010(historyOf(pre),Object.hasOwn(pre,table));
    const before=await metadata(admin);
    verifyStructure(state==='complete'?installedModel():evolvedModel(),before);
    if (state==='complete') return state;
    const {statements,sha256}=input();
    log.record('approvedInput',{version,sha256});
    const snapshot=checkpoint(log,'before-010',pre);
    const rec='s04restore07';
    await createRecovery(admin,log,rec);
    await withGrants(admin,log,[['verification',schema,null,'SELECT'],['migration',schema,null,'CREATE'],
      ['migration',schema,'schema_migrations','INSERT'],...recoveryGrants(rec)],
    ()=>dedicated(connect,['migration','verification'],async(m,v)=>{
      await checkValues(v,[...short,...long],log,'before-010');
      await restore(snapshot,rec,m,v,log);
      check(JSON.stringify(await capture(v))===JSON.stringify(pre),'010 preflight drift');
      log.record('ddlIntent',{version,index:0});
      const [res]=await m.query(statements[0]);
      const [warnings]=await m.query('SHOW WARNINGS');
      log.record('ddlResult',{version,index:0,warnings,affected:res.affectedRows});
      check(!res.warningStatus && !warnings.length,'010 warnings');
      const actual=await metadata(v);
      log.save('metadata-010',actual);
      verifyStructure(installedModel(),actual);
      await cleanMetadata(admin);
      const post=checkpoint(log,'installed-010',await capture(v));
      for (const name of Object.keys(pre)) check(JSON.stringify(post[name])===JSON.stringify(pre[name]),'predecessor drift');
      check(!post[table].rows.length,'nonempty outbox');
      let detected=false;
      try {classify010(historyOf(post),true);} catch {detected=true;}
      check(detected,'untracked DDL not rejected');
      log.record('untrackedRejected');
      await withGrants(admin,log,[['writer',schema,table,'SELECT, INSERT']],
          ()=>dedicated(connect,['writer'],w=>probeOutbox010(w,log)));
      check(!(await capture(v))[table].rows.length,'probe cleanup');
      await recordVersion(m,v,log,10);
    }));
    return 'installed';
  });
}
