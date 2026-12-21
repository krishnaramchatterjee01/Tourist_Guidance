// SQL contract double. Serialization models a legal order only. Verify real
// isolation, locks, TLS, privilege checks and crash windows separately.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { stage04History } from '../../database/stage04/urlEvolution.js';
import { target } from '../../src/cache/controlled/session.js';
import { intent,eventsFor } from '../../src/cache/controlled/evidence.js';
import { safety,syntheticLimits,eventSeal,auditSeal,member } from '../../src/cache/controlled/safety.js';
import { copy,policy,request } from './stage04Double.js';

export const now=Date.UTC(2026,11,15);
export const hour=3600000;
export const stamp=(t=now)=>new Date(t).toISOString().replace('T',' ').slice(0,23);
const scope=Buffer.from(target);
const order=(a,b)=>BigInt(a)===BigInt(b)?0:BigInt(a)<BigInt(b)?-1:1;
const pk=row=>row.id??row.outbox_id;

export function fixture() {
  const state={v:'0',n:'0',cleanup_enabled:0,integrity_hold:0,activated_at:stamp(now-400*24*hour),activation_id:Buffer.alloc(16,1)};
  const db={state,members:[],audit:[],outbox:[],commits:[],purges:[],consumer_acks:[]};
  const f={db,notes:[],reports:[],log:[],connections:0,at:now,errors:[],boundary:{
    target,id:state.activation_id.toString('hex'),at:state.activated_at},sample:{
      total:100,used:60,ledger:2,receipts:3,backup:1,ingest:10,drain:7,growth:1,at:now,previous:'healthy'}};
  let tail=Promise.resolve();
  f.role=role=>({...policy,authorized:true,role,async open(pins){
    const cid=String(++f.connections);
    let tx,release;
    const packet=(count=0)=>[{affectedRows:count,warningStatus:0,serverStatus:tx?3:2}];
    return {
      transport:()=>({...pins,authorized:true,ipVerified:true,protocol:'TLSv1.3',exactIntegers:true,
        localFiles:false,multipleStatements:false,connectionId:cid}),
      destroy(){release?.()},
      async query(sql){
        if(sql.startsWith('SELECT DATABASE')) return [[{db:target,uuid:pins.uuid,port:pins.port,sid:13307,dir:pins.directory,
          account:pins.account,login:'s412_'+role+'@localhost',roles:'NONE',version:'8.0.46',cid,zone:'+00:00',ac:1,fk:1,uq:1,
          isolation:'REPEATABLE-READ',waitSeconds:5,modes:'STRICT_ALL_TABLES',localFiles:0,secureTransport:1}]];
        if(sql==='DO 0')return packet();
        if(sql.startsWith('SELECT version'))return [stage04History.map(version=>({version}))];
        f.log.push(sql);
        if(sql.startsWith('START TRANSACTION')){
          const previous=tail;
          tail=new Promise(done=>{release=done});
          await previous;
          tx=copy(db);
        }else{
          assert.ok(tx && ['COMMIT','ROLLBACK'].includes(sql));
          if(sql==='COMMIT' && !['monitor','delivery'].includes(role)) Object.assign(db,tx);
          tx=null;
          if(f.lost===role && sql==='COMMIT'){f.lost=null;throw Error('lost')}
        }
        return packet();
      },
      async execute(sql,args){
        assert.ok(tx);
        assert.equal((sql.match(/\?/g)||[]).length,args.length);
        f.log.push(sql);
        if(f.fail && sql.startsWith(f.fail)) throw Error('injected private detail');
        if(sql==='SELECT UTC_TIMESTAMP(3) stamp')return [[{stamp:stamp(f.at)}]];
        if(sql.startsWith('SELECT activation_id'))return [[tx.state]];
        if(sql.startsWith('SELECT GET_LOCK'))return [[{acquired:1}]];
        if(sql.includes(' SET cleanup_enabled=0, integrity_hold=1')){
          Object.assign(tx.state,{cleanup_enabled:0,integrity_hold:1});return packet(1);
        }
        if(sql.startsWith('SELECT * FROM cache_invalidation_consumers '))return [tx.members];
        if(sql.startsWith('SELECT * FROM cache_invalidation_membership_audit '))return [tx.audit];
        if(sql.startsWith('SELECT CAST(outbox_id AS CHAR) top_id')) {
          const top=tx.commits.map(pk).sort(order).at(-1);
          return [top?[{top_id:top}]:[]];
        }
        if(sql.startsWith('SELECT CAST(k AS CHAR)')){
          const ids=['outbox','commits','purges','consumer_acks'].flatMap(k=>tx[k].map(pk));
          const limit=Number(sql.split(' LIMIT ').at(-1));
          return [[...new Set(ids)].filter(n=>order(n,args[0])>0).sort(order).slice(0,limit).map(oid=>({oid}))];
        }
        const table=sql.match(/^SELECT \* FROM cache_invalidation_(\w+) WHERE /)?.[1];
        if(table)return [tx[table].filter(x=>args.includes(pk(x)))];
        const handled=f.write?.(tx,sql,args,packet);
        if(handled)return handled;
        f.errors.push(sql);
        throw Error('unexpected SQL');
      }
    };
  }});
  f.addMember=(id='A',gen='1',lifecycle='ACTIVE')=>{
    const m={target_database:scope,consumer_id:Buffer.from(id),registration_generation:gen,lifecycle,
      owner_epoch:lifecycle==='REGISTERING'?'0':'1',principal_sha256:Buffer.alloc(32,db.members.length+1),retired_at:null,
      last_heartbeat_at:stamp(now-2000),owner_token_hash:lifecycle==='ACTIVE'?Buffer.alloc(32):null,
      lease_expires_at:lifecycle==='ACTIVE'?stamp(now+1000):null};
    db.members.push(m);
    db.state.n=String(BigInt(db.state.n)+1n);
    f.transition(m,'REGISTER');
    return m;
  };
  f.transition=(m,action_type)=>{
    const version=String(db.audit.length+1);
    db.state.v=version;
    db.audit.push({...m,action_type,approval_ref:Buffer.from('ref'+version),recorded_at:stamp(),reason:'test',
      membership_version:version,actor_sha256:Buffer.alloc(32,20)});
  };
  f.add=(id='1',age=169*hour)=>{
    const [e]=eventsFor(intent({...request,id:'item-'+id}),[{stateId:1,stateSlug:'goa'}]);
    const o={id,target_database:target,event_id:e.eventId,operation_id:e.operationId,operation_type:e.operationType,
      event_digest:e.eventDigest,payload_json:e,delivery_status:'published',state_slug:e.stateSlug,district_slug:e.districtSlug,
      contract_version:e.contractVersion,created_at:stamp(now-age),published_at:stamp(now-age),expires_at:stamp(now)};
    db.outbox.push(o);
    db.commits.push({target_database:scope,outbox_id:id,operation_id:o.operation_id,operation_type:o.operation_type,
      event_id:o.event_id,event_digest:Buffer.from(e.eventDigest,'hex'),evidence_source:'COMMIT'});
    return o;
  };
  f.ack=(o,m=db.members[0])=>db.consumer_acks.push({target_database:scope,consumer_id:m.consumer_id,
    registration_generation:m.registration_generation,owner_epoch:m.owner_epoch,outbox_id:o.id,
    event_digest:Buffer.from(o.event_digest,'hex'),acknowledged_at:stamp()});
  f.seal=()=>{
    const data=new Map();
    for(const c of [...db.commits].sort((a,b)=>order(pk(a),pk(b)))) {
      const p=db.purges.find(p=>pk(p)===pk(c));
      data.set(pk(c),{seal:eventSeal({...c,id:pk(c),event_digest:c.event_digest.toString('hex')}),source:c.evidence_source,
        disposition:'confirmed',quarantined:false,
        purge:p && {at:p.purged_at,reference:p.authorization_ref.toString(),version:p.membership_version}});
    }
    f.book={target,count:data.size,root:createHash('sha256').update([...data.values()].map(x=>x.seal).join('')).digest('hex'),
      event:id=>data.get(id),roster:db.members.filter(m=>m.lifecycle!=='RETIRED').map(m=>({key:member(m),pin:m.principal_sha256.toString('hex')})),
      audit:db.audit.map(auditSeal),releases:db.audit.filter(r=>r.action_type==='RETIRE').map(r=>r.approval_ref.toString())};
  };
  f.independent={activation:()=>f.boundary,book:()=>f.book,health:()=>({target,activation:f.boundary.id,healthy:true,version:db.state.v,at:f.at}),
    appendIncident:x=>{f.notes.push(x);return !f.unavailable},sample:()=>f.sample,report:r=>{f.reports.push(r);return true}};
  f.safety=safety({independent:f.independent,limits:syntheticLimits,monitor:f.role('monitor'),freeze:f.role('freeze')});
  f.addMember();f.seal();
  return f;
}
