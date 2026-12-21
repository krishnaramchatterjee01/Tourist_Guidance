import { createHash } from 'node:crypto';
import { check, target } from './session.js';
import { transaction, readState, stateTable, change, page, roster, clock, utc } from './stream.js';
import { exactId, validateReceipt } from '../consumerAuthority.js';

export const syntheticLimits = Object.freeze({warning:70,critical:85,stop:90,hysteresis:5,freshMs:30000});
const levels = ['healthy','warning','critical','suspended'];
const natural = n => Number.isSafeInteger(n) && n>=0;
const unusable = Object.freeze({level:'suspended',admit:false,clean:false,delivery:true,reason:'TELEMETRY'});
export function capacity(sample,limits,now) {
  if (!sample || !limits) return unusable;
  const {warning,critical,stop,hysteresis,freshMs} = limits;
  const {total,used,ledger,receipts,backup,ingest,drain,growth,at,previous} = sample;
  if (![total,used,ledger,receipts,backup,ingest,drain,growth,at,now,freshMs,warning,critical,stop,hysteresis].every(natural) ||
      !total || used>total || ledger+receipts>used || at>now || !freshMs || now-at>freshMs ||
      !levels.includes(previous) || !(0<hysteresis && hysteresis<warning && warning<critical && critical<stop && stop<=100)) return unusable;
  const crossed = threshold => BigInt(used)*100n >= BigInt(total)*BigInt(threshold);
  let rank = [warning,critical,stop].filter(crossed).length;
  const old = levels.indexOf(previous);
  if (rank<old && (crossed([0,warning,critical,stop][old]-hysteresis) ||
      (old===3 && sample.recoveryApproved!==true))) rank=old;
  return {level:levels[rank],admit:rank<3,clean:rank<3,delivery:true,used,available:total-used,
    ledger,receipts,backup,ingest,drain,exhaustionSeconds:growth ? Math.floor((total-used)/growth) : null};
}

export const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const binary = (v,n) => {
  check(Buffer.isBuffer(v) && v.length===n,'BINARY');
  return v.toString('hex');
};
const ascii = b => {
  check(Buffer.isBuffer(b) && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(b.toString('latin1')),'IDENTITY');
  return b.toString('latin1');
};
const scoped = r => check(Buffer.from(target).equals(r.target_database),'TARGET');
export const member = r => ascii(r.consumer_id)+'/'+exactId(r.registration_generation);
export const auditSeal = r => fingerprint([target,member(r),r.membership_version,r.action_type,
  binary(r.principal_sha256,32),binary(r.actor_sha256,32),ascii(r.approval_ref),r.reason,r.recorded_at]);

// External signed approvals and roster come only from the trusted controller.
// Reconstruct all generations, including the pin and explicit retirement trail.
export function reconcileMembers(state,{members,audit},approved) {
  check(approved?.target===target && Array.isArray(approved.roster) && Array.isArray(approved.audit) &&
    state.v===String(audit.length) && approved.audit.length===audit.length,'AUDIT');
  const history=new Map(),latest=new Map(),pins=new Set(),refs=new Set();
  for (const [i,r] of audit.entries()) {
    scoped(r);
    const k=member(r), id=ascii(r.consumer_id), pin=binary(r.principal_sha256,32);
    const prior=history.get(k), last=latest.get(id), ref=ascii(r.approval_ref);
    check(r.membership_version===String(i+1) && !refs.has(ref) && approved.audit[i]===auditSeal(r) &&
      utc(r.recorded_at)>0 && r.reason.trim(),'JOURNAL');
    refs.add(ref);
    if (r.action_type==='REGISTER') {
      check(!prior && (!last || last.retired) && BigInt(r.registration_generation)===BigInt(last?.gen??0)+1n,'GENERATION');
      const next={gen:r.registration_generation,pin};
      history.set(k,next);
      latest.set(id,next);
    } else {
      check(prior && !prior.retired && prior===last,'TRANSITION');
      if (r.action_type==='REKEY') prior.pin=pin;
      else {
        check(r.action_type==='RETIRE' && prior.pin===pin && approved.releases?.includes(ref),'RETIRE');
        prior.retired=true;
      }
    }
    if (r.action_type!=='RETIRE') {
      check(!pins.has(pin),'PIN_REUSE');
      pins.add(pin);
    }
  }
  const all=new Map(), active=new Map();
  for (const r of members) {
    scoped(r);
    const k=member(r), prior=history.get(k), retired=r.lifecycle==='RETIRED';
    check(!all.has(k) && prior && prior.pin===binary(r.principal_sha256,32) &&
      ['ACTIVE','REGISTERING','OFFLINE','RETIRED'].includes(r.lifecycle) &&
      Boolean(prior.retired)===retired && retired===(r.retired_at!==null),'MEMBER');
    if (r.owner_epoch!=='0') exactId(r.owner_epoch);
    if (r.lifecycle==='ACTIVE') {
      check(exactId(r.owner_epoch) && binary(r.owner_token_hash,32) &&
        utc(r.lease_expires_at)>utc(r.last_heartbeat_at),'LEASE');
    } else check(r.owner_token_hash===null && r.lease_expires_at===null &&
      (r.lifecycle!=='REGISTERING' || r.owner_epoch==='0'),'FENCE');
    all.set(k,r);
    if (!retired) active.set(k,r);
  }
  check(all.size===history.size && String(active.size)===state.n && approved.roster.length===active.size &&
    new Set(approved.roster.map(m=>m.key)).size===active.size &&
    approved.roster.every(m=>active.has(m.key) && history.get(m.key).pin===m.pin),'MEMBERSHIP');
  return {all,active};
}

export function eventSeal(r) {
  return fingerprint([target,r.id,r.operation_id,r.operation_type,r.event_id,r.event_digest]);
}
export function validateLive(r) {
  check(r.target_database===target,'TARGET');
  // Quarantine is never delivery authority. Validate its payload independently.
  check(['pending','published','acknowledged','failed_permanent','foreign_ignored'].includes(r.delivery_status),'STATUS');
  validateReceipt({...r,outbox_id:r.id,delivery_status:'pending'},target,
    {outboxId:r.id,eventId:r.event_id,digest:r.event_digest});
}
export function reconcileEvent(g,roster,proof,version) {
  const {outbox:o,commits:c,purges:p,receipts,id}=g;
  exactId(id);
  check(c && Boolean(o)!==Boolean(p) && c.outbox_id===id && ['BASELINE','COMMIT'].includes(c.evidence_source),'DISPOSITION');
  scoped(c);
  const digest=binary(c.event_digest,32);
  check(proof?.seal===eventSeal({...c,id,event_digest:digest}) && proof.source===c.evidence_source,'COMMIT');
  if (p) {
    scoped(p);
    const approved=proof.purge;
    check(!receipts.length && p.outbox_id===id && digest===binary(p.event_digest,32) &&
      BigInt(exactId(p.membership_version))<=BigInt(version) && approved?.version===p.membership_version &&
      approved.reference===ascii(p.authorization_ref) && approved.at===p.purged_at && utc(p.purged_at)>0,'PURGE');
    return {missing:[],purged:true};
  }
  validateLive(o);
  check(!proof.purge && o.id===id && eventSeal(o)===proof.seal,'LIVE');
  const seen=new Set();
  for (const r of receipts) {
    scoped(r);
    const k=member(r), m=roster.all.get(k);
    check(m && !seen.has(k) && r.outbox_id===id && binary(r.event_digest,32)===digest &&
      BigInt(exactId(r.owner_epoch))<=BigInt(m.owner_epoch) && utc(r.acknowledged_at)>0,'ACK');
    seen.add(k);
  }
  return {missing:[...roster.active.keys()].filter(k=>!seen.has(k)),purged:false};
}

export function activated(s,proof) {
  check(s.integrity_hold===0 && proof?.id===binary(s.activation_id,16) &&
    proof.id!=='0'.repeat(32) && proof.at===s.activated_at && utc(proof.at)>0 && proof.target===target,'BOUNDARY');
}

export async function inventory(c,s,book,{lock=false,visit=()=>{},beforeActivation=false,boundary=null}={}) {
  const members=reconcileMembers(s,await roster(c,lock),book);
  const stamp=await clock(c),now=utc(stamp);
  const stats=new Map([...members.active].map(([key,m])=>[key,{consumer:fingerprint(key),
    lifecycle:m.lifecycle==='ACTIVE' && utc(m.lease_expires_at)<=now?'OFFLINE':m.lifecycle,missing:0,oldestMs:0}]));
  let after='0',events=0,live=0,outstanding=0,oldestMs=0,quarantined=0;
  const digest=createHash('sha256');
  const original=createHash('sha256');
  let originalCount=0;
  for (;;) {
    const groups=await page(c,after,64,lock==='members'?false:lock);
    for (const g of groups) {
      const o=g.outbox,proof=await book.event(g.id);
      if (beforeActivation) check(!g.receipts.length && !g.purges && proof?.disposition==='confirmed' &&
        proof.quarantined===false,'PREEXISTING_DISPOSITION');
      if (beforeActivation && !g.commits) {
        check(o && !g.receipts.length && !g.purges && proof?.source==='BASELINE' &&
          proof.seal===eventSeal(o),'INVENTORY');
        validateLive(o);
        await beforeActivation(o);
        g.commits={...o,target_database:Buffer.from(target),outbox_id:g.id,
          event_digest:Buffer.from(o.event_digest,'hex'),evidence_source:'BASELINE'};
      }
      const {missing}=reconcileEvent(g,members,proof,s.v);
      digest.update(proof.seal);
      // Commits survive deletion. An independently identified subset, never
      // a time or ID watermark, must still reproduce the original cutover.
      if (boundary && (book.count===boundary.count || proof.atBoundary===true)) {
        original.update(proof.seal);
        originalCount++;
      }
      if (o) {
        live++;
        if (['failed_permanent','foreign_ignored'].includes(o.delivery_status) ||
            proof.quarantined!==false || proof.disposition!=='confirmed') quarantined++;
        const lag=now-utc(o.created_at);
        check(lag>=0,'CREATED');
        if (missing.length) oldestMs=Math.max(oldestMs,lag);
        for (const key of missing) {
          const m=stats.get(key);
          m.missing++;m.oldestMs=Math.max(m.oldestMs,lag);
        }
        outstanding+=missing.length;
        await visit(g,missing,stamp);
      }
      events++;after=g.id;
    }
    if (groups.length<64) break;
  }
  const seal=digest.digest('hex');
  check(events===book.count && seal===book.root,'COMPLETENESS');
  if (boundary) check(originalCount===boundary.count && original.digest('hex')===boundary.root,'BOUNDARY');
  return {stamp,events,live,outstanding,oldestMs,quarantined,seal,consumers:[...stats.values()]};
}

const controllers=new WeakMap();
export function trusted(controller,independent) {
  return controllers.has(controller) && (!independent || controllers.get(controller)===independent);
}
export function safety({monitor,freeze,independent,limits}={}) {
  check(independent && monitor?.role==='monitor' && freeze?.role==='freeze','DISABLED');
  let stopped=false;
  async function incident() {
    stopped=true;
    const note={target,reason:'STREAM_INTEGRITY',at:Date.now()};
    const [journal,hold]=await Promise.allSettled([
      Promise.resolve().then(()=>independent.appendIncident(note)),
      transaction(freeze,'freeze',async c=>{
        const s=await readState(c,' FOR UPDATE');
        if (!s.integrity_hold) await change(c,'UPDATE '+stateTable+
          ' SET cleanup_enabled=0, integrity_hold=1 WHERE target_database=? AND integrity_hold=0',[target]);
      })
    ]);
    let latched=false;
    if (hold.status==='fulfilled') {
      try {
        const s=await transaction(monitor,'monitor',c=>readState(c));
        latched=s.integrity_hold===1 && s.cleanup_enabled===0;
      } catch { throw new Error('S4_FREEZE_UNCONFIRMED'); }
    }
    check(latched && journal.status==='fulfilled' && journal.value===true,'INCIDENT_UNCONFIRMED');
    return true;
  }
  async function guard(work) {
    check(!stopped,'STOPPED');
    try { return await work(); }
    catch (e) {
      await incident();
      throw new Error(e.message==='S4_OUTCOME_UNKNOWN'?'S4_OUTCOME_UNKNOWN':'S4_INTEGRITY_HOLD');
    }
  }
  async function budget(stamp) {
    check(!stopped,'STOPPED');
    const decision=capacity(await independent.sample(),limits,utc(stamp));
    check(await independent.report(decision)===true,'TELEMETRY');
    return decision;
  }
  async function inspect() {
    const report=await guard(()=>transaction(monitor,'monitor',async c=>{
      const state=await readState(c);
      activated(state,await independent.activation());
      return inventory(c,state,await independent.book());
    }));
    check(await independent.report(report)===true,'TELEMETRY');
    return {...report,capacity:await budget(report.stamp)};
  }
  async function admit(s,stamp) {
    activated(s,await independent.activation());
    const now=utc(stamp),health=await independent.health();
    check(health?.target===target && health.activation===s.activation_id.toString('hex') &&
      health.version===s.v && health.healthy===true && natural(health.at) &&
      health.at<=now && now-health.at<=limits?.freshMs && (await budget(stamp)).admit && !stopped,'ADMISSION');
  }
  const service=Object.freeze({incident,guard,budget,inspect,admit});
  controllers.set(service,independent);
  return service;
}
