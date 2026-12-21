import { check,target } from './session.js';
import { exactId,unsignedParameter } from '../consumerAuthority.js';
import { change,clock,readGroups,readState,roster,transaction,utc } from './stream.js';
import { activated,fingerprint,inventory,reconcileEvent,reconcileMembers,trusted } from './safety.js';

const hour=3600000;
const blocked = reason => ({reason,eligible:[],deleted:[]});
function eligible(row,missing,cutoff,hours,proof) {
  if (row.delivery_status!=='published' || row.published_at===null || row.expires_at===null ||
      missing.length || proof?.disposition!=='confirmed' || proof.quarantined!==false) return false;
  const at=utc(cutoff),published=utc(row.published_at);
  return published>=utc(row.created_at) && at-published>=hours*hour && utc(row.expires_at)<=at;
}

async function purge(c,g,version,approval) {
  const arg=unsignedParameter(g.id),digest=g.commits.event_digest;
  await change(c,'INSERT INTO cache_invalidation_purges '+
    '(target_database,outbox_id,event_digest,membership_version,authorization_ref,purged_at) '+
    'VALUES (?,'+arg+',?,'+unsignedParameter(version)+',?,?)',
    [target,g.id,digest,version,approval.reference,approval.at]);
  await change(c,'DELETE FROM cache_invalidation_consumer_acks WHERE target_database=? '+
    'AND outbox_id='+arg+' AND event_digest=? LIMIT '+g.receipts.length,
    [target,g.id,digest],g.receipts.length);
  await change(c,'DELETE FROM cache_invalidation_outbox WHERE id='+arg+' AND CAST(target_database AS BINARY)=? '+
    "AND event_id=? AND event_digest=? AND delivery_status='published' AND published_at=? AND expires_at=? LIMIT 1",
    [g.id,target,g.outbox.event_id,g.outbox.event_digest,g.outbox.published_at,g.outbox.expires_at]);
}

// Only the controller can supply this role and the independent, durable approval
// service. A preview is never accepted as input to execution.
export function retention({writer,independent,safety,limit=32}={}) {
  check(writer?.role==='cleanup' && trusted(safety,independent) &&
    Number.isSafeInteger(limit) && limit>0 && limit<=128,'DISABLED');
  return async function clean({dryRun=true}={}) {
    check(typeof dryRun==='boolean','PREVIEW');
    return safety.guard(async()=>{
      const result=await transaction(writer,'cleanup',async c=>{
        const state=await readState(c,' FOR SHARE');
        if (!state.cleanup_enabled || state.integrity_hold || !state.activation_id || state.n==='0') return blocked('STATE');
        const boundary=await independent.activation();
        activated(state,boundary);
        const policy=await independent.cleanup();
        if (policy?.id!==boundary.id || policy.target!==target || policy.enabled!==true ||
            state.v!==policy.version || !Number.isSafeInteger(policy.hours) || policy.hours<168 ||
            !Number.isSafeInteger(policy.hours*hour)) return blocked('POLICY');
        const [[lock]]=await c.execute('SELECT GET_LOCK(?,5) acquired',['s412.'+target]);
        if (![1,'1'].includes(lock?.acquired)) return blocked('BUSY');
        // The shared state lock excludes roster changes. The stream lock
        // serializes cleaners and writers. Member locks exclude new ACKs.
        const book=await independent.book();
        const members=reconcileMembers(state,await roster(c,true),book);
        if (!members.active.size) return blocked('EMPTY');
        const cutoff=await clock(c);
        if (!(await safety.budget(cutoff)).clean) return blocked('CAPACITY');
        const ids=[];
        await inventory(c,state,book,{visit:async(g,missing)=>{
          if (ids.length<limit && eligible(g.outbox,missing,cutoff,policy.hours,await book.event(g.id))) ids.push(g.id);
        }});
        if (!ids.length) return blocked('PROTECTED');
        const candidates=await readGroups(c,ids,true);
        const plan=[];
        for(const g of candidates) {
          const proof=await book.event(g.id);
          const {missing}=reconcileEvent(g,members,proof,state.v);
          check(g.receipts.length>=members.active.size && eligible(g.outbox,missing,cutoff,policy.hours,proof),'STALE');
          plan.push({target,id:exactId(g.id),digest:g.outbox.event_digest,version:state.v,at:cutoff,
            activation:boundary.id,receipts:g.receipts.length});
        }
        if (!(await safety.budget(await clock(c))).clean) return blocked('CAPACITY');
        const approval=await independent.authorizePurge(plan.map(x=>({...x})));
        if (!approval || typeof approval.reference!=='string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(approval.reference) ||
            approval.plan!==fingerprint(plan) ||
            approval.target!==target || approval.version!==state.v || approval.at!==cutoff ||
            approval.activation!==boundary.id) return blocked('APPROVAL');
        if (dryRun) return {cutoff,eligible:ids,deleted:[]};
        // Durable write-ahead intent keeps a lost acknowledgment recoverable.
        check(await independent.preparePurge(approval,plan)===true,'PURGE_INTENT');
        for(const g of candidates) await purge(c,g,state.v,approval);
        return {cutoff,eligible:ids,deleted:ids,reference:approval.reference};
      });
      if (result.deleted.length) check(await independent.confirmPurge(result)===true,'PURGE_CONFIRMATION');
      return result;
    });
  };
}
