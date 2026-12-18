import { readFileSync,lstatSync,realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { check,digest } from './historical.js';
import { schema } from './disposable.js';
import { classifyUrlColumns, evolution, inspectEvolution, requireHistoryThrough, verifyEvolutionBytes } from './urlEvolution.js';
import { metadata,verifyStructure } from './structure.js';
import { modelThrough,dedicated,recordVersion,withLock } from './reconstruction.js';
import { capture,checkpoint,historyOf,recoveryGrants,restore,createRecovery,cleanMetadata,withGrants } from './recovery.js';

const targets = {
  states:['image_url','hero_image_url'],districts:['image_url','hero_image_url'],
  tourist_places:['image_url'],collection_items:['image_url']
};
const pairs = Object.entries(targets).flatMap(([t,cols])=>cols.map(c=>[t,c]));
const tables = [...Object.keys(targets),'destination_collections'];
function url(length) {
  const prefix='https://example.invalid/ভারত/🗺?q=%20&ref=';
  return prefix+'a'.repeat(length-Array.from(prefix).length);
}
export const short = Object.freeze([null,'','https://example.invalid/a',...[270,308,499,500].map(url)]);
export const long = Object.freeze([501,571,574,622,938,4096].map(url));
export const evolvedModel = () => {
  const model = modelThrough(9);
  for (const [table,key] of pairs) model[table].columns.find(c=>c.name===key).type='text';
  return model;
};

export function evolutionInput() {
  const path=fileURLToPath(new URL(evolution.version,import.meta.url));
  const stat=lstatSync(path);
  check(stat.isFile() && stat.nlink===1 && realpathSync.native(path)===path,'invalid evolution path');
  const bytes=readFileSync(path);
  verifyEvolutionBytes(bytes);
  // Exactly four reviewed blocks, each terminated once. No external SQL input.
  const statements=bytes.toString().trimEnd().split(/\r?\n\r?\n/);
  check(statements.length===4 && statements.every((s,i)=>s.startsWith('ALTER TABLE '+Object.keys(targets)[i]) &&
    /^[^;]+;$/.test(s)), 'unexpected evolution');
  return {bytes,statements};
}
function projection(native) {
  return pairs.map(([table,key])=>{
    const c=native[table].columns.find(r=>r.COLUMN_NAME===key);
    return {...c,ORDINAL_POSITION:Number(c.ORDINAL_POSITION)};
  });
}
const specs = {
  states:['name,slug,image_url,hero_image_url',(i,v)=>['Synthetic state', 'state-'+i,v,v]],
  districts:['state_id,name,slug,image_url,hero_image_url',(i,v)=>[i,'Synthetic district','district-'+i,v,v]],
  tourist_places:['state_id,district_id,name,slug,image_url',(i,v)=>[i,i,'Synthetic place','place-'+i,v]],
  destination_collections:['title,slug',i=>['Synthetic collection','collection-'+i]],
  collection_items:['collection_id,place_id,destination_name,image_url',(i,v)=>[i,i,'Synthetic place',v]]
};
async function insert(db,table,i,value,probe) {
  const [fields,build]=specs[table];
  const args=build(i,value);
  if (probe) args[fields.split(',').indexOf(probe)]=long[0];
  args.unshift(probe ? 10000 : i);
  const [res]=await db.execute('INSERT INTO '+table+' (id,'+fields+') VALUES ('+args.map(()=>'?').join(',')+')',args);
  check(res.affectedRows===1 && !res.warningStatus,'fixture write');
}
async function fixtures(db,values,offset,log) {
  log.record('fixtureGroup',{offset,rows:values.length*tables.length});
  await db.query('START TRANSACTION');
  try {
    for (const [j,value] of values.entries()) {
      for (const table of Object.keys(specs)) await insert(db,table,offset+j+1,value);
    }
  } catch(e) {
    await db.query('ROLLBACK');
    throw e;
  }
  await db.query('COMMIT');
}
async function requireStrict(db,log) {
  for (const [t,c] of pairs) {
    await db.query('START TRANSACTION');
    try {
      let errno;
      try { await insert(db,t,1,null,c); } catch (e) {errno=e.errno;}
      check(errno===1406,'overlength probe did not fail strictly');
      log.record('strictRejection',{t,c,errno});
    } finally { await db.query('ROLLBACK'); }
  }
}

export async function checkValues(db,values,log,phase) {
  const summary={};
  for (const [t,c] of pairs) {
    const [rows]=await db.query('SELECT id, CHAR_LENGTH('+c+') AS chars, OCTET_LENGTH('+c+') AS bytes, '+
      'SHA2(CAST('+c+' AS BINARY),256) AS sha FROM '+t+' ORDER BY id');
    check(rows.length===values.length,'fixture count');
    rows.forEach((row,i)=>{
      const v=values[i];
      check(row.id===i+1 && (v===null ? [row.chars,row.bytes,row.sha].every(n=>n===null) :
        Number(row.chars)===Array.from(v).length && Number(row.bytes)===Buffer.byteLength(v) && row.sha===digest(v)),
      'URL bytes '+t+'.'+c);
    });
    summary[t+'.'+c]=rows;
  }
  log.record('urlChecks',{phase,summary});
  return digest(JSON.stringify(summary));
}

export function requireForwardType(type) {
  check(type==='text','destructive or unapproved URL type');
}

export async function verifyUrls(admin,connect,log) {
  await withLock(admin,async()=>{
    await cleanMetadata(admin);
    const {bytes,statements}=evolutionInput();
    const initial=await capture(admin);
    requireHistoryThrough(historyOf(initial),evolution.requires);
    check(Object.entries(initial).every(([name,t])=>name==='schema_migrations'||!t.rows.length),'nonempty fixture tables');
    const native=await metadata(admin);
    verifyStructure(modelThrough(9),native);
    const decision=inspectEvolution(bytes,historyOf(initial),projection(native));
    check(decision.action==='widen','widening not permitted');
    log.record('approvedInput',decision);
    checkpoint(log,'before-fixtures',initial);
    const rec='s04restore06';
    await createRecovery(admin,log,rec);
    const rights=[['verification',schema,null,'SELECT'],...tables.map(t=>['writer',schema,t,'INSERT']),
      ...Object.keys(targets).map(t=>['migration',schema,t,'ALTER, CREATE, INSERT']),
      ['migration',schema,'schema_migrations','INSERT'],...recoveryGrants(rec)];
    await withGrants(admin,log,rights,()=>dedicated(connect,['writer','verification','migration'],async (w,v,m)=>{
      await fixtures(w,short,0,log);
      await requireStrict(w,log);
      const beforeHash=await checkValues(v,short,log,'before');
      const pre=checkpoint(log,'pre-alter',await capture(v));
      await restore(pre,rec,m,v,log);
      const before=await metadata(v);
      check(inspectEvolution(bytes,historyOf(pre),projection(before)).action==='widen','unexpected URL shape');
      check(verifyEvolutionBytes(bytes)===decision.sha256,'input changed');
      for (const [index,sql] of statements.entries()) {
        log.record('ddlIntent',{version:evolution.version,index});
        const [result]=await m.query(sql);
        const [warnings]=await m.query('SHOW WARNINGS');
        log.record('ddlResult',{version:evolution.version,index,warnings,affected:result.affectedRows});
        check(!result.warningStatus && !warnings.length,'evolution warnings');
      }
      const after=await metadata(v);
      verifyStructure(evolvedModel(),after);
      check(classifyUrlColumns(projection(after))==='compatible','final URL shape');
      for (const [t,c] of pairs) {
        const col=after[t].columns.find(r=>r.COLUMN_NAME===c);
        requireForwardType(col.COLUMN_TYPE);
        before[t].columns.find(r=>r.COLUMN_NAME===c).COLUMN_TYPE='text';
      }
      check(JSON.stringify(before)===JSON.stringify(after),'unrelated structural changes');
      const post=await capture(v);
      for (const [t,s] of Object.entries(pre)) {
        check(JSON.stringify(post[t].rows)===JSON.stringify(s.rows),'existing rows changed');
      }
      check(beforeHash===await checkValues(v,short,log,'preserved'),'pre-existing digest');
      checkpoint(log,'before-long',post);
      await fixtures(w,long,short.length,log);
      await checkValues(v,[...short,...long],log,'roundtrip');
      let rejected=false;
      try {requireForwardType('varchar(500)');} catch {rejected=true;}
      check(rejected,'unsafe reverse DDL');
      log.record('narrowingRejected',{columns:pairs.length});
      await recordVersion(m,v,log,9);
    }));
  });
}
