import { check, dedicated, target } from './session.js';
import { intent, readSet, verifyDescriptor, verifySet } from './evidence.js';
import { activated, trusted } from './safety.js';

const authorities = new WeakMap();
export const independent = authority => authorities.has(authority);
export function reportConflict(authority, operationId, session, digest) {
  check(independent(authority),'AUTHORITY');
  return authorities.get(authority)(operationId, session, { reason:'DUPLICATE_CONFLICT', digest });
}
export function unresolved(operationId, reason) {
  return { operationId, outcome:'OUTCOME_UNKNOWN', committedInDb:null, reconciled:false,
    dispatchResult:null, retryAllowed:false, reason };
}

async function snapshot(pool, previous, read, policy) {
  const c = await pool.getConnection();
  try {
    check(c.cid !== previous, 'SESSION_REUSED');
    await c.beginTransaction();
    const [state] = await c.execute('SELECT cleanup_enabled,integrity_hold,activation_id,activated_at FROM cache_invalidation_retention_state ' +
      'WHERE target_database=?',[target]);
    check(state.length===1 && [0,1].includes(state[0].cleanup_enabled),'UNSAFE');
    if (state[0].cleanup_enabled===1) {
      check(policy?.independent && trusted(policy.safety,policy.independent),'AUTHORITY');
      activated(state[0],await policy.independent.activation());
    }
    const result = await read(c,state[0]);
    await c.commit();
    return result;
  } finally {
    // Physical close also discards any failed read-only transaction.
    c.destroy();
  }
}

// policy.incident is a trusted write-only escalation channel to the existing
// freeze authority. Verification and application logins never acquire flag DML.
export function reconciler(policy) {
  check(policy.role === 'verify' && typeof policy.incident === 'function','AUTHORITY');
  const pool = dedicated(policy);
  const { incident } = policy;
  const approvals = structuredClone(policy.approvedPurges ?? []);
  check(Array.isArray(approvals));
  async function discrepancy(operationId, previousSession, details) {
    const result = { ...unresolved(operationId,details.reason), outcome:'INTEGRITY_DISCREPANCY',
      holdVerified:false, stop:true, cleanupAllowed:false };
    try {
      const recorded = await incident({ target, operationId, ...details });
      if (recorded === true) {
        result.holdVerified = await snapshot(pool,previousSession,(_,state) => state.integrity_hold === 1);
      } else result.reason = 'INCIDENT_UNCONFIRMED';
    } catch {
      result.reason = 'INCIDENT_OR_FREEZE_UNCONFIRMED';
    }
    return result;
  }
  function permitted(row,binding) {
    return Buffer.isBuffer(row.authorization_ref) && approvals.some(a => a.target === target &&
      a.id === binding.id && a.digest === binding.digest && a.version === row.version &&
      typeof a.reference === 'string' && /^[a-zA-Z0-9._-]{1,128}$/.test(a.reference) &&
      Buffer.from(a.reference).equals(row.authorization_ref) &&
      typeof a.purgedAt === 'string' && a.purgedAt === row.purged_at);
  }
  const inspect = async options => {
    const { operationId, targetDatabase, request, proof, previousSession } = structuredClone(options);
    const unknown = reason => unresolved(operationId,reason);
    if (targetDatabase !== target || request?.id !== operationId || !proof) return unknown('EXPECTED_BINDING_REQUIRED');
    let op;
    try {
      op = intent(request);
      verifyDescriptor(op,proof);
    } catch {
      return unknown('INVALID_EXPECTATION');
    }
    let observed;
    try {
      observed = await snapshot(pool,previousSession,c => readSet(c,op,proof),policy);
    } catch {
      return unknown('VISIBILITY_UNVERIFIED');
    }
    const { live, commits, purges } = observed;
    if (!live.length && !commits.length && !purges.length) return unknown('NO_POSITIVE_EVIDENCE');
    try {
      verifySet(op,observed,proof,permitted);
    } catch {
      return discrepancy(operationId, previousSession, {reason:'CONFLICTING_EVIDENCE', seal:proof.seal,
        live:live.length, commits:commits.length, purges:purges.length});
    }
    return { operationId, outcome:'CONFIRMED_COMMITTED', committedInDb:true, reconciled:true,
      dispatchResult:null, retryAllowed:false, proof, live:live.length, purged:purges.length };
  };
  authorities.set(inspect,discrepancy);
  return inspect;
}
