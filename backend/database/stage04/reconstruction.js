import { check, historicalStep, digest } from './historical.js';
import { extendModel, metadata, verifyStructure } from './structure.js';
import { capture, checkpoint, cleanMetadata, verifyEmptyRecovery, historyOf, inventory,
  recoveryGrants, restore, withGrants, verifyAccounts, requireGrants, verifyRecoveryScope } from './recovery.js';
import { schema } from './disposable.js';
import { stage04History, requireHistoryThrough } from './urlEvolution.js';

const ids = ['001','002','003','004','005','006','007','008','009'];
const alterations = {
  '003':['images'], '004':['images'], '005':['districts','tourist_places'],
  '006':['entity_images'], '007':['tourist_places'], '008':['states'],
  '009':['districts','tourist_places','accommodations']
};

export function modelThrough(count) {
  const model = {};
  for (const [i,id] of ids.slice(0,count).entries()) {
    extendModel(model,historicalStep(id,stage04History.slice(0,i)).statements);
  }
  return model;
}

async function ddl(db, log, version, statements) {
  for (const [index,sql] of statements.entries()) {
    log.record('ddlIntent',{version,index});
    const [result] = await db.query(sql);
    const [warnings] = await db.query('SHOW WARNINGS');
    log.record('ddlResult',{version,index,warnings,affected:result.affectedRows});
    check(!result.warningStatus && !warnings.length, 'DDL warnings');
  }
}

export async function recordVersion(db, verifier, log, position) {
  const version = stage04History[position];
  const read = async () => (await verifier.query('SELECT version FROM schema_migrations ORDER BY id'))[0]
    .map(r=>r.version);
  requireHistoryThrough(await read(),stage04History[position-1] ?? null);
  log.record('trackingIntent',{version});
  const [res] = await db.execute('INSERT INTO schema_migrations (version) VALUES (?)',[version]);
  check(res.affectedRows===1 && !res.warningStatus,'tracking insert');
  const history = await read();
  requireHistoryThrough(history,version);
  log.record('recorded',{version,history});
}

export async function expectDenied(db, log, sql, expected=[1142,1143]) {
  try { await db.query(sql); }
  catch(e) {
    if (!expected.includes(e.errno)) throw e;
    log.record('expectedDenial',{errno:e.errno});
    return;
  }
  check(false,'unexpected permission');
}

export async function dedicated(connect, roles, work) {
  const clients = [];
  try {
    for (const role of roles) clients.push(await connect(role));
    return await work(...clients);
  } finally {
    await Promise.allSettled(clients.map(c=>c.end()));
  }
}

export async function withLock(admin, work) {
  const lock = 'ctdms.phase5.schema.'+schema;
  const [[row]] = await admin.execute('SELECT GET_LOCK(?,0) AS acquired',[lock]);
  check(Number(row.acquired)===1,'schema locked');
  try { return await work(); }
  finally {
    const [[result]] = await admin.execute('SELECT RELEASE_LOCK(?) AS released',[lock]);
    check(Number(result.released)===1,'lock release');
  }
}

export async function verifyAuthority(admin, connect, log, original) {
  return withLock(admin,async () => {
    await verifyAccounts(admin);
    await verifyEmptyRecovery(admin);
    await cleanMetadata(admin);
    for (const db of [schema,'explore_india_stage04_disposable_test']) {
      const [rows] = await admin.query('SELECT TABLE_NAME FROM information_schema.tables WHERE TABLE_SCHEMA=?',[db]);
      check(!rows.length,'unexpected previous DDL');
    }
    for (const [user,expected] of Object.entries(original)) {
      const [rows] = await admin.query('SHOW GRANTS FOR ?@?',[user,'127.0.0.1']);
      requireGrants(rows.map(r=>Object.values(r)[0]),expected);
    }
    checkpoint(log,'pre-probe',await capture(admin));
    const grants = [['verification',schema,null,'SELECT'],['migration',schema,null,'CREATE'],
      ['migration',schema,null,'REFERENCES']];
    await withGrants(admin,log,grants,async()=>dedicated(connect,['migration','verification'],async(db,v)=>{
      const created = [];
      try {
        const [rights] = await admin.query('SELECT User,Host,Create_priv,References_priv,Select_priv,Grant_priv FROM mysql.db WHERE Db=? ORDER BY User',
          [schema.replaceAll('_','\\_')]);
        log.record('schemaPrivileges',{rights});
        check(rights.length===2 && rights.every(r=>r.Host==='127.0.0.1' && r.Grant_priv==='N') &&
          rights[0].User==='stage04_migrator' && rights[0].Create_priv==='Y' && rights[0].References_priv==='Y' &&
          rights[1].User==='stage04_verify' && rights[1].Select_priv==='Y','schema authority');
        await db.query('CREATE TABLE s04_parent_probe (id INT PRIMARY KEY) ENGINE=InnoDB');
        created.unshift('s04_parent_probe');
        await db.query('CREATE TABLE s04_child_probe (id INT PRIMARY KEY, FOREIGN KEY(id) REFERENCES s04_parent_probe(id)) ENGINE=InnoDB');
        created.unshift('s04_child_probe');
        const [rows] = await v.query('SELECT id FROM s04_child_probe');
        check(!rows.length,'nonempty probe');
        await expectDenied(v,log,'UPDATE s04_child_probe SET id=1 WHERE 0');
        await expectDenied(db,log,'SELECT id FROM s04_parent_probe LIMIT 0');
        await expectDenied(db,log,'DELETE FROM s04_child_probe WHERE 0');
      } finally {
        for (const name of created) {
          const [data] = await admin.query('SELECT 1 FROM '+name+' LIMIT 1');
          check(!data.length,'probe contains data');
          await admin.query('DROP TABLE '+name);
        }
      }
    }));
    check(!(await inventory(admin)).length,'probe cleanup');
    await verifyEmptyRecovery(admin);
  });
}

export async function reconstruct(admin, connect, log, selection) {
  const resume009 = Array.isArray(selection) && selection.length===1 && selection[0]==='009';
  check(Array.isArray(selection) && (resume009 || JSON.stringify(selection)===JSON.stringify(ids)),'exact baseline selection required');
  return withLock(admin, async () => {
    await cleanMetadata(admin);
    const recovery = 's04restore05';
    if (resume009) {
      await verifyRecoveryScope(admin);
      const current = await capture(admin);
      requireHistoryThrough(historyOf(current),stage04History[7]);
      check(digest(JSON.stringify(current))==='f3bb5aa188567578d66c3b38ecebf65072e30c89c40187ee0c6771c6318114d5',
        '008 snapshot mismatch');
    } else {
      check(!(await inventory(admin)).length,'nonempty target, reconcile manually');
      checkpoint(log,'empty',await capture(admin));
      await verifyEmptyRecovery(admin);
    }
    const model = resume009 ? modelThrough(8) : {};
    for (const [i,id] of ids.entries()) {
      if (!selection.includes(id)) continue;
      await admin.reverify();
      const pre = await capture(admin);
      const step = historicalStep(id,historyOf(pre));
      log.record('plan',step.plan);
      verifyStructure(model,await metadata(admin));
      const snapshot = checkpoint(log,'before-'+id,pre);
      const rights = [['verification',schema,null,'SELECT']];
      const creates = ['001','002','003','005'].includes(id);
      if (creates) rights.push(['migration',schema,null,'CREATE']);
      if (['001','002','003','005','009'].includes(id)) rights.push(['migration',schema,null,'REFERENCES']);
      for (const table of alterations[id] ?? []) {
        rights.push(['migration',schema,table,creates?'ALTER, INSERT':'ALTER, CREATE, INSERT']);
      }
      if (i) rights.push(['migration',schema,'schema_migrations','INSERT']);
      if (id==='009') rights.push(...recoveryGrants(recovery));
      await withGrants(admin,log,rights,async () => dedicated(connect,['migration','verification'],async (db,v)=>{
        await db.reverify();
        verifyStructure(model,await metadata(v));
        if (id==='009') await restore(snapshot,recovery,db,v,log,
          resume009 ? ['destination_collections','image_provider_usage','images'] : []);
        log.record('migrationStart',{id});
        await ddl(db,log,id,step.statements);
        extendModel(model,step.statements);
        const native = await metadata(v);
        log.save('metadata-'+id,native);
        verifyStructure(model,native);
        await cleanMetadata(admin);
        const post = await capture(v);
        check(Object.entries(post).every(([n,t])=>n==='schema_migrations' || !t.rows.length),'nonempty baseline');
        requireHistoryThrough(historyOf(post),step.plan.requires);
        if (i===0) {
          await expectDenied(v,log,'UPDATE schema_migrations SET version=version WHERE 0');
          await expectDenied(db,log,'SELECT version FROM schema_migrations LIMIT 0');
        } else await recordVersion(db,v,log,i);
      }));
      // The table-specific tracking privilege can only be issued after 001 created the table.
      if (i===0) {
        await withGrants(admin,log,[['migration',schema,'schema_migrations','INSERT'],['verification',schema,null,'SELECT']],
          async()=>dedicated(connect,['migration','verification'],(db,v)=>recordVersion(db,v,log,i)));
      }
      const complete = await capture(admin);
      requireHistoryThrough(historyOf(complete),step.plan.version);
      checkpoint(log,'after-'+id,complete);
      console.log(JSON.stringify({id,statements:step.statements.length,tables:Object.keys(complete).length,versions:i+1}));
    }
  });
}
