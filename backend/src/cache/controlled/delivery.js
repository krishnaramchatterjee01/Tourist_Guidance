import { check,target } from './session.js';
import { page,readState,roster,transaction } from './stream.js';
import { trusted,activated,reconcileMembers,reconcileEvent,inventory } from './safety.js';
import { exactId } from '../consumerAuthority.js';
import { processThenAck } from './broker.js';

function hint(value) {
  try { return exactId(value); }
  catch { return '0'; }
}
function bypass(cache) {
  cache.setRecoveryDegraded(true,'HISTORY_UNCONFIRMED');
  return cache.clear({markKilled:true});
}

// Hints only choose useful additional work. A separate mandatory page advances
// through a finite cycle even when the forward tail grows faster than delivery.
export function delivery({reader,independent,safety,owner,current,send,cache,persist,checkpoint,limit=32}={}) {
  check(reader?.role==='delivery' && trusted(safety,independent) && owner?.target===target &&
    typeof owner.consumerId==='string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(owner.consumerId) &&
    exactId(owner.generation) && exactId(owner.epoch) && /^[a-f0-9]{64}$/.test(owner.capability) &&
    [send,current,persist,checkpoint].every(f=>typeof f==='function') && Number.isInteger(limit) &&
    limit>=1 && limit<=64,'DISABLED');
  const lease=Object.freeze({...owner});
  const key=lease.consumerId+'/'+lease.generation;
  let cursor='0',until='0',busy=false;
  async function poll(hints={}) {
    check(!busy,'OVERLAP');
    busy=true;
    try {
      check(current()===true,'FENCED');
      const beat=await send({...lease,action:'HEARTBEAT'});
      check(beat?.ok===true && beat.result?.epoch===lease.epoch && current()===true,'FENCED');
      const plan=await safety.guard(()=>transaction(reader,'delivery',async c=>{
        const s=await readState(c);
        activated(s,await independent.activation());
        const book=await independent.book(),members=reconcileMembers(s,await roster(c),book);
        const m=members.active.get(key);
        if (!m || m.lifecycle!=='ACTIVE' || m.owner_epoch!==lease.epoch) return null;
        if (until==='0') {
          const [last]=await c.execute('SELECT CAST(outbox_id AS CHAR) top_id FROM cache_invalidation_commits ORDER BY outbox_id DESC LIMIT 1');
          until=last.length?exactId(last[0].top_id):'0';
        }
        const cyclic=await page(c,cursor,limit);
        const seen=new Map();
        for(const g of cyclic)seen.set(g.id,g);
        for(const after of new Set([hint(hints?.forward),hint(hints?.gap)])) {
          if (after!==cursor) for(const g of await page(c,after,limit)) seen.set(g.id,g);
        }
        const ready=[],quarantined=[];
        for(const g of seen.values()) {
          const proof=await book.event(g.id);
          const {missing}=reconcileEvent(g,members,proof,s.v);
          if (!missing.includes(key)) continue;
          const row=g.outbox;
          if (proof.disposition!=='confirmed' || proof.quarantined!==false ||
              row.delivery_status==='failed_permanent'||row.delivery_status==='foreign_ignored') quarantined.push(g.id);
          else ready.push({...row,outbox_id:g.id});
        }
        const last=cyclic.at(-1)?.id;
        const wrap=!last||cyclic.length<limit||BigInt(last)>=BigInt(until);
        return {ready,quarantined,next:wrap?'0':last,wrap,primary:new Set(cyclic.map(g=>g.id))};
      }));
      check(plan,'FENCED');
      // This scan position conveys no success. Move past poison rows even on
      // failure. Durable ACKs alone suppress subsequent work for this owner.
      if (plan.quarantined.length) {
        await bypass(cache);
        check(await independent.quarantine({target,key,ids:plan.quarantined})===true,'QUARANTINE');
      }
      const acknowledged=[];
      const advance=()=>{
        cursor=plan.next;
        if(plan.wrap) until='0';
      };
      for(const row of plan.ready) {
        // Leave the next poll at the failed primary item even on a short
        // page. Hints cannot rewind this cursor or displace the next item.
        if (plan.primary.has(row.outbox_id) && BigInt(row.outbox_id)<BigInt(until)) cursor=row.outbox_id;
        else advance();
        await processThenAck({row,owner:lease,current,cache,persist,send});
        acknowledged.push(row.outbox_id);
        check(await checkpoint({key,target,outboxId:row.outbox_id})===true,'CHECKPOINT');
      }
      advance();
      return {acknowledged,quarantined:plan.quarantined,wrapped:plan.wrap};
    } catch {
      await bypass(cache);
      throw new Error('S4_DELIVERY_UNCONFIRMED');
    } finally { busy=false; }
  }
  return Object.freeze({poll});
}

// Recovery controller supplies an independently restored signed manifest.
// Never infer completeness from the scan position or an empty poll.
export async function verifyRecovery({reader,safety,independent}) {
  check(reader?.role==='delivery' && trusted(safety,independent),'AUTHORITY');
  return safety.guard(()=>transaction(reader,'delivery',async c=>{
    const s=await readState(c),proof=await independent.activation();
    activated(s,proof);
    const restored=await independent.recovery();
    check(restored?.target===target && restored.id===proof.id && restored.version===s.v &&
      restored.verifiedBackup===true && restored.verifiedJournal===true && s.n!=='0','RECOVERY');
    const report=await inventory(c,s,restored);
    return {...report,covered:report.quarantined===0 && report.outstanding===0};
  }));
}
