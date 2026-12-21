import { isDeepStrictEqual } from 'node:util';
import { check,target } from './session.js';
import { change,clock,readState,stateTable,transaction,utc } from './stream.js';
import { activated,inventory,trusted } from './safety.js';
import { exactId,unsignedParameter } from '../consumerAuthority.js';

const hex = (x,n) => typeof x==='string' && x.length===n && /^[0-9a-f]+$/.test(x);
const valid = b => b?.target===target && hex(b.id,32) && !/^0+$/.test(b.id) && utc(b.at)>0;
const matches = (s,b) => s.activation_id?.equals(Buffer.from(b.id,'hex')) && s.activated_at===b.at;
const denied = Object.freeze({status:'DENIED',cleanup:false});
const unknown = Object.freeze({status:'OUTCOME_UNKNOWN',cleanup:false,retryAllowed:false});
const complete = duplicate => ({status:'CONFIRMED_COMMITTED',duplicate,cleanup:false});

async function baseline(c,o) {
  await change(c,'INSERT INTO cache_invalidation_commits '+
    '(target_database,outbox_id,operation_id,operation_type,event_id,event_digest,evidence_source,recorded_at) '+
    'VALUES (?,'+unsignedParameter(o.id)+",?,?,?,?,'BASELINE',UTC_TIMESTAMP(3))",
    [target,o.id,o.operation_id,o.operation_type,o.event_id,Buffer.from(o.event_digest,'hex')]);
}

// Separate protected authority supplies a verified, immutable cutover record.
// No activation or admission can be inferred from finding an S row alone.
export function activation({writer,monitor,safety,independent}={}) {
  check(writer?.role==='activate' && monitor?.role==='monitor' && trusted(safety,independent),'DISABLED');
  const verify = async requested => {
    const b=await independent.activation();
    return valid(b) && b.id===requested.id && b.at===requested.at && b.target===requested.target &&
      hex(b.root,64) && exactId(b.version) && Number.isSafeInteger(b.count) && b.count>=0 ? b : null;
  };
  async function resolve(requested) {
    const b=await verify(requested);
    if (!b) return denied;
    return transaction(monitor,'monitor',async c=>{
      const s=await readState(c);
      if (!s.activation_id) return unknown;
      if (!matches(s,b) || s.integrity_hold!==0) return denied;
      check(s.n!=='0' && BigInt(s.v)>=BigInt(b.version),'BOUNDARY');
      await inventory(c,s,await independent.book(),{boundary:b});
      return {...complete(true),cleanup:s.cleanup_enabled===1};
    });
  }
  async function activate(requested) {
    const b=structuredClone(await verify(requested));
    if (!b) return denied;
    return safety.guard(async()=>{
      let result;
      try {
        result=await transaction(writer,'activate',async c=>{
          const s=await readState(c,' FOR UPDATE');
          if (s.integrity_hold || s.n==='0') return denied;
          if (s.activation_id) return matches(s,b)?complete(true):denied;
          if (s.cleanup_enabled || s.v!==b.version) return denied;
          const ready=await independent.cutover(b);
          const required=['schema','history','backup','roster','quiesced','drained','protectedWriters','roles','healthy'];
          if (!required.every(k=>ready?.[k]===true)) return denied;
          const book=await independent.book();
          if (book.count!==b.count || book.root!==b.root || !isDeepStrictEqual(await verify(requested),b)) return denied;
          const time=await clock(c);
          if (utc(b.at)>utc(time) || !(await safety.budget(time)).admit) return denied;
          const r=await inventory(c,s,book,{lock:'share',beforeActivation:o=>baseline(c,o)});
          check(r.live===r.events && !r.quarantined,'BASELINE');
          const after=await inventory(c,s,book,{lock:'share'});
          check(after.seal===b.root && after.events===b.count && after.live===b.count,'READ_BACK');
          check(await independent.confirmCutover(b)===true,'DRAIN');
          await change(c,'UPDATE '+stateTable+' SET activation_id=?, activated_at=? WHERE target_database=? '+
            'AND activation_id IS NULL AND activated_at IS NULL AND cleanup_enabled=0 AND integrity_hold=0 AND protected_count>0',
            [Buffer.from(b.id,'hex'),b.at,target]);
          return complete(false);
        });
      } catch (e) {
        if (e.message!=='S4_OUTCOME_UNKNOWN') throw e;
        return resolve(requested);
      }
      if (result.status!=='CONFIRMED_COMMITTED') return result;
      const proof=await resolve(requested);
      return proof.status==='CONFIRMED_COMMITTED'?{...proof,duplicate:result.duplicate}:proof;
    });
  }
  return Object.freeze({activate,resolve:request=>safety.guard(()=>resolve(request))});
}

// Pausing is always allowed to the policy owner. Enabling requires a new,
// independently approved roster version after each membership transition.
export function cleanupPolicy({writer,independent,safety}={}) {
  check(writer?.role==='enable' && trusted(safety,independent),'DISABLED');
  return enable=>safety.guard(()=>transaction(writer,'enable',async c=>{
    check(typeof enable==='boolean','OPERATION');
    const s=await readState(c,' FOR UPDATE');
    if (!enable) {
      if (s.cleanup_enabled) await change(c,'UPDATE '+stateTable+
        ' SET cleanup_enabled=0 WHERE target_database=? AND cleanup_enabled=1',[target]);
      return false;
    }
    if (s.integrity_hold || !s.activation_id || s.n==='0') return false;
    const boundary=await independent.activation();
    activated(s,boundary);
    const approved=await independent.cleanup();
    if (approved?.target!==target || approved.id!==boundary.id || approved.version!==s.v ||
        approved.enabled!==true || !(await safety.budget(await clock(c))).clean) return false;
    await inventory(c,s,await independent.book(),{lock:'share'});
    if (!s.cleanup_enabled) await change(c,'UPDATE '+stateTable+
      ' SET cleanup_enabled=1 WHERE target_database=? AND integrity_hold=0 AND cleanup_enabled=0 AND protected_count>0',[target]);
    return true;
  }));
}
