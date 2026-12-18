import { consumerRetention011,version011 } from '../migrations/controlled/consumerRetention011.js';
import { schema } from './disposable.js';
import { check, digest, pinnedInput } from './historical.js';
import { installedModel } from './outbox010.js';
import { metadata, verifyStructure } from './structure.js';
import { dedicated, withLock } from './reconstruction.js';
import { stage04History, requireHistoryThrough } from './urlEvolution.js';
import { capture, checkpoint, cleanMetadata, createRecovery, historyOf, recoveryGrants, restore, withGrants } from './recovery.js';

const prefix='cache_invalidation_';
const state=prefix+'retention_state';
const tables=['retention_state','consumers','membership_audit','commits','consumer_acks','purges'].map(n=>prefix+n);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function approved011() {
  const bytes=pinnedInput('011');
  const definitions=bytes.toString().replace(/^\s*--.*$/gm,'').trim().split(';').map(s=>s.trim()).filter(Boolean);
  check(definitions.length===6 && definitions.every((s,i)=>s.startsWith('CREATE TABLE '+tables[i]+' (')),'pinned 011');
  return {sha256:digest(bytes),definitions};
}

export function safeState(rows) {
  check(rows.length===1 && Buffer.isBuffer(rows[0].target_database) &&
    rows[0].target_database.equals(Buffer.from(schema)) && rows[0].singleton===1 &&
    rows[0].cleanup_enabled===0 && rows[0].integrity_hold===1 && rows[0].membership_version==='0' &&
    rows[0].protected_count==='0' && rows[0].activation_id===null && rows[0].activated_at===null,'011 initial state');
}

export function independentStructure(actual) {
  const prior=installedModel();
  verifyStructure(prior,Object.fromEntries(Object.entries(actual).filter(([n])=>!tables.includes(n))));
  const {definitions}=approved011();
  for (const [i,table] of tables.entries()) {
    const t=actual[table];
    check(t?.engine==='InnoDB' && t.collation==='utf8mb4_unicode_ci',table+' options');
    const lines=definitions[i].split(/\r?\n/).slice(1,-1).map(l=>l.trim().replace(/,$/,''));
    const cols=lines.filter(l=>/^[a-z]/.test(l));
    check(cols.length===t.columns.length,table+' count');
    cols.forEach((line,j)=>{
      const [,name,type,flags]=/^(\w+) (\S+?(?: UNSIGNED)?) (NOT NULL.*|DEFAULT NULL|GENERATED ALWAYS.*)$/.exec(line);
      const c=t.columns[j];
      const dflt=flags.match(/DEFAULT (?:'([A-Z]+)'|(\d+))/);
      const expectedType=type.startsWith('ENUM')?'enum'+type.slice(4):type.toLowerCase();
      const text=/^(enum|varchar)/.test(expectedType);
      check(c.COLUMN_NAME===name && Number(c.ORDINAL_POSITION)===j+1 && c.COLUMN_TYPE===expectedType &&
        c.IS_NULLABLE===(flags.startsWith('NOT NULL')?'NO':'YES') && c.COLUMN_DEFAULT===(dflt?.[1]??dflt?.[2]??null) &&
        c.CHARACTER_SET_NAME===(text?'utf8mb4':null) && c.COLLATION_NAME===(text?'utf8mb4_unicode_ci':null) &&
        c.EXTRA===(flags.startsWith('GENERATED')?'STORED GENERATED':'') &&
        !!c.GENERATION_EXPRESSION===flags.startsWith('GENERATED'),table+'.'+name+' attributes');
    });
    const constraints=[], indexes={}, foreign=[];
    for(const line of lines) {
      const index=/^(PRIMARY KEY|UNIQUE KEY \w+|KEY \w+) \((.+)\)$/.exec(line);
      if(index) {
        const label=index[1],name=label==='PRIMARY KEY'?'PRIMARY':label.split(' ').at(-1);
        indexes[name]=index[2].split(',').map(col=>[col,Number(label.startsWith('KEY '))]);
        if(!label.startsWith('KEY ')) constraints.push(name+(name==='PRIMARY'?':PRIMARY KEY':':UNIQUE'));
      }
      const fk=/^CONSTRAINT (\w+) FOREIGN KEY \((.+)\) REFERENCES (\w+) \((.+)\)$/.exec(line);
      if(fk) {
        constraints.push(fk[1]+':FOREIGN KEY');
        fk[2].split(',').forEach((col,k)=>foreign.push([fk[1],col,fk[3],fk[4].split(',')[k]]));
      }
      if(line.includes(' CHECK (')) constraints.push(line.split(' ')[1]+':CHECK');
    }
    check(same(constraints.sort(),t.constraints.map(r=>r.CONSTRAINT_NAME+':'+r.CONSTRAINT_TYPE).sort()),table+' constraints');
    const keys={};
    for(const r of t.statistics) {
      const parts=keys[r.INDEX_NAME]??=[];
      check(Number(r.SEQ_IN_INDEX)===parts.length+1 && r.INDEX_TYPE==='BTREE' && r.COLLATION==='A' &&
        !r.EXPRESSION && r.SUB_PART===null && r.IS_VISIBLE==='YES',table+' key attributes');
      parts.push([r.COLUMN_NAME,Number(r.NON_UNIQUE)]);
    }
    check(same(Object.entries(indexes).sort(),Object.entries(keys).sort()),table+' key definitions');
    check(same(foreign.sort(),t.foreign.map(f=>{
      check(Number(f.local_ref)===1 && [f.UPDATE_RULE,f.DELETE_RULE].every(a=>['RESTRICT','NO ACTION'].includes(a)),table+' FK rules');
      return [f.CONSTRAINT_NAME,f.COLUMN_NAME,f.REFERENCED_TABLE_NAME,f.REFERENCED_COLUMN_NAME];
    }).sort()),table+' FK binding');
  }
}

export async function verifyInstalled(v,log,label) {
  const view=await capture(v);
  requireHistoryThrough(historyOf(view),version011);
  safeState(view[state].rows);
  check(tables.slice(1).concat(prefix+'outbox').every(t=>!view[t].rows.length),'nonempty stream');
  const native=await metadata(v);
  log.save(label,native);
  independentStructure(native);
  const [checks]=await v.query("SELECT CONSTRAINT_NAME,ENFORCED FROM information_schema.table_constraints WHERE TABLE_SCHEMA=DATABASE() AND CONSTRAINT_TYPE='CHECK' AND LEFT(TABLE_NAME,19)='cache_invalidation_'");
  check(checks.length===17 && checks.every(r=>r.ENFORCED==='YES'),'011 enforced checks');
  log.record('foundationVerified',{checks,history:historyOf(view),state:view[state].rows[0]});
  return view;
}

async function contention(admin,m,log) {
  await withLock(admin,async()=>{
    let denied=false;
    try {await consumerRetention011(m,'inspect');} catch(e) {
      if(e.message!=='CTDMS_011: Schema lock unavailable') throw e;
      denied=true;
    }
    check(denied,'competing owner');
    log.record('lockContention');
  });
  const inspection=await consumerRetention011(m,'inspect');
  const [[r]]=await admin.execute('SELECT IS_FREE_LOCK(?) AS available',['ctdms.phase5.schema.'+schema]);
  check(Number(r.available)===1,'011 lock leaked');
  log.record('reacquiredAndReleased',inspection);
  return inspection;
}

export async function install011(admin,connect,log) {
  await cleanMetadata(admin);
  const {sha256,definitions}=approved011();
  log.record('approvedInput',{version:version011,sha256});
  const pre=await capture(admin);
  requireHistoryThrough(historyOf(pre),stage04History[10]);
  verifyStructure(installedModel(),await metadata(admin));
  check(!pre[prefix+'outbox'].rows.length,'unexpected events');
  const snapshot=checkpoint(log,'before-011',pre);
  const rec='s04restore09';
  await withLock(admin,async()=>{
    await createRecovery(admin,log,rec);
    await withGrants(admin,log,recoveryGrants(rec).concat([['verification',schema,null,'SELECT'],['migration',schema,'schema_migrations','SELECT']]),
      ()=>dedicated(connect,['migration','verification'],(m,v)=>restore(snapshot,rec,m,v,log)));
  });
  const rights=[['verification',schema,null,'SELECT'],['migration',schema,null,'CREATE, SELECT, REFERENCES'],
    ['migration',schema,'schema_migrations','INSERT']];
  await withGrants(admin,log,rights,allowInitialization=>dedicated(connect,['migration','verification'],async(m,v)=>{
    check((await contention(admin,m,log)).phase==='absent' && same(pre,await capture(v)),'011 preflight');
    await cleanMetadata(admin);
    let index=0;
    const audited={
      async query(sql,args) {
        if(!sql.startsWith('CREATE ')) return m.query(sql,args);
        check(sql===definitions[index],'unexpected 011 statement');
        log.record('ddlIntent',{version:version011,index});
        const result=await m.query(sql,args);
        const [warnings]=await m.query('SHOW WARNINGS');
        log.record('ddlResult',{version:version011,index,warnings,affected:result[0].affectedRows});
        check(!result[0].warningStatus && !warnings.length,'011 DDL warnings');
        checkpoint(log,'prefix-'+(++index),await capture(v));
        return result;
      },
      async execute(sql,args) {
        if(!sql.startsWith('INSERT ')) return m.execute(sql,args);
        check(index===6,'premature 011 insert');
        const init=sql.startsWith('INSERT INTO '+state+' ');
        if(init) await allowInitialization();
        else {
          check(sql.startsWith('INSERT INTO schema_migrations ') && args[0]===version011,'011 history write');
          const ready=await capture(v);
          requireHistoryThrough(historyOf(ready),stage04History[10]);
          safeState(ready[state].rows);
          independentStructure(await metadata(v));
          await cleanMetadata(admin);
          checkpoint(log,'before-record',ready);
        }
        log.record(init?'initialize':'trackingIntent',{version:version011});
        const result=await m.execute(sql,args);
        check(result[0].affectedRows===1 && !result[0].warningStatus,'011 write');
        log.record(init?'initialized':'recorded',{version:version011});
        return result;
      }
    };
    const result=await consumerRetention011(audited,'install');
    check(result.phase==='installed' && result.count===6 && result.initialized,'011 incomplete');
    const after=await verifyInstalled(v,log,'metadata-011');
    for(const name of Object.keys(pre)) if(name!=='schema_migrations') check(same(after[name],pre[name]),'predecessor changed');
    check((await consumerRetention011(m,'install')).phase==='installed' && same(after,await capture(v)),'011 repeat');
    log.record('repeatNoChange');
  }));
}
