// Trusted composition only. No listener, pool lookup, environment or startup hook.
import { check, dedicated, target } from './session.js';
import { exactId, unsignedParameter } from '../consumerAuthority.js';

export const stateTable = 'cache_invalidation_retention_state';
export const utc = stamp => {
  check(typeof stamp === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}$/.test(stamp),'UTC');
  const n = Date.parse(stamp.replace(' ','T') + 'Z');
  check(Number.isFinite(n) && new Date(n).toISOString().replace('T',' ').slice(0,-1) === stamp,'UTC');
  return n;
};
export async function change(c,sql,args,count = 1) {
  const [r] = await c.execute(sql,args);
  check(r.warningStatus === 0 && r.affectedRows === count,'WRITE_COUNT');
}
export async function readState(c,lock = '') {
  check(['',' FOR SHARE',' FOR UPDATE'].includes(lock));
  const [rows] = await c.execute('SELECT activation_id,activated_at,cleanup_enabled,integrity_hold,' +
    'CAST(membership_version AS CHAR) v,CAST(protected_count AS CHAR) n FROM ' + stateTable +
    ' WHERE target_database=? AND singleton=1' + lock,[target]);
  const [s] = rows;
  check(rows.length === 1 && [0,1].includes(s.integrity_hold) && [0,1].includes(s.cleanup_enabled) &&
    (s.activation_id === null ? s.activated_at === null :
      Buffer.isBuffer(s.activation_id) && s.activation_id.length === 16 && utc(s.activated_at)>0),'STATE');
  if (s.v !== '0') exactId(s.v);
  if (s.n !== '0') exactId(s.n);
  return s;
}
export async function clock(c) {
  const [[r]] = await c.execute('SELECT UTC_TIMESTAMP(3) stamp');
  utc(r.stamp);
  return r.stamp;
}

// COMMIT is never retried. The controller must resolve an unknown write using
// independent evidence before reauthorizing work. Failure details stay private.
export async function transaction(policy,role,work) {
  check(policy?.authorized === true && policy.role === role,'AUTHORITY');
  const c = await dedicated(policy).getConnection();
  let pending = false, committing = false;
  try {
    await c.beginTransaction();
    pending = true;
    const value = await work(c);
    pending = false;
    committing = true;
    await c.commit();
    return value;
  } catch (error) {
    if (pending) {
      try { await c.rollback(); }
      catch { throw new Error('S4_OUTCOME_UNKNOWN'); }
    }
    if (committing) throw new Error('S4_OUTCOME_UNKNOWN');
    throw error;
  } finally { c.destroy(); }
}

// One database is one stream. Read foreign/orphan entries too so the verifier
// can alarm instead of accidentally filtering away the discrepancy.
export async function roster(c,lock = false) {
  const tail = lock ? ' FOR SHARE' : '';
  const [members] = await c.execute('SELECT * FROM cache_invalidation_consumers ' +
    'ORDER BY consumer_id,registration_generation LIMIT 1025' + tail);
  const [audit] = await c.execute('SELECT * FROM cache_invalidation_membership_audit ORDER BY membership_version LIMIT 8193' + tail);
  check(members.length<=1024 && audit.length<=8192,'ROSTER_CAPACITY');
  return {members,audit};
}

export async function page(c,after,limit,lock = false) {
  check(Number.isInteger(limit) && limit>0 && limit<=128,'PAGE');
  const param = after === '0' ? 'CAST(? AS UNSIGNED)' : unsignedParameter(after);
  const sources = ['outbox','commits','purges','consumer_acks'];
  const parts = sources.map((name,i) => {
    const id = i ? 'outbox_id' : 'id';
    return '(SELECT DISTINCT ' + id + ' AS k FROM cache_invalidation_' + name +
      ' WHERE ' + id + '>' + param + ' ORDER BY k LIMIT ' + limit + ')';
  });
  const [keys] = await c.execute('SELECT CAST(k AS CHAR) oid FROM (' + parts.join(' UNION ') +
    ') inventory ORDER BY k LIMIT ' + limit,sources.map(()=>after));
  const ids = keys.map(k=>exactId(k.oid));
  if (!ids.length) return [];
  return readGroups(c,ids,lock,after);
}

export async function readGroups(c,ids,lock,after='0') {
  check(ids.length>0 && ids.length<=128,'KEYS');
  const sources=['outbox','commits','purges','consumer_acks'];
  const groups = new Map();
  let last = BigInt(after);
  for (const id of ids) {
    check(BigInt(id)>last,'ORDER');
    last=BigInt(id);
    groups.set(id,{id,receipts:[]});
  }
  const params = ids.map(unsignedParameter).join(',');
  for (const [i,name] of sources.entries()) {
    const id = i ? 'outbox_id' : 'id';
    const suffix = lock ? (i === 0 && lock===true ? ' FOR UPDATE' : ' FOR SHARE') : '';
    const [rows] = await c.execute('SELECT * FROM cache_invalidation_' + name + ' WHERE ' + id +
      ' IN (' + params + ') ORDER BY ' + id + (i===3 ? ',consumer_id,registration_generation' : '') + suffix,ids);
    for (const r of rows) {
      const g = groups.get(exactId(r[id]));
      check(g,'UNEXPECTED_ID');
      if (i===3) g.receipts.push(r);
      else {
        check(!g[name],'DUPLICATE');
        g[name] = r;
      }
    }
  }
  return [...groups.values()];
}
