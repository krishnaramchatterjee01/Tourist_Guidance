import assert from 'node:assert/strict';
import { serialize, deserialize } from 'node:v8';
import { stage04History } from '../../database/stage04/urlEvolution.js';
import { target } from '../../src/cache/controlled/session.js';
import { verifiedProducer } from '../../src/cache/controlled/producer.js';
import { reconciler } from '../../src/cache/controlled/reconcile.js';
import { safety,syntheticLimits } from '../../src/cache/controlled/safety.js';

export function confirmed(db, writer = db.policy('images')) {
  const inspect = reconciler({ ...db.policy('verify'), incident:async () => true });
  return verifiedProducer({ ...writer, recordFailure:async () => true }, inspect);
}

export const copy = value => deserialize(serialize(value));
export const request = { kind:'verify', id:'op-a', input:{ imageId:3, url:'synthetic', verificationType:'manual',
  observation:{ isAccessible:true, status:200 } } };
export const policy = {
  directory:'D:/Test/ExploreIndia/ctdms-stage04-recovery-mysql/data/',
  leaf:'a'.repeat(64), ca:'b'.repeat(64)
};

export function fixture() {
  const db = { value:{ writes:0, live:[], commits:[], purges:[] }, next:9007199254740993n,
    log:[], sessions:0, closed:0, saved:[], unexpected:[], maps:[{ state_slug:'goa', resolved_state_id:1 }] };
  let tail = Promise.resolve();
  const id=Buffer.alloc(16,1), at=Date.UTC(2026,0,1);
  db.stamp='2026-01-01 00:00:00.000';
  const oversight=safety({monitor:{role:'monitor'},freeze:{role:'freeze'},limits:syntheticLimits,independent:{
    activation:()=>({target,id:id.toString('hex'),at:db.stamp}),
    health:()=>({target,activation:id.toString('hex'),version:'1',healthy:true,at}),
    sample:()=>({at,total:100,used:50,ledger:1,receipts:1,backup:1,ingest:1,drain:1,growth:0,previous:'healthy'}),
    report:()=>true
  }});
  db.policy = role => ({ ...policy, role, safety:oversight, preserve:async r => { db.saved.push(r); return true; }, async open(pins) {
    const cid = String(++db.sessions);
    let data, exit, closed = false, tx = false;
    const ok = extra => [{ warningStatus:0,serverStatus:tx ? 3 : 2,affectedRows:1,...extra }];
    return {
      transport:() => ({ ...pins, authorized:true,ipVerified:true,protocol:'TLSv1.3',exactIntegers:true,
        localFiles:false,multipleStatements:false,connectionId:cid,...db.transport }),
      destroy() { assert.ok(!closed); closed = true; db.closed++; exit?.(); },
      async query(sql) {
        assert.ok(!closed);
        if (sql.startsWith('SELECT DATABASE')) return [[{ db:target,uuid:pins.uuid,port:pins.port,sid:13307,dir:pins.directory,
          account:pins.account,login:'s412_'+role+'@localhost',roles:'NONE',version:'8.0.46',cid,zone:'+00:00',ac:1,fk:1,uq:1,
          isolation:'REPEATABLE-READ',waitSeconds:5,modes:'STRICT_ALL_TABLES',localFiles:0,secureTransport:1,...db.identity }]];
        if (sql === 'DO 0') return ok();
        if (sql.startsWith('SELECT version')) return [(db.history || stage04History).map(version => ({ version }))];
        db.log.push({ cid,sql });
        if (sql === 'SET SESSION innodb_lock_wait_timeout=5') {
          assert.ok(!tx);
          db.identity.waitSeconds = '5';
          return ok();
        }
        if (sql.startsWith('START TRANSACTION')) {
          assert.ok(!tx);
          tx = true;
          data = copy(db.value);
        } else if (sql === 'COMMIT' || sql === 'ROLLBACK') {
          assert.ok(tx);
          if (sql === 'COMMIT' && role !== 'verify') db.value = data;
          tx = false;
          if (sql === db.lost) throw Error('withheld');
        } else assert.fail(sql);
        return ok();
      },
      async execute(text, args) {
        assert.ok(tx && !closed);
        const sql = text.trim().replace(/\s+/g,' ');
        db.log.push({ cid,sql });
        if (args.includes(undefined) || (sql.match(/\?/g) || []).length !== args.length) {
          db.unexpected.push(sql);
          throw Error('arity');
        }
        if (db.fail && sql.includes(db.fail)) throw Error('injected');
        if (db.memberStatement && ['membership','receipts'].includes(role)) {
          if (sql.startsWith('SELECT activated_at')) {
            const prior = tail;
            tail = new Promise(resolve => { exit = resolve; });
            await prior;
            data = copy(db.value);
          }
          return db.memberStatement(sql,args,data,ok,role);
        }
        if (sql.startsWith('SELECT cleanup_enabled')) return [[{cleanup_enabled:0,integrity_hold:role==='verify'?1:0,
          activation_id:id,activated_at:db.stamp,n:'1',v:'1',...db.state}]];
        if (sql==='SELECT UTC_TIMESTAMP(3) stamp') return [[{stamp:db.stamp}]];
        if (sql.startsWith('SELECT GET_LOCK')) {
          if (!exit) {
            const prior = tail;
            tail = new Promise(resolve => { exit = resolve; });
            await prior;
            data = copy(db.value);
          }
          return [[{ acquired:1, got_lock:1 }]];
        }
        if (sql.includes('WHERE operation_id LIKE')) {
          const rows = sql.includes('_commits') ? data.commits : data.live;
          return [copy(rows.filter(r => r.operation_id.startsWith(args[0].slice(0,-1)) ||
            args.includes(r.oid) || args.includes(r.event_id)))];
        }
        if (sql.includes('FROM cache_invalidation_purges')) return [data.purges.filter(p => args.includes(p.oid))];
        if (sql.startsWith('SELECT CAST(id AS CHAR) oid FROM')) return [data.live.filter(r => r.operation_id === args[0] && r.event_id === args[1])];
        if (sql.startsWith('INSERT INTO cache_invalidation_outbox')) {
          const [event_id,operation_id,operation_type,target_database,event_digest,contract_version,state_slug,district_slug,payload_json] = args;
          if (data.live.some(r => r.operation_id === operation_id || r.event_id === event_id)) throw Error('duplicate');
          data.live.push({ oid:String(db.next++), event_id,operation_id,operation_type,target_database,event_digest,
            contract_version,state_slug,district_slug,payload_json });
          return ok();
        }
        if (sql.startsWith('INSERT INTO cache_invalidation_commits')) {
          const [scope,oid,operation_id,operation_type,event_id,event_digest] = args;
          data.commits.push({ target_database:Buffer.from(scope),oid,operation_id,operation_type,event_id,event_digest,evidence_source:'COMMIT' });
          db.corrupt?.(data);
          return ok();
        }
        if (sql.startsWith('SELECT * FROM images')) return [[{ id:3,display_url:'synthetic' }]];
        if (sql.includes('COUNT(*) n FROM entity_images')) return [[{ n:db.maps.length }]];
        if (sql.includes('SELECT ei.entity_type')) return [db.maps];
        if (sql.startsWith('SELECT id, slug FROM states')) return [[{ id:1,slug:'goa' }]];
        if (sql.startsWith('SELECT ei.id,ei.image_id')) return [[args[2] === 'primary' ?
          {id:1,image_id:3,is_locked:0,status:'broken'} :
          {id:2,image_id:4,is_locked:0,status:'verified',review_status:'manual_approved',
            geographic_confidence:'verified_monument',display_url:'https://images.example.org/backup.jpg',...db.backup}]];
        if (sql.startsWith('SELECT d.id AS district_id')) return [[{district_id:2,district_slug:'south',state_id:1,state_slug:'goa'}]];
        if (sql.includes('FROM images WHERE (provider_name') || sql.includes('FROM entity_images WHERE entity_type')) return [[]];
        if (sql === 'SELECT DATABASE() AS db') return [[{ db:target }]];
        if (sql.includes('AS mismatch_states')) return [[{ null_fks:0,mismatch_states:0 }]];
        if (sql.includes('AS max_acc_updated')) return [[{ states:1 }]];
        if (sql.startsWith('SELECT * FROM districts')) return [[{ id:2,state_id:1,about_description:'before' }]];
        if (sql.startsWith('SELECT id, about_description')) return [[{ id:2,about_description:'before' }]];
        if (sql.startsWith('SELECT ') && sql.includes('district_id = ? ORDER BY')) return [[]];
        if (/^(INSERT INTO (image_verification_logs|images|entity_images|image_replacement_history)|UPDATE (images|entity_images|districts)) /.test(sql)) {
          data.writes++;
          return ok({insertId:3});
        }
        db.unexpected.push(sql);
        throw Error('unknown SQL');
      }
    };
  } });
  return db;
}
