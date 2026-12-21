import test from 'node:test';
import assert from 'node:assert/strict';
import { rootCertificates, Server, TLSSocket } from 'node:tls';
import { X509Certificate, createHash } from 'node:crypto';
import { fixture, request, confirmed } from './stage04Double.js';
import { handler, processThenAck, startPrivateBroker } from '../../src/cache/controlled/broker.js';
import { target } from '../../src/cache/controlled/session.js';

// Bundled public certificates and socket doubles only. No private keys or listeners.
const [admin,client,other] = rootCertificates.map(pem => new X509Certificate(pem))
  .filter(c => Date.parse(c.validFrom) < Date.now() && Date.parse(c.validTo) > Date.now());
const pin = c => createHash('sha256').update(c.raw).digest('hex');
function peer(cert, authorized = true) {
  return Object.create(TLSSocket.prototype,Object.getOwnPropertyDescriptors({
    authorized,encrypted:true,destroyed:false,getProtocol:()=>'TLSv1.3',
    isSessionReused:()=>false,getPeerCertificate:()=>cert
  }));
}
const base = { target,consumerId:'Cache-A',generation:'1' };
const register = { ...base,action:'REGISTER',approvalRef:'init',reason:'synthetic',principalFingerprint:pin(client) };
const retire = { ...register,action:'RETIRE',approvalRef:'retire',releaseOutstandingHistory:true };
const acquire = { ...base,action:'ACQUIRE' };
const encode = r => Buffer.from(JSON.stringify(r));
const denied = r => assert.deepEqual(r,{ok:false,error:'DENIED_OR_UNCONFIRMED'});

function setup() {
  const db = fixture();
  Object.assign(db.value,{ members:[],audit:[],acks:[],version:0,count:0 });
  db.now = 0;
  db.memberStatement = (sql,a,d,ok,role) => {
    const key = a => d.members.find(m => m.id === a[1] && m.gen === a[2] && a[0] === target);
    const change = () => ok({affectedRows:0});
    if (sql.startsWith('SELECT DATABASE')) return [[{db:target,tz:'+00:00',fk:1,uq:1,modes:'STRICT_ALL_TABLES'}]];
    if (sql.startsWith('SELECT activated_at')) {
      assert.ok(sql.endsWith(role === 'membership' ? 'FOR UPDATE' : 'FOR SHARE'));
      return [[{activated_at:1,integrity_hold:0,cleanup_enabled:0,members:String(d.count),...db.state}]];
    }
    if (sql.startsWith('SELECT CAST(registration_generation')) {
      const last = d.members.findLast(m => m.id === a[1]);
      return [last ? [last] : []];
    }
    if (sql.startsWith('INSERT INTO cache_invalidation_consumers')) {
      d.members.push({id:a[1],gen:a[2],pin:a[3],epoch:'0',lifecycle:'REGISTERING'});
      return ok();
    }
    if (sql.startsWith('UPDATE cache_invalidation_retention')) {
      d.version++;
      d.count += sql.includes('protected_count+1') ? 1 : sql.includes('protected_count-1') ? -1 : 0;
      return ok();
    }
    if (sql.startsWith('INSERT INTO cache_invalidation_membership_audit')) {
      if (d.audit.some(r => r.approval === a[5] || a[3] !== 'RETIRE' && r.pin.equals(a[2]))) throw Error('unique');
      d.audit.push({action:a[3],pin:a[2],approval:a[5]});
      return ok();
    }
    if (sql.includes("SET lifecycle='RETIRED'") || sql.includes("SET lifecycle='OFFLINE'")) {
      const rekey = a.length === 5;
      const m = key(rekey ? a.slice(1) : a);
      if (!m || m.lifecycle === 'RETIRED' || !m.pin.equals(a.at(-1))) return change();
      Object.assign(m,{lifecycle:rekey?'OFFLINE':'RETIRED',pin:rekey?a[0]:m.pin,until:null,owner_token_hash:null});
      return ok();
    }
    if (sql.startsWith('SELECT CAST(owner_epoch')) {
      const m = key(a);
      return [m && m.pin.equals(a[3]) && m.lifecycle !== 'RETIRED' ? [m] : []];
    }
    if (sql.includes("SET lifecycle='ACTIVE'")) {
      const m = key(a.slice(2));
      if (m.until > db.now) return change();
      Object.assign(m,{lifecycle:'ACTIVE',epoch:String(BigInt(m.epoch)+1n),owner_token_hash:a[0],until:db.now+a[1]});
      return ok();
    }
    if (sql.startsWith('SELECT 1 FROM cache_invalidation_consumers')) {
      const m = key(a);
      return [m?.epoch === a[3] && m.until > db.now ? [{}] : []];
    }
    if (sql.startsWith('UPDATE cache_invalidation_consumers SET last_heartbeat')) {
      const m = key(a.slice(1));
      if (m.epoch !== a[4] || m.until <= db.now) return change();
      m.until = db.now+a[0];
      return ok();
    }
    if (sql.includes('FROM cache_invalidation_outbox')) return [d.live.filter(r=>r.oid===a[1] && r.target_database===a[0])
      .map(r=>({...r,delivery_status:'pending',outbox_id:r.oid}))];
    if (sql.includes('FROM cache_invalidation_commits')) return [d.commits.filter(r=>r.oid===a[1])];
    if (sql.includes('FROM cache_invalidation_purges')) return [d.purges];
    if (sql.startsWith('SELECT event_digest FROM')) return [d.acks.filter(r=>r.id===a[1] && r.gen===a[2] && r.oid===a[3])];
    if (sql.startsWith('INSERT INTO cache_invalidation_consumer_acks')) {
      const m = key(a.slice(2));
      if (m.epoch !== a[5] || m.until <= db.now) return change();
      d.acks.push({id:m.id,gen:m.gen,epoch:m.epoch,oid:a[0],event_digest:a[1]});
      return ok();
    }
    db.unexpected.push(sql);
    throw Error('unknown SQL');
  };
  const manage = handler({...db.policy('membership'),administratorFingerprint:pin(admin)});
  const receive = handler({...db.policy('receipts'),leaseSeconds:10});
  const send = (r,c=client) => receive(peer(c),encode(r));
  const change = (r,c=admin) => manage(peer(c),encode(r));
  return { db,send,change,receive };
}

async function ready() {
  const ctx = setup(), {db,send,change} = ctx;
  const p = await confirmed(db)(request);
  assert.equal(p.outcome,'CONFIRMED_COMMITTED');
  assert.ok((await change(register)).ok);
  const { result } = await send(acquire);
  assert.ok(result);
  const owner = {...base,epoch:result.epoch,capability:result.capability};
  const [b] = p.proof.bindings;
  const receipt = {outboxId:b.id,eventId:b.event,digest:b.digest};
  return {...ctx,owner,beat:{...owner,action:'HEARTBEAT'},ack:{...owner,action:'ACK',receipt}};
}

test('B11-T01 authorized registration and audit',async()=>{
  const {db,change} = setup();
  assert.ok((await change(register)).ok);
  assert.equal(db.value.count,1);
  assert.equal(db.value.members[0].lifecycle,'REGISTERING');
  assert.equal(db.value.audit[0].action,'REGISTER');
});
test('B11-T02 only administrator can register',async()=>{
  const {db,change,send} = setup();
  denied(await change(register,client));
  denied(await send(register));
  assert.equal(db.sessions,0);
});
test('B11-T03 duplicate registration cannot replace',async()=>{
  const {db,change} = await ready();
  denied(await change({...register,approvalRef:'again',principalFingerprint:pin(other)}));
  assert.equal(db.value.version,1);
});
test('B11-T04 rekey retains obligations, fences and prohibits pin recycling',async()=>{
  const {db,change,send,beat} = await ready();
  const rotate = {...register,action:'REKEY',previousFingerprint:pin(client),principalFingerprint:pin(other),approvalRef:'rotate'};
  assert.ok((await change(rotate)).ok);
  denied(await send(beat));
  denied(await send(acquire));
  assert.equal((await send(acquire,other)).result.epoch,'2');
  denied(await change({...rotate,approvalRef:'repeat',previousFingerprint:pin(other),principalFingerprint:pin(client)}));
  assert.equal(db.value.count,1);
  assert.equal(db.value.version,2);
});
test('B11-T05 retirement requires disposition, later generation inherits no receipts',async()=>{
  const {db,change,send,ack} = await ready();
  assert.ok((await send(ack)).ok);
  denied(await change({...retire,releaseOutstandingHistory:false}));
  assert.ok((await change(retire)).ok);
  assert.equal(db.value.audit.at(-1).action,'RETIRE');
  assert.equal(db.value.count,0);
  denied(await change({...register,approvalRef:'reuse'}));
  assert.ok((await change({...register,generation:'2',principalFingerprint:pin(other),approvalRef:'new'})).ok);
  assert.equal(db.value.acks.filter(a=>a.gen==='2').length,0);
});
test('B11-T06 authorized peer double',async()=>{
  const {send,beat} = await ready();
  assert.ok((await send(beat)).ok);
});
test('B11-T07 untrusted chain rejected before checkout',async()=>{
  const {db,receive} = setup();
  denied(await receive(peer(client,false),encode(acquire)));
  assert.equal(db.sessions,0);
});
test('B11-T08 wrong certificate cannot take over',async()=>{
  const {db,send} = await ready();
  db.now=11;
  denied(await send(acquire,other));
});
test('B11-T09 expiry checked even on previously authorized peer',async t=>{
  const {send,beat} = await ready();
  t.mock.method(Date,'now',()=>Date.parse(client.validTo));
  denied(await send(beat));
});
test('B11-T10 request cannot supply fingerprint or peer',async()=>{
  const {send,db} = setup();
  denied(await send({...acquire,principalFingerprint:pin(client)},other));
  assert.equal(db.sessions,0);
});
test('B11-T11 acquisition increments epoch and hashes token',async()=>{
  const {owner,db} = await ready();
  assert.equal(owner.epoch,'1');
  assert.ok(owner.capability.length === 64 && db.value.members[0].owner_token_hash.length === 32);
});
test('B11-T12 concurrent acquisitions serialize, exactly one succeeds',async()=>{
  const {change,send} = setup();
  await change(register);
  const results = await Promise.all([send(acquire),send(acquire)]);
  assert.equal(results.filter(r=>r.ok).length,1);
});
test('B11-T13 heartbeat renews',async()=>{
  const {send,db,beat} = await ready();
  db.now=4;
  assert.ok((await send(beat)).ok);
  assert.equal(db.value.members[0].until,14);
});
test('B11-T14 expired heartbeat fails',async()=>{
  const {send,db,beat} = await ready();
  db.now=10;
  denied(await send(beat));
});
test('B11-T15 exact receipt binds epoch and digest',async()=>{
  const {send,db,ack} = await ready();
  assert.equal((await send(ack)).result.duplicate,false);
  const a = db.value.acks[0];
  assert.equal(a.epoch,ack.epoch);
  assert.equal(a.event_digest.toString('hex'),ack.receipt.digest);
});
test('B11-T16 identical duplicate succeeds, conflict fails',async()=>{
  const {send,db,ack} = await ready();
  await send(ack);
  assert.equal((await send(ack)).result.duplicate,true);
  db.value.acks[0].event_digest.fill(0);
  denied(await send(ack));
  assert.equal(db.value.acks.length,1);
});
for (const [id,label,alter] of [
  ['17','consumer',a=>a.consumerId='cache-a'],['18','generation',a=>a.generation='2'],
  ['19','epoch',a=>a.epoch='2'],['20','capability',a=>a.capability='1'.repeat(64)],
  ['21','digest',a=>a.receipt.digest=a.receipt.digest.slice(0,16)+'0'.repeat(48)],
  ['22','missing ledger',(_,db)=>db.value.commits=[]],['23','target',a=>a.target='other']
]) test('B11-T'+id+' reject '+label,async()=>{
  const {send,db,ack} = await ready();
  alter(ack,db);
  denied(await send(ack));
  assert.equal(db.value.acks.length,0);
});
test('B11-T24 takeover invalidates both prior token and epoch',async()=>{
  const {send,db,ack,beat} = await ready();
  db.now=11;
  const {result} = await send(acquire);
  assert.equal(result.epoch,'2');
  denied(await send(ack));
  denied(await send({...beat,epoch:'2'}));
  assert.ok((await send({...ack,epoch:'2',capability:result.capability})).ok);
});
test('B11-T25 expiry preserves protection',async()=>{
  const {send,db,ack} = await ready();
  db.now=999;
  denied(await send(ack));
  assert.equal(db.value.count,1);
  assert.equal(db.value.version,1);
});
test('B11-T26 retired member cannot ACK',async()=>{
  const {send,change,ack} = await ready();
  await change(retire);
  denied(await send(ack));
});
test('B11-T27 retirement and ACK honor one serialized order',async()=>{
  const {send,change,ack,db} = await ready();
  const [released,answer] = await Promise.all([change(retire),send(ack)]);
  assert.ok(released.ok);
  assert.equal(db.value.acks.length,answer.ok?1:0);
  denied(await send(ack));
  assert.equal(db.value.count,0);
});
test('B11-T28 denied audit rolls membership back, reject producer pool',async()=>{
  const {change,db} = setup();
  db.fail='INSERT INTO cache_invalidation_membership_audit';
  denied(await change(register));
  assert.equal(db.value.members.length,0);
  assert.equal(db.value.count,0);
  assert.throws(()=>handler(db.policy('images')));
});
test('B11-T29 no capability in persistence or errors',async()=>{
  const {send,ack,db,owner} = await ready();
  const answer = await send(ack,other);
  denied(answer);
  assert.ok(!JSON.stringify([answer,db.value,db.log]).includes(owner.capability));
  assert.ok(!db.value.members[0].owner_token_hash.equals(Buffer.from(owner.capability,'hex')));
});
test('B11-T30 invalid, duplicate or oversized input denied before checkout',async()=>{
  const {receive,db} = setup();
  for (const frame of ['{','x'.repeat(4097),'{"action":"ACK",'+JSON.stringify(acquire).slice(1),
    JSON.stringify({...acquire,generation:1}),JSON.stringify({...acquire,consumerId:"bad'"})])
    denied(await receive(peer(client),Buffer.from(frame)));
  assert.equal(db.sessions,0);
});
test('B11-T31 keep high generation, epoch and ACK IDs exact on every predicate',async()=>{
  const {db,send,change} = setup();
  db.next = 18446744073709551600n;
  const [b] = (await confirmed(db)(request)).proof.bindings;
  const generation = '9223372036854775808';
  db.value.members.push({id:base.consumerId,gen:'9223372036854775807',lifecycle:'RETIRED'});
  const start = db.log.length;
  assert.ok((await change({...register,generation})).ok);
  db.value.members.at(-1).epoch = '18446744073709551614';
  const {result} = await send({...acquire,generation});
  const owner = {...base,generation,epoch:result.epoch,capability:result.capability};
  assert.ok((await send({...owner,action:'HEARTBEAT'})).ok);
  const msg = {...owner,action:'ACK',receipt:{outboxId:b.id,digest:b.digest,eventId:b.event}};
  assert.ok((await send(msg)).ok);
  assert.ok((await send(msg)).result.duplicate);
  assert.equal(db.value.acks.length,1);
  assert.equal(db.value.acks[0].oid,'18446744073709551600');
  const sql = db.log.slice(start).map(r=>r.sql).join('\n');
  assert.ok(sql.includes('owner_epoch=CAST(CAST(? AS CHAR) AS UNSIGNED)'));
  assert.ok(sql.includes('registration_generation=CAST(CAST(? AS CHAR) AS UNSIGNED)'));
  assert.ok(sql.includes('outbox_id=CAST(CAST(? AS CHAR) AS UNSIGNED)'));
  assert.ok(!sql.includes('CAST(? AS UNSIGNED)'));
});
test('B11-T31 unsigned epoch max and overflow',async()=>{
  const {send,db} = await ready();
  db.value.members[0].epoch='18446744073709551614';
  db.now=11;
  assert.equal((await send(acquire)).result.epoch,'18446744073709551615');
  db.now=22;
  denied(await send(acquire));
});
for (const fail of ['clear','persist',null]) test((fail?'B11-T32 ':'B11-T33 ')+'processing order '+(fail||'success'),async()=>{
  const {send,db,owner} = await ready(), calls=[];
  const row = {...db.value.live[0],outbox_id:db.value.live[0].oid,delivery_status:'published'};
  const task = processThenAck({owner,row,current:()=>true,
    cache:{clear(opts){assert.ok(opts.markKilled);calls.push('clear');if(fail==='clear')throw Error();return 0;},
      setRecoveryDegraded(){calls.push('bypass');}},
    persist:async()=>{calls.push('persist');return fail!=='persist';},
    send:async r=>{calls.push('ack');return send(r);} });
  if(fail) {
    await assert.rejects(task,/UNCONFIRMED/);
    assert.deepEqual(calls,fail==='clear'?['clear','bypass']:['clear','persist','bypass']);
    assert.equal(db.value.acks.length,0);
  } else {
    await task;
    assert.deepEqual(calls,['clear','persist','ack']);
    assert.equal(db.value.acks.length,1);
  }
});
test('B11-T34 broker disabled by default',()=>assert.throws(()=>startPrivateBroker(),/DISABLED/));

test('P15 closes a failed handshake before it can occupy a broker slot',async t=>{
  const db = fixture();
  let disposed = 0;
  t.mock.method(Server.prototype,'listen',function(options,ready) {
    assert.equal(options.host,'127.0.0.1');
    assert.equal(options.port,14311);
    this.emit('tlsClientError',Object.assign(Error(),{code:'ERR_TLS_HANDSHAKE_TIMEOUT'}),
      {destroy(){disposed++;}});
    ready();
    return this;
  });
  await startPrivateBroker({authorized:true,ca:admin.toString(),caPin:pin(admin),
    policy:{...db.policy('receipts'),leaseSeconds:5}});
  assert.equal(disposed,1);
});
test('B11-T35 offline boundary rejects plain object and resumed session, real TLS pending',async()=>{
  const {receive,db} = setup();
  denied(await receive({authorized:true},encode(acquire)));
  const socket = peer(client);
  socket.isSessionReused = ()=>true;
  denied(await receive(socket,encode(acquire)));
  assert.equal(db.sessions,0);
});
test('B11-T36 long absence never releases membership or held receipts',async()=>{
  const {send,db,ack} = await ready();
  db.now=365*86400;
  db.state={integrity_hold:1};
  denied(await send(acquire));
  denied(await send(ack));
  assert.equal(db.value.count,1);
  assert.equal(db.value.audit.length,1);
  assert.equal(db.value.live.length,1);
});
test('B13 a latched incident prevents a membership change from releasing obligations',async()=>{
  const {db,change}=await ready();
  db.state={integrity_hold:1};
  denied(await change(retire));
  assert.equal(db.value.count,1);
  assert.equal(db.value.audit.length,1);
});

test('P13 processing refuses a foreign owner scope before invalidation or ACK',async()=>{
  const {db,owner} = await ready();
  const row = {...db.value.live[0],outbox_id:db.value.live[0].oid,delivery_status:'published'};
  let invalidations = 0, sends = 0;
  const cache = { clear() { invalidations++; return 0; }, setRecoveryDegraded() {} };
  const task = processThenAck({row,owner:{...owner,target:'foreign'},cache,current:()=>true,
    persist:async()=>true,send:async()=>{ sends++; }});
  await assert.rejects(task,/UNCONFIRMED/);
  assert.equal(invalidations,0);
  assert.equal(sends,0);
});

test('P13 ACK rejects malformed arrays even when the legacy digest would normalize to empty',async()=>{
  const {db,send,ack} = await ready();
  const live = db.value.live[0];
  const payload = JSON.parse(live.payload_json);
  live.payload_json = JSON.stringify({...payload,affectedPlaceIds:'malformed'});
  denied(await send(ack));
  assert.equal(db.value.acks.length,0);
});
